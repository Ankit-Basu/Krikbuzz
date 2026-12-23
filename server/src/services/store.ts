import type { Ball, GameMeta } from '../../../shared/cricket.js';
import type { InningsSummary } from '../ai/summary.js';
import type { Db, Queryable } from '../db/index.js';
import { teamByCode } from '../sim/teams.js';

export interface MatchRow {
  id: string;
  title: string;
  status: string;
  currentGame: number;
}

export interface GameRow {
  matchId: string;
  game: number;
  team1: string;
  team2: string;
  venue: string;
  status: 'live' | 'complete';
  result: string | null;
  startedAt: string;
  endedAt: string | null;
}

type BallRow = { payload: Ball; commentary: string | null; commentary_source: Ball['commentarySource'] };

const toBall = (r: BallRow): Ball => ({ ...r.payload, commentary: r.commentary, commentarySource: r.commentary_source });

/** Data access for matches, games and balls. All SQL lives here. */
export class Store {
  /** Tiny read cache for hot paths (snapshot, Ask, scorecard): saves database egress on free tiers. */
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(readonly db: Db) {}

  private async cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private invalidate(matchId: string) {
    for (const k of this.cache.keys()) if (k.includes(`:${matchId}:`) || k.endsWith(`:${matchId}`)) this.cache.delete(k);
  }

  async ensureMatch(id: string, title: string): Promise<MatchRow> {
    await this.db.query(`INSERT INTO matches (id, title) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [id, title]);
    return (await this.getMatch(id))!;
  }

  /** ensureMatch keeps the title a match was created with, so a new one has to be written to rows that already exist. */
  async renameMatch(id: string, title: string): Promise<void> {
    await this.db.query(`UPDATE matches SET title = $2 WHERE id = $1 AND title <> $2`, [id, title]);
  }

  async getMatch(id: string): Promise<MatchRow | null> {
    const { rows } = await this.db.query<{ id: string; title: string; status: string; current_game: number }>(
      `SELECT id, title, status, current_game FROM matches WHERE id = $1`,
      [id],
    );
    const r = rows[0];
    return r ? { id: r.id, title: r.title, status: r.status, currentGame: r.current_game } : null;
  }

  async listMatches(): Promise<MatchRow[]> {
    const { rows } = await this.db.query<{ id: string; title: string; status: string; current_game: number }>(
      `SELECT id, title, status, current_game FROM matches ORDER BY created_at ASC`,
    );
    return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, currentGame: r.current_game }));
  }

  async setMatchStatus(id: string, status: string) {
    await this.db.query(`UPDATE matches SET status = $2 WHERE id = $1`, [id, status]);
  }

  async createGame(g: Omit<GameRow, 'status' | 'result' | 'startedAt' | 'endedAt'>): Promise<void> {
    await this.db.tx(async (q) => {
      await q.query(
        `INSERT INTO games (match_id, game, team1, team2, venue) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (match_id, game) DO NOTHING`,
        [g.matchId, g.game, g.team1, g.team2, g.venue],
      );
      await q.query(`UPDATE matches SET current_game = GREATEST(current_game, $2) WHERE id = $1`, [g.matchId, g.game]);
    });
  }

  async completeGame(matchId: string, game: number, result: string) {
    await this.db.query(`UPDATE games SET status = 'complete', result = $3, ended_at = now() WHERE match_id = $1 AND game = $2`, [
      matchId,
      game,
      result,
    ]);
  }

  async getGame(matchId: string, game: number): Promise<GameRow | null> {
    const { rows } = await this.db.query<Record<string, never>>(`SELECT * FROM games WHERE match_id = $1 AND game = $2`, [
      matchId,
      game,
    ]);
    return rows[0] ? mapGame(rows[0]) : null;
  }

  async latestGame(matchId: string): Promise<GameRow | null> {
    const { rows } = await this.db.query<Record<string, never>>(
      `SELECT * FROM games WHERE match_id = $1 ORDER BY game DESC LIMIT 1`,
      [matchId],
    );
    return rows[0] ? mapGame(rows[0]) : null;
  }

  gameMeta(g: GameRow): GameMeta {
    return {
      game: g.game,
      team1: teamByCode(g.team1),
      team2: teamByCode(g.team2),
      venue: g.venue,
      result: g.result,
      status: g.status,
    };
  }

  async insertBall(ball: Ball, q: Queryable = this.db): Promise<void> {
    this.invalidate(ball.matchId);
    const { commentary: _c, commentarySource: _s, ...payload } = ball;
    await q.query(
      `INSERT INTO balls (match_id, seq, game, innings, over_no, ball_in_over, is_legal, total_runs, is_wicket, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ball.matchId,
        ball.seq,
        ball.game,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.isLegal,
        ball.totalRuns,
        ball.wicket != null,
        JSON.stringify({ ...payload, commentary: null, commentarySource: null }),
        ball.ts,
      ],
    );
  }

