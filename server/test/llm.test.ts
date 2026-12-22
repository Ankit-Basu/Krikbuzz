import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Ball } from '../../shared/cricket.js';
import { aiCommentaryBatch, templateCommentary } from '../src/ai/commentary.js';
import { LlmUnavailable, OpenAiCompatibleLlm, parseDuration } from '../src/ai/llm.js';
import { GameEngine } from '../src/sim/engine.js';
import { createRng } from '../src/sim/rng.js';
import { fixtureFor } from '../src/sim/teams.js';

/** Mock OpenAI-compatible provider: behaviour per API key (or "key|model"), records which key served each call. */
type Behaviour = { status: number; remaining?: number; reply?: string; headers?: Record<string, string> };
let behaviour: Record<string, Behaviour> = {};
const served: string[] = [];
const servedModels: string[] = [];
let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const key = (req.headers.authorization ?? '').replace('Bearer ', '');
    served.push(key);
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const { model } = JSON.parse(raw) as { model: string };
      servedModels.push(model);
      const b = behaviour[`${key}|${model}`] ?? behaviour[key] ?? { status: 200 };
      const headers: Record<string, string> = { 'content-type': 'application/json', ...(b.headers ?? {}) };
      if (b.remaining != null) {
        headers['x-ratelimit-remaining-requests'] = String(b.remaining);
        headers['x-ratelimit-reset-requests'] = '2m30s';
      }
      res.writeHead(b.status, headers);
      res.end(JSON.stringify(b.status === 200 ? { choices: [{ message: { content: b.reply ?? 'ok' } }] } : { error: { message: 'nope' } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  behaviour = {};
  served.length = 0;
  servedModels.length = 0;
});

const llm = (keys: string[], reserve = 0) =>
  new OpenAiCompatibleLlm({
    provider: 'groq',
    apiKey: keys[0]!,
    apiKeys: keys,
    baseUrl,
    modelFast: 'fast-model',
    modelSmart: 'smart-model',
    commentaryRpm: 1000,
    interactiveRpm: 1000,
    timeoutMs: 3000,
    commentaryMode: 'over',
    commentaryReserve: reserve,
  });
const ask = (l: OpenAiCompatibleLlm, purpose: 'commentary' | 'interactive' = 'interactive') => l.chat({ purpose, system: 's', user: 'u' });

describe('LLM key rotation', () => {
  it('spreads requests round-robin across keys', async () => {
    const l = llm(['k1', 'k2', 'k3']);
    for (let i = 0; i < 6; i++) await ask(l);
    expect(served).toEqual(['k1', 'k2', 'k3', 'k1', 'k2', 'k3']);
  });

  it('retries the same request on the next key after a 429 and cools the limited key down', async () => {
    behaviour.k1 = { status: 429, headers: { 'retry-after': '60' } };
    behaviour.k2 = { status: 200, reply: 'from k2' };
    const l = llm(['k1', 'k2']);
    expect(await ask(l)).toBe('from k2');
    expect(served).toEqual(['k1', 'k2']);
    served.length = 0;
    await ask(l);
    await ask(l);
    expect(served).toEqual(['k2', 'k2']); // k1 is cooling down
    const k1 = l.stats().keys!.find((k) => k.id === '…k1')!;
    expect(k1.rateLimited).toBe(1);
    expect(k1.models['fast-model']!.coolingForSec).toBeGreaterThan(50);
  });

  it('disables a rejected key (401) and keeps working on the others', async () => {
    behaviour.bad = { status: 401 };
    const l = llm(['bad', 'good']);
    expect(await ask(l)).toBe('ok');
    expect(l.stats().keys!.find((k) => k.id === '…bad')!.disabled).toBe(true);
  });

  it('throws LlmUnavailable when every key is limited, so callers fall back', async () => {
    behaviour.k1 = { status: 429 };
    behaviour.k2 = { status: 429 };
    const l = llm(['k1', 'k2']);
    await expect(ask(l)).rejects.toBeInstanceOf(LlmUnavailable);
    expect(l.canSpend('interactive')).toBe(false);
  });

  it('keeps the last daily requests of each key for Ask/moderation, not commentary', async () => {
    behaviour.k1 = { status: 200, remaining: 5 };
    const l = llm(['k1'], 10);
    await ask(l, 'interactive'); // learns remaining = 5 from the headers
    expect(l.canSpend('commentary')).toBe(false);
    expect(l.canSpend('interactive')).toBe(true);
    await expect(ask(l, 'commentary')).rejects.toBeInstanceOf(LlmUnavailable);
    expect(await ask(l, 'interactive')).toBe('ok');
  });

  it('limits are per model: when the smart model runs out, Ask uses the fast one', async () => {
    const out = { status: 429, headers: { 'retry-after': '864' } };
    behaviour = { 'k1|smart-model': out, 'k2|smart-model': out, 'k1|fast-model': { status: 200, reply: 'from fast' }, 'k2|fast-model': { status: 200, reply: 'from fast' } };
    const l = llm(['k1', 'k2']);
    const smart = () => l.chat({ purpose: 'interactive', model: 'smart', system: 's', user: 'u' });
    expect(await smart()).toBe('from fast');
    expect(servedModels).toEqual(['smart-model', 'smart-model', 'fast-model']);
    servedModels.length = 0;
    expect(await smart()).toBe('from fast');
    expect(servedModels).toEqual(['fast-model']); // doesn't ask the exhausted model again
    expect(l.canSpend('interactive', 'smart')).toBe(true);
    expect(l.canSpend('commentary')).toBe(true);
  });

  it('parses provider reset durations', () => {
    expect(parseDuration('2m59.56s')).toBeCloseTo(179_560);
    expect(parseDuration('1h0m1s')).toBe(3_601_000);
    expect(parseDuration('250ms')).toBe(250);
    expect(parseDuration('7')).toBe(7000);
    expect(parseDuration(null)).toBeNull();
  });
});

describe('per-over AI commentary batch', () => {
  it('keeps grounded lines and drops any line with an invented number', async () => {
    const rng = createRng(9);
    const fx = fixtureFor(1, true);
    const e = new GameEngine('demo', 1, fx.team1, fx.team2, fx.venue);
    const over: Ball[] = [];
    let seq = 0;
    while (!over.some((b) => b.events.includes('OVER_END'))) over.push(e.apply(e.nextDelivery(rng), { seq: ++seq, ts: new Date().toISOString() }));
    const lines = over.map((b, i) => ({
      seq: b.seq,
      text: i === 1 ? `${b.batter} has now hit 999 boundaries this season!` : templateCommentary(b),
    }));
    behaviour.k1 = { status: 200, reply: JSON.stringify({ lines }) };
    const out = await aiCommentaryBatch(llm(['k1']), over);
    expect(out.size).toBe(over.length - 1);
    expect(out.has(over[1]!.seq)).toBe(false);
    expect(served).toEqual(['k1']); // one request for the whole over
  });
});
