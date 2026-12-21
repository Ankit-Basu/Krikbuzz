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
  constructor(readonly db: Db) {}

  async ensureMatch(id: string, title: string): Promise<MatchRow> {
    await this.db.query(`INSERT INTO matches (id, title) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [id, title]);
    return (await this.getMatch(id))!;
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
    await this.db.query(`UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2`, [
      matchId,
      seq,
      text,
      source,
    ]);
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
