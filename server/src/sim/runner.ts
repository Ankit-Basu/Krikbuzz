import type { Ball } from '../../../shared/cricket.js';
import { aiCommentary, aiCommentaryBatch, templateCommentary } from '../ai/commentary.js';
import { buildFacts } from '../ai/facts.js';
import { NoLlm, type Llm } from '../ai/llm.js';
import { summariseInnings } from '../ai/summary.js';
import type { Bus, ControlMessage } from '../bus/index.js';
import type { LeaderElector, Presence } from '../infra/coordination.js';
import { log } from '../log.js';
import type { PredictionService } from '../services/predictions.js';
import type { PushService } from '../services/push.js';
import type { Store } from '../services/store.js';
import { deliveryFromBall, GameEngine } from './engine.js';
import { createRng, type Rng } from './rng.js';
import { fixtureFor, teamByCode } from './teams.js';

export interface RunnerDeps {
  store: Store;
  bus: Bus;
  llm: Llm;
  predictions: PredictionService;
  presence: Presence;
  push: PushService | null;
  commentaryMode: 'ball' | 'over' | 'off';
  retainGames: number;
}

export interface SimStatus {
  matchId: string;
  running: boolean;
  paused: boolean;
  pausedUntil: number | null;
  intervalMs: number;
  lastSeq: number;
  game: number | null;
}

/**
 * Drives one match: bowls a ball every `intervalMs`, persists it (the DB assigns nothing; seq = last + 1
 * under a single leader), broadcasts it, then kicks off side effects WITHOUT awaiting them, so slow AI or
 * scoring can never delay the next ball.
 */
export class MatchRunner {
  private engine: GameEngine | null = null;
  private lastSeq = 0;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticking: Promise<Ball | null> | null = null;
  private pausedUntil = 0;
  private nextAt = 0;
  private rng: Rng;
  private title = '';
  private overBuffer: Ball[] = [];
  /** Last ball of an innings whose summary was computed without AI because nobody was there to read it. */
  private plainSummary: Ball | null = null;

  constructor(
    readonly matchId: string,
    private deps: RunnerDeps,
    public intervalMs: number,
    seed: number,
  ) {
    this.rng = createRng(seed);
  }

  /** Rebuild the in-memory engine from stored balls: a restart (or new leader) continues the same game. */
  async restore() {
    const { store } = this.deps;
    this.title = (await store.getMatch(this.matchId))?.title ?? this.matchId;
    this.lastSeq = await store.latestSeq(this.matchId);
    const g = await store.latestGame(this.matchId);
    if (!g) return this.startGame(1);
    if (g.status === 'complete') return this.startGame(g.game + 1);
    const engine = new GameEngine(this.matchId, g.game, teamByCode(g.team1), teamByCode(g.team2), g.venue);
    for (const b of await store.gameBalls(this.matchId, g.game)) engine.apply(deliveryFromBall(b), { seq: b.seq, ts: b.ts });
    this.engine = engine;
    if (engine.complete) {
      await store.completeGame(this.matchId, g.game, engine.result ?? 'Complete');
      await this.startGame(g.game + 1);
    }
    log.info(`[sim] ${this.matchId} restored at seq ${this.lastSeq}, game ${this.engine?.game}`);
  }

  private async startGame(game: number) {
    const fx = fixtureFor(game, this.rng.next() < 0.5);
    await this.deps.store.createGame({ matchId: this.matchId, game, team1: fx.team1.code, team2: fx.team2.code, venue: fx.venue });
    this.engine = new GameEngine(this.matchId, game, fx.team1, fx.team2, fx.venue);
    await this.deps.bus.publish(
      this.matchId,
      JSON.stringify({
        type: 'game_start',
        game,
        venue: fx.venue,
        team1: { code: fx.team1.code, name: fx.team1.name, color: fx.team1.color },
        team2: { code: fx.team2.code, name: fx.team2.name, color: fx.team2.color },
      }),
    );
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.nextAt = Date.now() + this.intervalMs;
    this.schedule();
    log.info(`[sim] ${this.matchId} live: one ball every ${this.intervalMs}ms`);
  }

