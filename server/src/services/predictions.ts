import { randomUUID } from 'node:crypto';
import { adjacentBuckets, bucketFor, OVERS_PER_INNINGS, type Bucket } from '../../../shared/cricket.js';
import { isUniqueViolation, type Db } from '../db/index.js';
import { conflict } from '../http/errors.js';
import type { Store } from './store.js';

export interface Prediction {
  id: string;
  matchId: string;
  game: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: 'pending' | 'won' | 'close' | 'miss' | 'void';
  points: number | null;
  createdAt: string;
}

export interface OverResult {
  matchId: string;
  game: number;
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  bucket: Bucket;
  scored: number;
}

export interface LeaderRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
  close: number;
  played: number;
}

/** Where the match is right now, as far as predictions are concerned. */
export interface PredictionWindow {
  game: number;
  /** last over (innings, over) that has had at least one delivery; overs after it are open */
  startedInnings: number;
  startedOver: number;
  /** the over fans should be predicting right now */
  next: { innings: number; over: number } | null;
}

const mapPrediction = (r: Record<string, unknown>): Prediction => ({
  id: r.id as string,
  matchId: r.match_id as string,
  game: r.game as number,
  innings: r.innings as number,
  over: r.over_no as number,
  bucket: r.bucket as Bucket,
  status: r.status as Prediction['status'],
  points: (r.points as number | null) ?? null,
  createdAt: new Date(r.created_at as string).toISOString(),
});

export class PredictionService {
  constructor(
    private db: Db,
    private store: Store,
  ) {}

  /** Derive the open/locked boundary from the last stored ball (the source of truth, shared by all instances). */
  async window(matchId: string): Promise<PredictionWindow> {
    const last = await this.store.latestBall(matchId);
    if (!last) {
      const m = await this.store.getMatch(matchId);
      return { game: m?.currentGame ?? 1, startedInnings: 1, startedOver: -1, next: { innings: 1, over: 0 } };
    }
    if (last.events.includes('MATCH_END')) {
      return { game: last.game + 1, startedInnings: 1, startedOver: -1, next: { innings: 1, over: 0 } };
    }
    if (last.events.includes('INNINGS_END')) {
      // innings 1 finished: nothing more in innings 1 can be predicted, innings 2 over 0 is next
      return { game: last.game, startedInnings: last.innings, startedOver: OVERS_PER_INNINGS, next: { innings: 2, over: 0 } };
    }
    const nextOver = last.over + 1;
    return {
      game: last.game,
      startedInnings: last.innings,
      startedOver: last.over,
      next: nextOver < OVERS_PER_INNINGS ? { innings: last.innings, over: nextOver } : null,
    };
  }

  isOpen(w: PredictionWindow, innings: number, over: number): boolean {
    if (innings < w.startedInnings) return false;
    if (innings === w.startedInnings && over <= w.startedOver) return false;
    return true;
  }

