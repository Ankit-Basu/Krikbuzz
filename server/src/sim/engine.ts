import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  oversFromBalls,
  round2,
  runRate,
  type Ball,
  type BallEvent,
  type ExtraType,
  type Player,
  type ScoreSnapshot,
  type Team,
  type WicketKind,
} from '../../../shared/cricket.js';
import type { Rng } from './rng.js';

/** The minimal facts of a delivery. Re-applying stored deliveries rebuilds engine state exactly. */
export interface Delivery {
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: { kind: WicketKind; playerOutId: string; fielderId: string | null } | null;
}

interface InningsState {
  innings: 1 | 2;
  batting: Team;
  bowling: Team;
  runs: number;
  wickets: number;
  legalBalls: number;
  over: number;
  ballsInOver: number;
  strikerId: string;
  nonStrikerId: string;
  nextBatIdx: number;
  bowlerId: string | null;
  lastOverBowlerId: string | null;
  bowlerBalls: Map<string, number>;
  batRuns: Map<string, number>;
  target: number | null;
  freeHit: boolean;
  done: boolean;
}

const MAX_BALLS = OVERS_PER_INNINGS * BALLS_PER_OVER;
const MAX_OVERS_PER_BOWLER = 4;

function newInnings(innings: 1 | 2, batting: Team, bowling: Team, target: number | null): InningsState {
  return {
    innings,
    batting,
    bowling,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    over: 0,
    ballsInOver: 0,
    strikerId: batting.players[0]!.id,
    nonStrikerId: batting.players[1]!.id,
    nextBatIdx: 2,
    bowlerId: null,
    lastOverBowlerId: null,
    bowlerBalls: new Map(),
    batRuns: new Map(),
    target,
    freeHit: false,
    done: false,
  };
}

export class GameEngine {
  readonly innings: InningsState[];
  private idx = 0;
  result: string | null = null;
  complete = false;

  constructor(
    readonly matchId: string,
    readonly game: number,
    readonly team1: Team,
    readonly team2: Team,
    readonly venue: string,
  ) {
    this.innings = [newInnings(1, team1, team2, null)];
  }

  get current(): InningsState {
    return this.innings[this.idx]!;
  }

  private player(team: Team, id: string): Player {
    const p = team.players.find((x) => x.id === id);
    if (!p) throw new Error(`player ${id} not in ${team.code}`);
    return p;
  }

  /** Position of the next delivery: (innings, over). Used to lock predictions. */
  position(): { innings: 1 | 2; over: number; overStarted: boolean } {
    const inn = this.current;
    return { innings: inn.innings, over: inn.over, overStarted: inn.ballsInOver > 0 || inn.bowlerId !== null };
  }

  // ------------------------------------------------------------ generation

  private chooseBowler(rng: Rng): string {
    const inn = this.current;
    const phase = inn.over < 6 ? 'pp' : inn.over < 15 ? 'mid' : 'death';
    const bowlers = inn.bowling.players.filter((p) => p.bowl != null);
    const quotaLeft = (p: Player) => (inn.bowlerBalls.get(p.id) ?? 0) < MAX_OVERS_PER_BOWLER * BALLS_PER_OVER;
    let pool = bowlers.filter((p) => quotaLeft(p) && p.id !== inn.lastOverBowlerId);
    if (pool.length === 0) pool = bowlers.filter((p) => p.id !== inn.lastOverBowlerId);
    if (pool.length === 0) pool = bowlers;
    const weights: Record<string, number> = {};
    for (const p of pool) {
      const pref = (phase === 'mid') === (p.style === 'spin') ? 1.6 : 1;
      const oversLeft = MAX_OVERS_PER_BOWLER - (inn.bowlerBalls.get(p.id) ?? 0) / BALLS_PER_OVER;
      weights[p.id] = (p.bowl ?? 0.4) ** 2 * pref * Math.max(0.3, oversLeft);
    }
    return rng.weighted(weights);
  }