  async stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.ticking;
  }

  private schedule() {
    if (!this.running) return;
    this.timer = setTimeout(() => void this.loop(), Math.max(0, this.nextAt - Date.now()));
  }

  private async loop() {
    if (!this.running) return;
    const now = Date.now();
    // fixed cadence without drift; never "catch up" with a burst after a stall
    this.nextAt = this.nextAt + this.intervalMs < now ? now + this.intervalMs : this.nextAt + this.intervalMs;
    if (now >= this.pausedUntil) {
      try {
        await this.tick();
      } catch (e) {
        log.error('[sim] tick failed', e);
      }
    }
    this.schedule();
  }

  /** Bowl one delivery. Serialised: concurrent callers share the in-flight tick. */
  async tick(): Promise<Ball | null> {
    while (this.ticking) await this.ticking;
    this.ticking = this.doTick().finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async doTick(): Promise<Ball | null> {
    const { store, bus } = this.deps;
    if (!this.engine) await this.restore();
    if (this.engine!.complete) await this.startGame(this.engine!.game + 1);
    const engine = this.engine!;
    const delivery = engine.nextDelivery(this.rng);
    const ball = engine.apply(delivery, { seq: this.lastSeq + 1, ts: new Date().toISOString() });
    try {
      await store.insertBall(ball);
    } catch (e) {
      // another writer or a DB hiccup: resync from the source of truth instead of diverging
      log.warn('[sim] insert failed, resyncing from db', (e as Error).message);
      this.engine = null;
      await this.restore();
      return null;
    }
    this.lastSeq = ball.seq;
    await bus.publish(this.matchId, JSON.stringify(ball));
    void this.afterBall(ball);
    return ball;
  }

  private async afterBall(ball: Ball) {
    const { store, bus, predictions, push } = this.deps;
    void this.commentate(ball);
    if (ball.wicket && push) void push.notifyWicket(ball).catch((e) => log.warn('[push]', e.message));
    try {
      const overDone = ball.events.includes('OVER_END') || ball.events.includes('INNINGS_END');
      if (overDone) {
        const result = await predictions.scoreOver(this.matchId, ball.game, ball.innings, ball.over);
        await bus.publish(this.matchId, JSON.stringify({ type: 'over_result', ...result }));
        const board = await predictions.leaderboard(this.matchId, 10);
        await bus.publish(this.matchId, JSON.stringify({ type: 'leaderboard', leaderboard: board }));
      }
      if (ball.events.includes('INNINGS_END')) {
        await predictions.voidAfter(this.matchId, ball.game, ball.innings, ball.over);
        if (ball.events.includes('MATCH_END')) {
          await store.completeGame(this.matchId, ball.game, ball.result ?? 'Complete');
          if (this.deps.retainGames > 0) {
            const pruned = await store.pruneOldGames(this.matchId, ball.game, this.deps.retainGames);
            if (pruned.balls) log.info(`[sim] retention: pruned ${pruned.balls} balls older than ${this.deps.retainGames} games`);
          }
        }
        await this.summarise(ball);
      } else if (overDone && this.plainSummary?.game === ball.game && (await this.worthAi('smart'))) {
        await this.summarise(this.plainSummary); // someone has arrived since: write it properly now
      }
    } catch (e) {
      log.error('[sim] post-ball processing failed', e);
    }
  }

  /** The match never stops, so AI requests are only spent while someone is watching (and within quota). */
  private async worthAi(model: 'fast' | 'smart' = 'fast') {
    const { llm, presence } = this.deps;
    return llm.available && llm.canSpend('commentary', model) && (await presence.total(this.matchId).catch(() => 0)) > 0;
  }

  /**
   * Every ball gets a grounded template line immediately. AI then upgrades it, within budget and only
   * while someone is watching: per ball ("ball" mode) or one call per finished over ("over" mode).
   */
  private async commentate(ball: Ball) {
    const { llm, commentaryMode } = this.deps;

    if (commentaryMode === 'ball' && (await this.worthAi())) {
      try {
        const text = await aiCommentary(llm, ball);
        if (text) return this.publishCommentary(ball.seq, text, 'ai');
      } catch {
        /* rate limited / timeout → template */
      }
    }
    await this.publishCommentary(ball.seq, templateCommentary(ball), 'template');

    if (commentaryMode !== 'over') return;
    const first = this.overBuffer[0];
    if (first && (first.game !== ball.game || first.innings !== ball.innings || first.over !== ball.over)) this.overBuffer = [];
    this.overBuffer.push(ball);
    if (!ball.events.includes('OVER_END') && !ball.events.includes('INNINGS_END')) return;
    const over = this.overBuffer;
    this.overBuffer = [];
    if (!(await this.worthAi())) return;
    try {
      const lines = await aiCommentaryBatch(llm, over);
      for (const [seq, text] of lines) await this.publishCommentary(seq, text, 'ai');
    } catch {
      /* keep the template lines */
    }
  }

  private async publishCommentary(seq: number, text: string, source: 'ai' | 'template') {
    try {
      await this.deps.store.setCommentary(this.matchId, seq, text, source);
      await this.deps.bus.publish(this.matchId, JSON.stringify({ type: 'commentary', seq, text, source }));
    } catch (e) {
      log.warn('[sim] commentary publish failed', (e as Error).message);
    }
  }

  private async summarise(ball: Ball) {
    const { store, bus, llm } = this.deps;
    const g = await store.getGame(this.matchId, ball.game);
    if (!g) return;
    const { facts } = buildFacts(this.title, store.gameMeta(g), await store.gameBalls(this.matchId, ball.game));
    const useAi = await this.worthAi('smart');
    this.plainSummary = useAi ? null : ball;
    const summary = await summariseInnings(useAi ? llm : new NoLlm(), facts, ball.innings, this.matchId);
    await store.saveSummary(summary);
    await bus.publish(this.matchId, JSON.stringify({ type: 'innings_summary', summary }));
  }

  async control(msg: Pick<ControlMessage, 'action' | 'intervalMs' | 'durationSec'> & { count?: number }) {
    switch (msg.action) {
      case 'ball': {
        const n = Math.min(60, Math.max(1, msg.count ?? 1));
        let last: Ball | null = null;
        for (let i = 0; i < n; i++) last = await this.tick();
        return { ok: true, ball: last };
      }
      case 'pause':
        this.pausedUntil = Date.now() + Math.min(300, Math.max(5, msg.durationSec ?? 60)) * 1000;
        break;
      case 'resume':
        this.pausedUntil = 0;
        break;
      case 'speed':
        this.intervalMs = Math.min(3000, Math.max(300, msg.intervalMs ?? this.intervalMs));
        break;
      case 'new_game': {
        const g = this.engine?.game ?? 0;
        if (g) {
          await this.deps.store.completeGame(this.matchId, g, 'Abandoned by admin');
          await this.deps.predictions.voidAfter(this.matchId, g, 0, -1);
          await this.deps.predictions.voidAfter(this.matchId, g, 1, -1);
          await this.deps.predictions.voidAfter(this.matchId, g, 2, -1);
        }
        await this.startGame(g + 1);
        break;
      }
      default:
        throw new Error(`unknown action ${msg.action}`);
    }
    await this.deps.bus.publish(this.matchId, JSON.stringify({ type: 'sim_status', ...this.status() }));
    return { ok: true, status: this.status() };
  }

  status(): SimStatus {
    const paused = Date.now() < this.pausedUntil;
    return {
      matchId: this.matchId,
      running: this.running,
      paused,
      pausedUntil: paused ? this.pausedUntil : null,
      intervalMs: this.intervalMs,
      lastSeq: this.lastSeq,
      game: this.engine?.game ?? null,
    };
  }
}

