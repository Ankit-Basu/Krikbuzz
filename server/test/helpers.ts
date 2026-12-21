import type { AddressInfo } from 'node:net';
import request from 'supertest';
import WebSocket from 'ws';
import type { Llm } from '../src/ai/llm.js';
import { bootstrap, type Running } from '../src/bootstrap.js';

export interface TestApp {
  sys: Running;
  url: string;
  wsUrl: string;
  http: ReturnType<typeof request>;
  tick(n?: number): Promise<void>;
  signup(name?: string): Promise<{ token: string; user: { id: string; role: string } }>;
  adminToken(): Promise<string>;
  close(): Promise<void>;
}

let counter = 0;

/** A fully wired app on an in-memory Postgres (PGlite), random port, manual simulator, no LLM. */
export async function startTestApp(opts: { llm?: Llm } = {}): Promise<TestApp> {
  const sys = await bootstrap(
    {
      databaseUrl: '',
      redisUrl: '',
      pgliteDir: 'memory://',
      simulatorEnabled: false,
      simSeed: 42,
      adminEmail: 'admin@test.dev',
      adminPassword: 'admin-pass-123',
      jwtSecret: 'test-secret',
      llm: { provider: 'none', apiKey: '', apiKeys: [], baseUrl: '', modelFast: '', modelSmart: '', commentaryRpm: 0, interactiveRpm: 0, timeoutMs: 1000, commentaryMode: 'over', commentaryReserve: 0 },
    },
    opts,
  );
  await new Promise<void>((r) => sys.server.listen(0, '127.0.0.1', () => r()));
  const port = (sys.server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;
  const runner = sys.simulator.runner('demo')!;
  return {
    sys,
    url,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    http: request(url),
    async tick(n = 1) {
      for (let i = 0; i < n; i++) await runner.tick();
    },
    async signup(name = 'Fan') {
      const email = `fan${Date.now()}${counter++}@test.dev`;
      const res = await request(url).post('/api/auth/signup').send({ email, password: 'secret123', name });
      return res.body;
    },
    async adminToken() {
      const res = await request(url).post('/api/auth/login').send({ email: 'admin@test.dev', password: 'admin-pass-123' });
      return res.body.token;
    },
    close: () => sys.close(),
  };
}

export async function eventually<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 5000, stepMs = 50): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('eventually: timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Collect WebSocket messages; resolves once `until` returns true. */
export function collect(url: string, until: (msgs: Record<string, unknown>[]) => boolean, timeoutMs = 8000) {
  return new Promise<{ msgs: Record<string, unknown>[]; ws: WebSocket }>((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs: Record<string, unknown>[] = [];
    const t = setTimeout(() => reject(new Error(`ws timeout, got ${msgs.length} msgs`)), timeoutMs);
    ws.on('message', (raw) => {
      msgs.push(JSON.parse(raw.toString()));
      if (until(msgs)) {
        clearTimeout(t);
        resolve({ msgs, ws });
      }
    });
    ws.on('error', reject);
  });
}