  nextDelivery(rng: Rng): Delivery {
    if (this.complete) throw new Error('game complete');
    const inn = this.current;
    const bowlerId = inn.bowlerId ?? this.chooseBowler(rng);
    const batter = this.player(inn.batting, inn.strikerId);
    const bowler = this.player(inn.bowling, bowlerId);
    const base = { batterId: inn.strikerId, nonStrikerId: inn.nonStrikerId, bowlerId };

    const x = rng.next();
    if (x < 0.035) {
      return { ...base, runsBat: 0, extras: rng.next() < 0.06 ? 5 : 1, extraType: 'wide', wicket: null };
    }
    if (x < 0.047) {
      const runs = rng.weighted({ '0': 0.55, '1': 0.25, '4': 0.12, '6': 0.08 });
      return { ...base, runsBat: Number(runs), extras: 1, extraType: 'noball', wicket: null };
    }
    if (x < 0.067) {
      const extras = Number(rng.weighted({ '1': 0.75, '2': 0.1, '4': 0.15 }));
      return { ...base, runsBat: 0, extras, extraType: rng.next() < 0.6 ? 'legbye' : 'bye', wicket: null };
    }

    // legal delivery off the bat
    const phase = inn.over < 6 ? 'pp' : inn.over < 15 ? 'mid' : 'death';
    const diff = batter.bat - (bowler.bowl ?? 0.45);
    const tail = batter.bat < 0.4;
    const w: Record<string, number> = { '0': 0.34, '1': 0.37, '2': 0.08, '3': 0.012, '4': 0.11, '6': 0.048, W: 0.045 };
    const m = (k: string, f: number) => (w[k] = w[k]! * Math.max(0.2, f));
    m('4', (1 + diff * 0.8) * (phase === 'pp' ? 1.25 : phase === 'mid' ? 0.85 : 1.3));
    m('6', (1 + diff) * (phase === 'death' ? 1.7 : phase === 'mid' ? 0.9 : 1));
    m('W', (1 - diff * 1.2) * (phase === 'pp' ? 0.9 : phase === 'mid' ? 0.95 : 1.35));
    m('0', (1 - diff * 0.5) * (phase === 'mid' ? 1.1 : 1));
    if (tail) {
      m('W', 1.6);
      m('4', 0.6);
      m('6', 0.6);
    }
    if (inn.target != null) {
      const need = inn.target - inn.runs;
      const left = MAX_BALLS - inn.legalBalls;
      const rrr = left > 0 ? (need * 6) / left : 99;
      if (rrr > 10) {
        m('4', 1.25);
        m('6', 1.35);
        m('W', 1.4);
        m('0', 0.85);
      } else if (rrr < 6) {
        m('W', 0.8);
        m('6', 0.8);
      }
    }
    const outcome = rng.weighted(w);
    if (outcome !== 'W') {
      return { ...base, runsBat: Number(outcome), extras: 0, extraType: null, wicket: null };
    }

    // wicket
    let kind = rng.weighted<WicketKind>({ caught: 0.55, bowled: 0.2, lbw: 0.13, 'run out': 0.08, stumped: 0.04 });
    if (kind === 'stumped' && bowler.style !== 'spin') kind = 'caught';
    if (inn.freeHit && kind !== 'run out') {
      // only a run out can dismiss a batter on a free hit
      return { ...base, runsBat: 0, extras: 0, extraType: null, wicket: null };
    }
    const fielders = inn.bowling.players;
    const keeper = fielders.find((p) => p.role === 'wk') ?? fielders[0]!;
    let fielderId: string | null = null;
    let playerOutId = inn.strikerId;
    let runsBat = 0;
    if (kind === 'caught') {
      const r = rng.next();
      fielderId = r < 0.2 ? keeper.id : r < 0.28 ? bowlerId : rng.pick(fielders.filter((p) => p.id !== bowlerId)).id;
    } else if (kind === 'stumped') {
      fielderId = keeper.id;
    } else if (kind === 'run out') {
      fielderId = rng.pick(fielders).id;
      if (rng.next() < 0.5) playerOutId = inn.nonStrikerId;
      runsBat = rng.next() < 0.4 ? 1 : 0;
    }
    return { ...base, runsBat, extras: 0, extraType: null, wicket: { kind, playerOutId, fielderId } };
  }

  // ------------------------------------------------------------ application

