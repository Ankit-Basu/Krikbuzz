import path from 'node:path';
import dotenv from 'dotenv';
import { randomBytes, randomUUID } from 'node:crypto';

// one .env at the repo root works whether we run from the root or from server/
dotenv.config({ path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')], quiet: true });

// empty strings in .env (e.g. `JWT_SECRET=`) mean "not set", not "set to empty"
const env: Record<string, string | undefined> = Object.fromEntries(
  Object.entries(process.env).map(([k, v]) => [k, v === '' ? undefined : v]),
);
const num = (v: string | undefined, d: number) => (v != null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);
const bool = (v: string | undefined, d: boolean) => (v == null || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

export type LlmProvider = 'groq' | 'gemini' | 'openrouter' | 'openai' | 'custom' | 'none';

const PROVIDER_DEFAULTS: Record<Exclude<LlmProvider, 'none' | 'custom'>, { baseUrl: string; fast: string; smart: string }> = {
  // Groq retired the Llama 3.x chat models; gpt-oss is what free keys get (Dec 2026)
  groq: { baseUrl: 'https://api.groq.com/openai/v1', fast: 'openai/gpt-oss-20b', smart: 'openai/gpt-oss-120b' },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    fast: 'gemini-2.5-flash-lite',
    smart: 'gemini-2.5-flash',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    fast: 'meta-llama/llama-3.1-8b-instruct',
    smart: 'meta-llama/llama-3.3-70b-instruct',
  },
  openai: { baseUrl: 'https://api.openai.com/v1', fast: 'gpt-4o-mini', smart: 'gpt-4o-mini' },
};

function llmConfig() {
  // LLM_API_KEYS="k1,k2,k3" (rotated) or a single LLM_API_KEY; provider-specific names also work
  const raw = env.LLM_API_KEYS ?? env.LLM_API_KEY ?? env.GROQ_API_KEY ?? env.GEMINI_API_KEY ?? env.OPENROUTER_API_KEY ?? '';
  const keys = [...new Set(raw.split(',').map((k) => k.trim()).filter(Boolean))];
  let provider = (env.LLM_PROVIDER as LlmProvider | undefined) ?? undefined;
  if (!provider) {
    if (env.GROQ_API_KEY) provider = 'groq';
    else if (env.GEMINI_API_KEY) provider = 'gemini';
    else if (env.OPENROUTER_API_KEY) provider = 'openrouter';
    else provider = keys.length ? 'groq' : 'none';
  }
  if (!keys.length || provider === 'none') {
    return { provider: 'none' as LlmProvider, apiKey: '', apiKeys: [] as string[], baseUrl: '', modelFast: '', modelSmart: '' };
  }
  const d = provider === 'custom' ? { baseUrl: '', fast: '', smart: '' } : PROVIDER_DEFAULTS[provider];
  return {
    provider,
    apiKey: keys[0]!,
    apiKeys: keys,
    baseUrl: (env.LLM_BASE_URL ?? d.baseUrl).replace(/\/$/, ''),
    modelFast: env.LLM_MODEL_FAST ?? env.LLM_MODEL ?? d.fast,
    modelSmart: env.LLM_MODEL_SMART ?? env.LLM_MODEL ?? d.smart,
  };
}

/** "https://app-*.example.com" allows every host that fits; `*` never crosses a dot, so the domain stays fixed. */
export function originPattern(origin: string): string | RegExp {
  if (!origin.includes('*')) return origin;
  return new RegExp(`^${origin.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]*')}$`);
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const production = env.NODE_ENV === 'production';
  const jwtSecret = env.JWT_SECRET ?? (production ? '' : 'dev-only-insecure-secret-change-me');
  const base: Config = {
    production,
    port: num(env.PORT, 8787),
    instanceId: env.INSTANCE_ID ?? `${(env.HOSTNAME ?? 'local').slice(0, 12)}-${randomUUID().slice(0, 6)}`,
    databaseUrl: env.DATABASE_URL ?? '',
    pgliteDir: env.PGLITE_DIR ?? '.data/pglite',
    redisUrl: env.REDIS_URL ?? '',
    jwtSecret: jwtSecret || randomBytes(32).toString('hex'),
    jwtTtl: env.JWT_TTL ?? '7d',
    adminEmail: (env.ADMIN_EMAIL ?? 'admin@krikbuzz.live').toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD ?? (production ? '' : 'admin12345'),
    demoFanEmail: (env.DEMO_FAN_EMAIL ?? 'fan@krikbuzz.live').toLowerCase(),
    demoFanPassword: env.DEMO_FAN_PASSWORD ?? (production ? '' : 'fanpass123'),
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(originPattern),
    simulatorEnabled: bool(env.SIMULATOR_ENABLED, true),
    demoMatchId: env.DEMO_MATCH_ID ?? 'demo',
    ballIntervalMs: Math.min(3000, Math.max(300, num(env.BALL_INTERVAL_MS, 2500))),
    simSeed: num(env.SIM_SEED, Date.now() % 2147483647),
    chatRateLimit: { max: num(env.CHAT_RATE_MAX, 5), windowMs: num(env.CHAT_RATE_WINDOW_MS, 10_000) },
    llm: {
      ...llmConfig(),
      commentaryRpm: num(env.LLM_COMMENTARY_RPM, 24),
      interactiveRpm: num(env.LLM_INTERACTIVE_RPM, 20),
      timeoutMs: num(env.LLM_TIMEOUT_MS, 6000),
      // "over": instant template line per ball, then ONE call per over upgrades all its lines (6x fewer calls)
      // "ball": one call per ball (needs a paid tier) · "off": templates only
      commentaryMode: ((env.LLM_COMMENTARY_MODE as 'ball' | 'over' | 'off' | undefined) ?? 'over'),
      // daily requests per key that commentary may NOT touch, so Ask / moderation / summaries keep working
      commentaryReserve: num(env.LLM_COMMENTARY_RESERVE, 30),
    },
    vapid: {
      publicKey: env.VAPID_PUBLIC_KEY ?? '',
      privateKey: env.VAPID_PRIVATE_KEY ?? '',
      subject: env.VAPID_SUBJECT ?? 'mailto:admin@krikbuzz.live',
    },
    webDist: env.WEB_DIST ?? '',
    maxClientsPerInstance: num(env.MAX_WS_CLIENTS, 20_000),
    ringSize: num(env.RING_SIZE, 2000),
    retainGames: num(env.RETAIN_GAMES, 4),
    logLevel: (env.LOG_LEVEL as Config['logLevel']) ?? 'info',
  };
  if (production && !env.JWT_SECRET) {
    console.warn('[config] JWT_SECRET is not set: generated a random one, tokens will not survive restarts.');
  }
  return { ...base, ...overrides, llm: { ...base.llm, ...(overrides.llm ?? {}) } };
}

export interface Config {
  production: boolean;
  port: number;
  instanceId: string;
  databaseUrl: string;
  pgliteDir: string; // "memory://" for an in-memory database (tests)
  redisUrl: string;
  jwtSecret: string;
  jwtTtl: string;
  adminEmail: string;
  adminPassword: string;
  demoFanEmail: string;
  demoFanPassword: string;
  corsOrigins: (string | RegExp)[];
  simulatorEnabled: boolean;
  demoMatchId: string;
  ballIntervalMs: number;
  simSeed: number;
  chatRateLimit: { max: number; windowMs: number };
  llm: {
    provider: LlmProvider;
    apiKey: string;
    apiKeys: string[];
    baseUrl: string;
    modelFast: string;
    modelSmart: string;
    commentaryRpm: number;
    interactiveRpm: number;
    timeoutMs: number;
    commentaryMode: 'ball' | 'over' | 'off';
    commentaryReserve: number;
  };
  vapid: { publicKey: string; privateKey: string; subject: string };
  webDist: string;
  maxClientsPerInstance: number;
  ringSize: number;
  retainGames: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}
