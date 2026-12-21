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

export interface Llm {
  readonly available: boolean;
  readonly provider: string;
  chat(opts: ChatOptions): Promise<string>;
  stats(): { calls: number; failures: number; rateLimited: number; circuitOpenUntil: number };
}

/**
 * One client for every OpenAI-compatible endpoint (Groq, Gemini's OpenAI endpoint, OpenRouter, OpenAI).
 * Protects the free tier with per-purpose token buckets and a circuit breaker; callers must always
 * have a deterministic fallback, so an LLM outage never breaks the live feed.
 */
export class OpenAiCompatibleLlm implements Llm {
  private buckets: Record<Purpose, Bucket>;
  private failures = 0;
  private consecutive = 0;
  private calls = 0;
  private rateLimited = 0;
  private openUntil = 0;

  constructor(private cfg: Config['llm']) {
    this.buckets = { commentary: new Bucket(cfg.commentaryRpm), interactive: new Bucket(cfg.interactiveRpm) };
  }

  get available() {
    return this.cfg.provider !== 'none' && !!this.cfg.apiKey;
  }

  get provider() {
    return this.cfg.provider;
  }

  stats() {
    return { calls: this.calls, failures: this.failures, rateLimited: this.rateLimited, circuitOpenUntil: this.openUntil };
  }

  async chat(o: ChatOptions): Promise<string> {
    if (!this.available) throw new LlmUnavailable('no LLM configured');
    if (Date.now() < this.openUntil) throw new LlmUnavailable('circuit open');
    if (!this.buckets[o.purpose].take()) {
      this.rateLimited++;
      throw new LlmUnavailable('local rate budget exhausted');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? this.cfg.timeoutMs);
    this.calls++;
    try {
      const res = await fetch(`${this.cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify({
          model: o.model === 'smart' ? this.cfg.modelSmart : this.cfg.modelFast,
          temperature: o.temperature ?? 0.4,
          max_tokens: o.maxTokens ?? 200,
          messages: [
            { role: 'system', content: o.system },
            { role: 'user', content: o.user },
          ],
          ...(o.json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        if (res.status === 429) {
          this.trip(20_000);
          throw new LlmUnavailable(`provider rate limited: ${body.slice(0, 120)}`);
        }
        throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 200)}`);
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
      if (e instanceof LlmUnavailable) throw e;
      log.debug('[llm] call failed', (e as Error).message);
      throw new LlmUnavailable((e as Error).name === 'AbortError' ? 'timeout' : (e as Error).message);
    } finally {
      clearTimeout(timer);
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
