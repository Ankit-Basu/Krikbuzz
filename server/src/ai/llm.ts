import type { Config } from '../config.js';
import { log } from '../log.js';

export class LlmUnavailable extends Error {}

type Purpose = 'commentary' | 'interactive';

/** Token bucket: `rpm` requests per minute, refilled continuously. */
class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(private rpm: number) {
    this.tokens = rpm;
  }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.rpm, this.tokens + ((now - this.last) / 60_000) * this.rpm);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export interface ChatOptions {
  purpose: Purpose;
  model?: 'fast' | 'smart';
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  timeoutMs?: number;
}

export interface KeyStats {
  id: string; // "…abcd", never the key
  calls: number;
  rateLimited: number;
  remainingToday: number | null;
  coolingForSec: number;
  disabled: boolean;
}

export interface Llm {
  readonly available: boolean;
  readonly provider: string;
  chat(opts: ChatOptions): Promise<string>;
  /** Can a call for this purpose be made right now without eating into reserved budget? */
  canSpend(purpose: Purpose): boolean;
  stats(): { calls: number; failures: number; rateLimited: number; circuitOpenUntil: number; keys?: KeyStats[] };
}

interface KeyState {
  key: string;
  id: string;
  calls: number;
  rateLimited: number;
  remainingToday: number | null; // from x-ratelimit-remaining-requests (Groq: requests per day)
  cooldownUntil: number;
  disabled: boolean; // 401/403: wrong or revoked key
}

/** "1h2m3.5s" | "59.56s" | "250ms" | "7" (seconds) → ms */
export function parseDuration(v: string | null | undefined): number | null {
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v) * 1000;
  let ms = 0;
  let matched = false;
  for (const m of v.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(m[1]);
    ms += m[2] === 'h' ? n * 3_600_000 : m[2] === 'm' ? n * 60_000 : m[2] === 's' ? n * 1000 : n;
  }
  return matched ? ms : null;
}

/**
 * One client for every OpenAI-compatible endpoint (Groq, Gemini's OpenAI endpoint, OpenRouter, OpenAI).
 *
 * Key rotation: requests are spread round-robin across LLM_API_KEYS. Each key's remaining daily quota
 * is read from the provider's rate-limit headers; a 429 cools that key down until its reset and the
 * same request is retried on the next key. Commentary may not spend a key's last `commentaryReserve`
 * requests, so Ask / moderation / summaries keep working when the day's budget runs low.
 * Callers always have a deterministic fallback, so an LLM outage never breaks the live feed.
 */
export class OpenAiCompatibleLlm implements Llm {
  private buckets: Record<Purpose, Bucket>;
  private keys: KeyState[];
  private cursor = 0;
  private failures = 0;
  private consecutive = 0;
  private calls = 0;
  private rateLimited = 0;
  private openUntil = 0;

  constructor(private cfg: Config['llm']) {
    this.buckets = { commentary: new Bucket(cfg.commentaryRpm), interactive: new Bucket(cfg.interactiveRpm) };
    const list = cfg.apiKeys?.length ? cfg.apiKeys : cfg.apiKey ? [cfg.apiKey] : [];
    this.keys = list.map((key) => ({ key, id: `…${key.slice(-4)}`, calls: 0, rateLimited: 0, remainingToday: null, cooldownUntil: 0, disabled: false }));
  }

  get available() {
    return this.cfg.provider !== 'none' && this.keys.some((k) => !k.disabled);
  }

  get provider() {
    return this.cfg.provider;
  }

  private usable(k: KeyState, purpose: Purpose, now: number) {
    if (k.disabled || now < k.cooldownUntil) return false;
    const reserve = purpose === 'commentary' ? this.cfg.commentaryReserve : 0;
    return k.remainingToday == null || k.remainingToday > reserve;
  }

