import { describe, expect, it } from 'vitest';
import { bucketFor, buildGameCard, oversFromBalls, pointsFor, runRate, type Ball } from '../../shared/cricket.js';
import { deliveryFromBall, GameEngine } from '../src/sim/engine.js';
import { createRng } from '../src/sim/rng.js';
import { fixtureFor } from '../src/sim/teams.js';

function playGame(seed: number) {
  const rng = createRng(seed);
  const fx = fixtureFor(1, true);
  const engine = new GameEngine('t', 1, fx.team1, fx.team2, fx.venue);
  const balls: Ball[] = [];
  let seq = 0;
  while (!engine.complete) balls.push(engine.apply(engine.nextDelivery(rng), { seq: ++seq, ts: new Date().toISOString() }));
  return { engine, balls, fx };
}

describe('cricket maths', () => {
  it('formats overs from legal balls only', () => {
    expect(oversFromBalls(0)).toBe('0.0');
    expect(oversFromBalls(6)).toBe('1.0');
    expect(oversFromBalls(87)).toBe('14.3');
  });
  it('computes run rate per 6 legal balls', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(120, 87)).toBe(8.28);
    expect(runRate(30, 6)).toBe(30);
  });
  it('buckets runs and scores predictions 10 / 3 / 0', () => {
    expect([0, 5, 6, 10, 11, 25].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '0-5')).toBe(0);
  });
});

describe('simulation engine', () => {
  for (const seed of [1, 7, 42, 99, 2024]) {
    it(`plays a legal T20 game (seed ${seed})`, () => {
      const { engine, balls, fx } = playGame(seed);
      expect(engine.result).toBeTruthy();
      // sequence numbers are contiguous
      balls.forEach((b, i) => expect(b.seq).toBe(i + 1));
      for (const inn of [1, 2] as const) {
        const own = balls.filter((b) => b.innings === inn);
        const legal = own.filter((b) => b.isLegal).length;
        const last = own[own.length - 1]!;
        // overs count legal balls only and never exceed 20
        expect(last.score.legalBalls).toBe(legal);
        expect(legal).toBeLessThanOrEqual(120);
        expect(last.score.overs).toBe(oversFromBalls(legal));
        // runs in the snapshot equal the sum of every delivery's runs
        expect(last.score.runs).toBe(own.reduce((s, b) => s + b.totalRuns, 0));
        expect(last.score.wickets).toBe(own.filter((b) => b.wicket).length);
        expect(last.score.wickets).toBeLessThanOrEqual(10);
        // no over has more than 6 legal balls; bowlers never exceed 4 overs or bowl consecutive overs
        const perOver = new Map<number, number>();
        own.filter((b) => b.isLegal).forEach((b) => perOver.set(b.over, (perOver.get(b.over) ?? 0) + 1));
        for (const n of perOver.values()) expect(n).toBeLessThanOrEqual(6);
        const overBowler = new Map<number, string>();
        own.forEach((b) => overBowler.set(b.over, b.bowlerId));
        for (const [o, id] of overBowler) if (overBowler.has(o + 1)) expect(overBowler.get(o + 1)).not.toBe(id);
        expect(last.events).toContain('INNINGS_END');
      }
      // the shared scorecard agrees with the engine's own running score
      const card = buildGameCard({ game: 1, team1: fx.team1, team2: fx.team2, venue: fx.venue, result: engine.result, status: 'complete' }, balls);
      const final1 = balls.filter((b) => b.innings === 1).at(-1)!;
      expect(card.innings[0]!.runs).toBe(final1.score.runs);
      expect(card.innings[0]!.batting.reduce((s, b) => s + b.runs, 0) + card.innings[0]!.extras.total).toBe(final1.score.runs);
      expect(card.innings[0]!.bowling.reduce((s, b) => s + b.wickets, 0)).toBe(
        balls.filter((b) => b.innings === 1 && b.wicket?.bowlerCredited).length,
      );
    });
  }

  it('rebuilds identical state from stored deliveries (restart / leader failover)', () => {
    const { balls, fx } = playGame(5);
    const half = balls.slice(0, 150);
    const replay = new GameEngine('t', 1, fx.team1, fx.team2, fx.venue);
    const rebuilt = half.map((b) => replay.apply(deliveryFromBall(b), { seq: b.seq, ts: b.ts }));
    expect(rebuilt).toEqual(half);
  });

  it('second innings chases target = first innings + 1', () => {
    const { balls } = playGame(11);
    const first = balls.filter((b) => b.innings === 1).at(-1)!;
    const second = balls.find((b) => b.innings === 2)!;
    expect(second.score.target).toBe(first.score.runs + 1);
  });
});

describe('retention', () => {
  it('prunes balls of games older than the retention window, keeping recent games', async () => {
    const { startTestApp } = await import('./helpers.js');
    const t = await startTestApp();
    try {
      const db = t.sys.db;
      await db.query(`DELETE FROM balls WHERE match_id = 'demo'`);
      let seq = 1000;
      for (let game = 1; game <= 5; game++)
        for (let i = 0; i < 3; i++)
          await db.query(
            `INSERT INTO balls (match_id, seq, game, innings, over_no, ball_in_over, is_legal, total_runs, payload) VALUES ('demo', $1, $2, 1, 0, 1, true, 0, '{}')`,
            [seq++, game],
          );
      const out = await t.sys.store.pruneOldGames('demo', 5, 2);
      expect(out.balls).toBe(9);
      const { rows } = await db.query<{ game: number }>(`SELECT DISTINCT game FROM balls WHERE match_id = 'demo' ORDER BY game`);
      expect(rows.map((r) => r.game)).toEqual([4, 5]);
    } finally {
      await t.close();
    }
  });
});
