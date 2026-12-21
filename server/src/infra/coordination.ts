import type { Redis } from 'ioredis';
import { log } from '../log.js';

/**
 * Leader election: exactly one instance runs the ball simulator for a match.
 * Without Redis the single process is always leader. With Redis we use SET NX PX + a
 * compare-and-extend Lua script, so a crashed leader's lock expires and another instance takes over.
 */
export interface LeaderElector {
  isLeader(matchId: string): boolean;
  start(matchId: string, onChange: (leader: boolean) => void): void;
  stop(): Promise<void>;
}

export class SoloLeader implements LeaderElector {
  isLeader() {
    return true;
  }
  start(_matchId: string, onChange: (leader: boolean) => void) {
    onChange(true);
  }
  async stop() {}
}

const EXTEND = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

export class RedisLeader implements LeaderElector {
  private leading = new Map<string, boolean>();
  private timers: NodeJS.Timeout[] = [];
  constructor(
    private redis: Redis,
    private instanceId: string,
    private ttlMs = 10_000,
  ) {}

  isLeader(matchId: string) {
    return this.leading.get(matchId) === true;
  }

  start(matchId: string, onChange: (leader: boolean) => void) {
    const key = `kb:leader:${matchId}`;
    const tick = async () => {
      try {
        const was = this.isLeader(matchId);
        let now: boolean;
        if (was) {
          now = (await this.redis.eval(EXTEND, 1, key, this.instanceId, String(this.ttlMs))) === 1;
        } else {
          now = (await this.redis.set(key, this.instanceId, 'PX', this.ttlMs, 'NX')) === 'OK';
        }
        if (now !== was) {
          this.leading.set(matchId, now);
          log.info(`[leader] ${this.instanceId} ${now ? 'acquired' : 'lost'} leadership of ${matchId}`);
          onChange(now);
        }
      } catch (e) {
        if (this.isLeader(matchId)) {
          this.leading.set(matchId, false);
          onChange(false);
        }
        log.warn('[leader] redis error', (e as Error).message);
      }
    };
    void tick();
    this.timers.push(setInterval(tick, Math.floor(this.ttlMs / 3)));
  }

  async stop() {
    this.timers.forEach(clearInterval);
    for (const [matchId, leading] of this.leading) {
      if (leading) await this.redis.eval(RELEASE, 1, `kb:leader:${matchId}`, this.instanceId).catch(() => {});
    }
  }
}

/** Sliding-window rate limiter: `max` hits per `windowMs` per key. */
export interface RateLimiter {
  hit(key: string, max: number, windowMs: number): Promise<{ ok: boolean; remaining: number; retryAfterMs: number }>;
}

export class MemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  private sweeper = setInterval(() => this.sweep(), 60_000).unref();
  async hit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const arr = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (arr.length >= max) {
      this.hits.set(key, arr);
      return { ok: false, remaining: 0, retryAfterMs: Math.max(1, arr[0]! + windowMs - now) };
    }
    arr.push(now);
    this.hits.set(key, arr);
    return { ok: true, remaining: max - arr.length, retryAfterMs: 0 };
  }
  private sweep() {
    const now = Date.now();
    for (const [k, arr] of this.hits) if (!arr.length || arr[arr.length - 1]! < now - 300_000) this.hits.delete(k);
  }
  close() {
    clearInterval(this.sweeper);
  }
}

// Atomic sliding window in Redis (sorted set of timestamps).
const SLIDING = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('zremrangebyscore', key, 0, now - window)
local count = redis.call('zcard', key)
if count >= max then
  local oldest = redis.call('zrange', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('zadd', key, now, member)
redis.call('pexpire', key, window)
return {1, max - count - 1}
`;

export class RedisRateLimiter implements RateLimiter {
  private n = 0;
  constructor(private redis: Redis) {}
  async hit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const [ok, v] = (await this.redis.eval(SLIDING, 1, `kb:rl:${key}`, now, windowMs, max, `${now}-${this.n++}-${Math.random()}`)) as [
      number,
      number,
    ];
    return ok === 1 ? { ok: true, remaining: v, retryAfterMs: 0 } : { ok: false, remaining: 0, retryAfterMs: Math.max(1, v) };
  }
}

/** Viewer counts per match, summed across instances when Redis is present. */
export interface Presence {
  report(matchId: string, count: number): Promise<void>;
  total(matchId: string): Promise<number>;
}

export class LocalPresence implements Presence {
  private counts = new Map<string, number>();
  async report(matchId: string, count: number) {
    this.counts.set(matchId, count);
  }
  async total(matchId: string) {
    return this.counts.get(matchId) ?? 0;
  }
}

export class RedisPresence implements Presence {
  constructor(
    private redis: Redis,
    private instanceId: string,
  ) {}
  async report(matchId: string, count: number) {
    const key = `kb:presence:${matchId}`;
    await this.redis.hset(key, this.instanceId, `${count}:${Date.now()}`);
    await this.redis.pexpire(key, 60_000);
  }
  async total(matchId: string) {
    const all = await this.redis.hgetall(`kb:presence:${matchId}`);
    const now = Date.now();
    let sum = 0;
    for (const v of Object.values(all)) {
      const [c, t] = v.split(':').map(Number);
      if (now - (t ?? 0) < 30_000) sum += c ?? 0;
    }
    return sum;
  }
}