  apply(d: Delivery, meta: { seq: number; ts: string }): Ball {
    if (this.complete) throw new Error('game complete');
    const inn = this.current;
    const batter = this.player(inn.batting, d.batterId);
    const nonStriker = this.player(inn.batting, d.nonStrikerId);
    const bowler = this.player(inn.bowling, d.bowlerId);
    const isLegal = d.extraType !== 'wide' && d.extraType !== 'noball';
    const totalRuns = d.runsBat + d.extras;
    const over = inn.over;
    const ballInOver = inn.ballsInOver + 1;
    const freeHit = inn.freeHit;
    const events: BallEvent[] = [];

    inn.bowlerId = d.bowlerId;
    inn.runs += totalRuns;
    const before = inn.batRuns.get(batter.id) ?? 0;
    inn.batRuns.set(batter.id, before + d.runsBat);
    if (d.runsBat === 4) events.push('FOUR');
    if (d.runsBat === 6) events.push('SIX');
    if (before < 50 && before + d.runsBat >= 50) events.push('FIFTY');
    if (before < 100 && before + d.runsBat >= 100) events.push('HUNDRED');
    if (isLegal) {
      inn.legalBalls += 1;
      inn.ballsInOver += 1;
      inn.bowlerBalls.set(bowler.id, (inn.bowlerBalls.get(bowler.id) ?? 0) + 1);
    }

    // strike rotation for runs actually run
    const runsRun =
      d.extraType === 'wide' ? d.extras - 1 : d.extraType === 'noball' ? d.runsBat : d.extraType ? d.extras : d.runsBat;
    const boundary = d.runsBat === 4 || d.runsBat === 6 || (d.extraType === 'wide' && d.extras === 5) || ((d.extraType === 'bye' || d.extraType === 'legbye') && d.extras === 4);
    if (!boundary && runsRun % 2 === 1) [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];

    let wicket: Ball['wicket'] = null;
    if (d.wicket) {
      inn.wickets += 1;
      events.push('WICKET');
      const out = this.player(inn.batting, d.wicket.playerOutId);
      const fielder = d.wicket.fielderId ? this.player(inn.bowling, d.wicket.fielderId) : null;
      wicket = {
        kind: d.wicket.kind,
        playerOutId: out.id,
        playerOut: out.name,
        fielderId: fielder?.id ?? null,
        fielder: fielder?.name ?? null,
        bowlerCredited: d.wicket.kind !== 'run out',
      };
      if (inn.wickets < 10) {
        const incoming = inn.batting.players[inn.nextBatIdx]!;
        inn.nextBatIdx += 1;
        if (inn.strikerId === out.id) inn.strikerId = incoming.id;
        else inn.nonStrikerId = incoming.id;
        // since 2022 the new batter faces after a catch
        if (d.wicket.kind === 'caught' && inn.strikerId !== incoming.id) {
          [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
        }
      }
    }

    if (d.extraType === 'noball') {
      inn.freeHit = true;
      events.push('FREE_HIT');
    } else if (d.extraType !== 'wide') {
      inn.freeHit = false;
    }

    let overEnded = false;
    if (isLegal && inn.ballsInOver === BALLS_PER_OVER) {
      overEnded = true;
      events.push('OVER_END');
    }

    const chased = inn.target != null && inn.runs >= inn.target;
    const inningsOver = inn.wickets >= 10 || inn.legalBalls >= MAX_BALLS || chased;
    const score = this.snapshot(inn);

    if (overEnded) {
      [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
      inn.over += 1;
      inn.ballsInOver = 0;
      inn.lastOverBowlerId = bowler.id;
      inn.bowlerId = null;
    }

    let result: string | null = null;
    if (inningsOver) {
      inn.done = true;
      events.push('INNINGS_END');
      if (inn.innings === 1) {
        this.innings.push(newInnings(2, this.team2, this.team1, inn.runs + 1));
        this.idx = 1;
      } else {
        this.complete = true;
        events.push('MATCH_END');
        result = this.resultText(inn);
        this.result = result;
      }
    }

    return {
      type: 'ball',
      seq: meta.seq,
      matchId: this.matchId,
      game: this.game,
      innings: inn.innings,
      over,
      ballInOver,
      label: `${over}.${ballInOver}`,
      isLegal,
      battingTeam: inn.batting.code,
      bowlingTeam: inn.bowling.code,
      batterId: batter.id,
      batter: batter.name,
      nonStrikerId: nonStriker.id,
      nonStriker: nonStriker.name,
      bowlerId: bowler.id,
      bowler: bowler.name,
      runsBat: d.runsBat,
      extras: d.extras,
      extraType: d.extraType,
      totalRuns,
      freeHit,
      wicket,
      events,
      score,
      result,
      crease: inn.done
        ? null
        : {
            strikerId: inn.strikerId,
            striker: this.player(inn.batting, inn.strikerId).name,
            nonStrikerId: inn.nonStrikerId,
            nonStriker: this.player(inn.batting, inn.nonStrikerId).name,
          },
      commentary: null,
      commentarySource: null,
      ts: meta.ts,
    };
  }

  private snapshot(inn: InningsState): ScoreSnapshot {
    const chasing = inn.target != null;
    const requiredRuns = chasing ? Math.max(0, inn.target! - inn.runs) : null;
    const ballsLeft = chasing ? Math.max(0, MAX_BALLS - inn.legalBalls) : null;
    return {
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: oversFromBalls(inn.legalBalls),
      runRate: runRate(inn.runs, inn.legalBalls),
      target: inn.target,
      requiredRuns,
      ballsLeft,
      requiredRate: chasing && ballsLeft! > 0 ? round2((requiredRuns! * 6) / ballsLeft!) : null,
    };
  }

  private resultText(inn: InningsState): string {
    const target = inn.target!;
    if (inn.runs >= target) {
      const w = 10 - inn.wickets;
      const balls = MAX_BALLS - inn.legalBalls;
      return `${inn.batting.name} won by ${w} wicket${w === 1 ? '' : 's'}${balls > 0 ? ` (${balls} ball${balls === 1 ? '' : 's'} left)` : ''}`;
    }
    if (inn.runs === target - 1) return 'Match tied';
    const margin = target - 1 - inn.runs;
    return `${inn.bowling.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
  }
}

export function deliveryFromBall(b: Ball): Delivery {
  return {
    batterId: b.batterId,
    nonStrikerId: b.nonStrikerId,
    bowlerId: b.bowlerId,
    runsBat: b.runsBat,
    extras: b.extras,
    extraType: b.extraType,
    wicket: b.wicket ? { kind: b.wicket.kind, playerOutId: b.wicket.playerOutId, fielderId: b.wicket.fielderId } : null,
  };
}