  async submit(userId: string, matchId: string, input: { innings: number; over: number; bucket: Bucket }): Promise<Prediction> {
    const w = await this.window(matchId);
    if (!this.isOpen(w, input.innings, input.over)) {
      throw conflict('PREDICTION_LOCKED', `Predictions for innings ${input.innings}, over ${input.over} are locked: that over has started.`, {
        next: w.next,
      });
    }
    try {
      // conditional insert: refuses if a delivery of this over landed between the check above and now
      const { rows } = await this.db.query<Record<string, unknown>>(
        `INSERT INTO predictions (id, match_id, game, innings, over_no, user_id, bucket)
         SELECT $1, $2, $3, $4, $5, $6, $7
         WHERE NOT EXISTS (
           SELECT 1 FROM balls WHERE match_id = $2 AND game = $3 AND innings = $4 AND over_no >= $5
         ) AND NOT EXISTS (
           SELECT 1 FROM balls WHERE match_id = $2 AND game = $3 AND innings > $4
         )
         RETURNING *`,
        [randomUUID(), matchId, w.game, input.innings, input.over, userId, input.bucket],
      );
      if (!rows[0]) throw conflict('PREDICTION_LOCKED', 'That over has already started.', { next: w.next });
      return mapPrediction(rows[0]);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw conflict('ALREADY_PREDICTED', 'You already predicted this over. One prediction per fan per over.');
      }
      throw e;
    }
  }

  async mine(userId: string, matchId: string, limit = 50): Promise<Prediction[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT $3`,
      [matchId, userId, limit],
    );
    return rows.map(mapPrediction);
  }

  /**
   * Score one finished over in a single atomic statement: grade pending predictions
   * (void any that slipped in after the over's first ball) and add the points to the leaderboard.
   * Idempotent: only 'pending' rows are touched.
   */
  async scoreOver(matchId: string, game: number, innings: number, over: number): Promise<OverResult> {
    const { rows } = await this.db.query<{ runs: number; wickets: number; first_at: string | null }>(
      `SELECT COALESCE(SUM(total_runs), 0)::int AS runs, COUNT(*) FILTER (WHERE is_wicket)::int AS wickets, MIN(created_at) AS first_at
       FROM balls WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4`,
      [matchId, game, innings, over],
    );
    const runs = rows[0]?.runs ?? 0;
    const wickets = rows[0]?.wickets ?? 0;
    const firstAt = rows[0]?.first_at ?? new Date().toISOString();
    const bucket = bucketFor(runs);
    const adj = adjacentBuckets(bucket);
    const a1 = adj[0] ?? bucket;
    const a2 = adj[1] ?? a1;

    const scored = await this.db.tx(async (q) => {
      const r = await q.query<{ user_id: string }>(
        `WITH graded AS (
           UPDATE predictions SET
             status = CASE WHEN created_at >= $5 THEN 'void' WHEN bucket = $6 THEN 'won' WHEN bucket IN ($7, $8) THEN 'close' ELSE 'miss' END,
             points = CASE WHEN created_at >= $5 THEN 0 WHEN bucket = $6 THEN 10 WHEN bucket IN ($7, $8) THEN 3 ELSE 0 END,
             scored_at = now()
           WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4 AND status = 'pending'
           RETURNING user_id, points, status
         )
         INSERT INTO leaderboard (match_id, user_id, points, correct, close_calls, played, updated_at)
         SELECT $1, user_id, points,
                CASE WHEN status = 'won' THEN 1 ELSE 0 END,
                CASE WHEN status = 'close' THEN 1 ELSE 0 END,
                CASE WHEN status = 'void' THEN 0 ELSE 1 END,
                now()
         FROM graded
         ON CONFLICT (match_id, user_id) DO UPDATE SET
           points = leaderboard.points + EXCLUDED.points,
           correct = leaderboard.correct + EXCLUDED.correct,
           close_calls = leaderboard.close_calls + EXCLUDED.close_calls,
           played = leaderboard.played + EXCLUDED.played,
           updated_at = now()
         RETURNING user_id`,
        [matchId, game, innings, over, firstAt, bucket, a1, a2],
      );
      await q.query(
        `INSERT INTO over_results (match_id, game, innings, over_no, runs, bucket, wickets, scored)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
        [matchId, game, innings, over, runs, bucket, wickets, r.rowCount],
      );
      return r.rowCount;
    });
    return { matchId, game, innings, over, runs, wickets, bucket, scored };
  }

  /** Overs that will never be bowled (all out / target chased) are void. */
  async voidAfter(matchId: string, game: number, innings: number, lastOver: number) {
    await this.db.query(
      `UPDATE predictions SET status = 'void', points = 0, scored_at = now()
       WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no > $4 AND status = 'pending'`,
      [matchId, game, innings, lastOver],
    );
  }

  async leaderboard(matchId: string, limit = 20): Promise<LeaderRow[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT l.user_id, u.name, l.points, l.correct, l.close_calls, l.played,
              RANK() OVER (ORDER BY l.points DESC, l.correct DESC)::int AS rank
       FROM leaderboard l JOIN users u ON u.id = l.user_id
       WHERE l.match_id = $1
       ORDER BY l.points DESC, l.correct DESC, l.updated_at ASC
       LIMIT $2`,
      [matchId, limit],
    );
    return rows.map((r) => ({
      rank: r.rank as number,
      userId: r.user_id as string,
      name: r.name as string,
      points: r.points as number,
      correct: r.correct as number,
      close: r.close_calls as number,
      played: r.played as number,
    }));
  }

  async myRank(matchId: string, userId: string): Promise<LeaderRow | null> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT l.user_id, u.name, l.points, l.correct, l.close_calls, l.played,
              (SELECT COUNT(*)::int + 1 FROM leaderboard x
                WHERE x.match_id = l.match_id AND (x.points > l.points OR (x.points = l.points AND x.correct > l.correct))) AS rank
       FROM leaderboard l JOIN users u ON u.id = l.user_id
       WHERE l.match_id = $1 AND l.user_id = $2`,
      [matchId, userId],
    );
    const r = rows[0];
    return r
      ? {
          rank: r.rank as number,
          userId: r.user_id as string,
          name: r.name as string,
          points: r.points as number,
          correct: r.correct as number,
          close: r.close_calls as number,
          played: r.played as number,
        }
      : null;
  }
}