/** Owns one runner per match; only the elected leader instance actually runs them. */
export class Simulator {
  readonly runners = new Map<string, MatchRunner>();

  constructor(
    private deps: RunnerDeps,
    private leader: LeaderElector,
    private opts: { enabled: boolean; intervalMs: number; seed: number },
  ) {
    deps.bus.onControl((msg) => {
      // admin commands arrive on the bus; the leader for that match executes them
      if (msg.from && this.leader.isLeader(msg.matchId)) void this.runners.get(msg.matchId)?.control(msg).catch((e) => log.warn('[sim] control', e.message));
    });
  }

  async add(matchId: string) {
    if (this.runners.has(matchId)) return this.runners.get(matchId)!;
    const runner = new MatchRunner(matchId, this.deps, this.opts.intervalMs, this.opts.seed + this.runners.size);
    this.runners.set(matchId, runner);
    this.leader.start(matchId, (isLeader) => {
      if (isLeader) {
        void runner
          .restore()
          .then(() => this.opts.enabled && runner.start())
          .catch((e) => log.error('[sim] restore failed', e));
      } else {
        void runner.stop();
      }
    });
    return runner;
  }

  runner(matchId: string) {
    return this.runners.get(matchId);
  }

  isLeader(matchId: string) {
    return this.leader.isLeader(matchId);
  }

  async stop() {
    await Promise.all([...this.runners.values()].map((r) => r.stop()));
    await this.leader.stop();
  }
}
