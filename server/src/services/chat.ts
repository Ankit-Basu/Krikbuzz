import { randomUUID } from 'node:crypto';
import { moderate, type ModerationResult } from '../ai/moderation.js';
import type { Llm } from '../ai/llm.js';
import type { Bus } from '../bus/index.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { RateLimiter } from '../infra/coordination.js';

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export class ChatService {
  constructor(
    private db: Db,
    private bus: Bus,
    private llm: Llm,
    private limiter: RateLimiter,
    private cfg: Config['chatRateLimit'],
  ) {}

  /** rate limit → moderation → persist → fan out. Every attempt counts toward the limit, blocked ones too. */
  async post(user: { id: string; name: string }, matchId: string, raw: string): Promise<ChatMessage> {
    const text = raw.replace(/\s+/g, ' ').trim();
    const rl = await this.limiter.hit(`chat:${matchId}:${user.id}`, this.cfg.max, this.cfg.windowMs);
    if (!rl.ok) {
      throw new HttpError(429, 'RATE_LIMITED', `Slow down: max ${this.cfg.max} messages per ${this.cfg.windowMs / 1000} seconds.`, {
        retryAfterMs: rl.retryAfterMs,
      });
    }
    const verdict: ModerationResult = await moderate(text, this.llm);
    if (!verdict.allowed) {
      await this.db
        .query(`INSERT INTO moderation_log (id, match_id, user_id, text, category, source) VALUES ($1, $2, $3, $4, $5, $6)`, [
          randomUUID(),
          matchId,
          user.id,
          text.slice(0, 500),
          verdict.category,
          verdict.source,
        ])
        .catch(() => {});
      throw new HttpError(422, 'MODERATION_BLOCKED', verdict.reason || 'Message blocked by moderation.', {
        category: verdict.category,
        source: verdict.source,
      });
    }
    const msg: ChatMessage = { id: randomUUID(), matchId, userId: user.id, name: user.name, text, createdAt: new Date().toISOString() };
    await this.db.query(`INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
      msg.id,
      matchId,
      user.id,
      user.name,
      text,
      msg.createdAt,
    ]);
    await this.bus.publish(matchId, JSON.stringify({ type: 'chat', message: msg }));
    return msg;
  }

  async recent(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT id, match_id, user_id, user_name, text, created_at FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [matchId, limit],
    );
    return rows
      .map((r) => ({
        id: r.id as string,
        matchId: r.match_id as string,
        userId: r.user_id as string,
        name: r.user_name as string,
        text: r.text as string,
        createdAt: new Date(r.created_at as string).toISOString(),
      }))
      .reverse();
  }
}