  async setCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'template') {
    this.invalidate(matchId);
    await this.db.query(`UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2`, [
      matchId,
      seq,
      text,
      source,
    ]);
  }

  /** First ball still stored (older games are pruned). */
  async oldestSeq(matchId: string): Promise<number> {
    const { rows } = await this.db.query<{ s: number | null }>(`SELECT MIN(seq) AS s FROM balls WHERE match_id = $1`, [matchId]);
    return Number(rows[0]?.s ?? 0);
  }

  async latestSeq(matchId: string): Promise<number> {
    const { rows } = await this.db.query<{ s: number | null }>(`SELECT MAX(seq) AS s FROM balls WHERE match_id = $1`, [matchId]);
    return Number(rows[0]?.s ?? 0);
  }

  async latestBall(matchId: string): Promise<Ball | null> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT payload, commentary, commentary_source FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1`,
      [matchId],
    );
    return rows[0] ? toBall(rows[0]) : null;
  }

  /** Every ball with seq > since, ascending. Paged so a huge gap never loads everything at once. */
  async ballsSince(matchId: string, since: number, limit = 1000): Promise<Ball[]> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT payload, commentary, commentary_source FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
      [matchId, since, limit],
    );
    return rows.map(toBall);
  }

  /** Cached for up to 1 s and invalidated on every write by this instance (read paths only). */
  gameBallsCached(matchId: string, game: number): Promise<Ball[]> {
    return this.cached(`gb:${matchId}:${game}`, 1000, () => this.gameBalls(matchId, game));
  }

  async gameBalls(matchId: string, game: number): Promise<Ball[]> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT payload, commentary, commentary_source FROM balls WHERE match_id = $1 AND game = $2 ORDER BY seq ASC`,
      [matchId, game],
    );
    return rows.map(toBall);
  }

  async saveSummary(s: InningsSummary) {
    await this.db.query(
      `INSERT INTO innings_summaries (match_id, game, innings, headline, summary, highlights, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (match_id, game, innings) DO UPDATE SET headline = EXCLUDED.headline, summary = EXCLUDED.summary,
         highlights = EXCLUDED.highlights, source = EXCLUDED.source`,
      [s.matchId, s.game, s.innings, s.headline, s.summary, JSON.stringify(s.highlights), s.source],
    );
  }

  async summaries(matchId: string, game?: number): Promise<InningsSummary[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM innings_summaries WHERE match_id = $1 AND ($2::int IS NULL OR game = $2) ORDER BY game DESC, innings DESC LIMIT 10`,
      [matchId, game ?? null],
    );
    return rows.map((r) => ({
      matchId: r.match_id as string,
      game: r.game as number,
      innings: r.innings as number,
      headline: r.headline as string,
      summary: r.summary as string,
      highlights: r.highlights as InningsSummary['highlights'],
      source: r.source as InningsSummary['source'],
    }));
  }

  /**
   * Retention for free-tier storage: keep the balls of the last `keepGames` games of a looping match
   * (a reconnecting fan never needs older history) and a week of chat. Leaderboard points stay.
   */
  async pruneOldGames(matchId: string, currentGame: number, keepGames: number) {
    const cutoff = currentGame - keepGames;
    if (cutoff < 1) return { balls: 0 };
    const r = await this.db.query(`DELETE FROM balls WHERE match_id = $1 AND game <= $2`, [matchId, cutoff]);
    await this.db.query(`DELETE FROM chat_messages WHERE match_id = $1 AND created_at < now() - interval '7 days'`, [matchId]);
    await this.db.query(`DELETE FROM moderation_log WHERE created_at < now() - interval '7 days'`);
    return { balls: r.rowCount };
  }

  async kvGet<T>(key: string): Promise<T | null> {
    const { rows } = await this.db.query<{ value: T }>(`SELECT value FROM kv WHERE key = $1`, [key]);
    return rows[0]?.value ?? null;
  }

  async kvSet(key: string, value: unknown) {
    await this.db.query(`INSERT INTO kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [
      key,
      JSON.stringify(value),
    ]);
  }
}

function mapGame(r: Record<string, unknown>): GameRow {
  return {
    matchId: r.match_id as string,
    game: r.game as number,
    team1: r.team1 as string,
    team2: r.team2 as string,
    venue: r.venue as string,
    status: r.status as 'live' | 'complete',
    result: (r.result as string | null) ?? null,
    startedAt: new Date(r.started_at as string).toISOString(),
    endedAt: r.ended_at ? new Date(r.ended_at as string).toISOString() : null,
  };
}