  /** Next usable key, round-robin, skipping keys already tried for this request. */
  private pick(purpose: Purpose, tried: Set<KeyState>): KeyState | null {
    const now = Date.now();
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[(this.cursor + i) % this.keys.length]!;
      if (!tried.has(k) && this.usable(k, purpose, now)) {
        this.cursor = (this.cursor + i + 1) % this.keys.length;
        return k;
      }
    }
    return null;
  }

  canSpend(purpose: Purpose) {
    const now = Date.now();
    return this.available && now >= this.openUntil && this.keys.some((k) => this.usable(k, purpose, now));
  }

  stats() {
    const now = Date.now();
    return {
      calls: this.calls,
      failures: this.failures,
      rateLimited: this.rateLimited,
      circuitOpenUntil: this.openUntil,
      keys: this.keys.map((k) => ({
        id: k.id,
        calls: k.calls,
        rateLimited: k.rateLimited,
        remainingToday: k.remainingToday,
        coolingForSec: Math.max(0, Math.round((k.cooldownUntil - now) / 1000)),
        disabled: k.disabled,
      })),
    };
  }

  private body(o: ChatOptions) {
    const model = o.model === 'smart' ? this.cfg.modelSmart : this.cfg.modelFast;
    const reasoning = /gpt-oss/i.test(model);
    return JSON.stringify({
      model,
      temperature: o.temperature ?? 0.4,
      // reasoning models spend hidden tokens before answering: give them room, keep effort low
      max_tokens: reasoning ? Math.max(300, (o.maxTokens ?? 200) * 3) : (o.maxTokens ?? 200),
      ...(reasoning ? { reasoning_effort: 'low', include_reasoning: false } : {}),
      messages: [
        { role: 'system', content: o.system },
        { role: 'user', content: o.user },
      ],
      ...(o.json ? { response_format: { type: 'json_object' } } : {}),
    });
  }

  async chat(o: ChatOptions): Promise<string> {
    if (!this.available) throw new LlmUnavailable('no LLM configured');
    if (Date.now() < this.openUntil) throw new LlmUnavailable('circuit open');
    if (!this.buckets[o.purpose].take()) {
      this.rateLimited++;
      throw new LlmUnavailable('local rate budget exhausted');
    }
    const tried = new Set<KeyState>();
    for (;;) {
      const k = this.pick(o.purpose, tried);
      if (!k) throw new LlmUnavailable(o.purpose === 'commentary' ? 'commentary budget reserved or all keys cooling down' : 'all keys rate limited');
      tried.add(k);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? this.cfg.timeoutMs);
      this.calls++;
      k.calls++;
      try {
        const res = await fetch(`${this.cfg.baseUrl}/chat/completions`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${k.key}` },
          body: this.body(o),
        });
        const remaining = res.headers.get('x-ratelimit-remaining-requests');
        if (remaining != null && remaining !== '' && !Number.isNaN(Number(remaining))) k.remainingToday = Number(remaining);
        if (k.remainingToday === 0) {
          k.cooldownUntil = Date.now() + (parseDuration(res.headers.get('x-ratelimit-reset-requests')) ?? 3_600_000);
        }
        if (res.status === 429) {
          this.rateLimited++;
          k.rateLimited++;
          const wait = parseDuration(res.headers.get('retry-after')) ?? parseDuration(res.headers.get('x-ratelimit-reset-requests')) ?? 30_000;
          k.cooldownUntil = Date.now() + Math.min(wait, 6 * 3_600_000);
          log.warn(`[llm] key ${k.id} rate limited, cooling ${Math.round(wait / 1000)}s; rotating`);
          continue; // same request, next key
        }
        if (res.status === 401 || res.status === 403) {
          k.disabled = true;
          log.error(`[llm] key ${k.id} rejected (${res.status}); disabled, rotating`);
          continue;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 200)}`);
        }
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) throw new Error('empty LLM response');
        this.consecutive = 0;
        return text;
      } catch (e) {
        this.failures++;
        this.consecutive++;
        if (this.consecutive >= 5) this.trip(30_000);
        log.debug('[llm] call failed', (e as Error).message);
        throw new LlmUnavailable((e as Error).name === 'AbortError' ? 'timeout' : (e as Error).message);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private trip(ms: number) {
    this.openUntil = Date.now() + ms;
    this.consecutive = 0;
    log.warn(`[llm] circuit open for ${ms / 1000}s`);
  }
}

/** Test double / offline mode. */
export class NoLlm implements Llm {
  readonly available = false;
  readonly provider = 'none';
  async chat(): Promise<string> {
    throw new LlmUnavailable('no LLM configured');
  }
  canSpend() {
    return false;
  }
  stats() {
    return { calls: 0, failures: 0, rateLimited: 0, circuitOpenUntil: 0 };
  }
}

/** Pull the first JSON object out of a model reply (models sometimes wrap it in prose / fences). */
export function parseJsonObject<T>(text: string): T | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
