import http from 'node:http';
import { NoLlm, OpenAiCompatibleLlm, type Llm } from './ai/llm.js';
import { createRedis, LocalBus, RedisBus, type Bus } from './bus/index.js';
import { loadConfig, type Config } from './config.js';
import { createDb } from './db/index.js';
import { createApp, type Services } from './http/app.js';
import { Hub } from './hub/hub.js';
import {
  LocalPresence,
  MemoryRateLimiter,
  RedisLeader,
  RedisPresence,
  RedisRateLimiter,
  SoloLeader,
  type LeaderElector,
  type Presence,
  type RateLimiter,
} from './infra/coordination.js';
import type { KeepAlive } from './infra/keepalive.js';
import { log } from './log.js';
import { AuthService } from './services/auth.js';
import { ChatService } from './services/chat.js';
import { PredictionService } from './services/predictions.js';
import { PushService } from './services/push.js';
import { Store } from './services/store.js';
import { Simulator } from './sim/runner.js';

export interface Running extends Services {
  server: http.Server;
  hub: Hub;
  presence: Presence;
  close(): Promise<void>;
}

/** Build the whole system. Tests call this with overrides (in-memory PGlite, no LLM, manual simulator). */
export async function bootstrap(overrides: Partial<Config> = {}, opts: { llm?: Llm } = {}): Promise<Running> {
  const config = loadConfig(overrides);
  const db = await createDb({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
  const store = new Store(db);

  let bus: Bus;
  let leader: LeaderElector;
  let limiter: RateLimiter;
  let presence: Presence;
  const redis = config.redisUrl ? createRedis(config.redisUrl) : null;
  if (redis) {
    bus = new RedisBus(redis, config.redisUrl);
    leader = new RedisLeader(redis, config.instanceId);
    limiter = new RedisRateLimiter(redis);
    presence = new RedisPresence(redis, config.instanceId);
  } else {
    bus = new LocalBus();
    leader = new SoloLeader();
    limiter = new MemoryRateLimiter();
    presence = new LocalPresence();
  }

  const llm = opts.llm ?? (config.llm.provider === 'none' ? new NoLlm() : new OpenAiCompatibleLlm(config.llm));
  const auth = new AuthService(db, config);
  await auth.ensureAdmin();
  const predictions = new PredictionService(db, store);
  const chat = new ChatService(db, bus, llm, limiter, config.chatRateLimit);
  const push = new PushService(db, store, config.vapid);
  await push.init().catch((e) => log.warn('[push] disabled:', (e as Error).message));

  const title = 'Krikbuzz Demo League';
  await store.ensureMatch(config.demoMatchId, title);
  await store.renameMatch(config.demoMatchId, title);
  const simulator = new Simulator({ store, bus, llm, predictions, presence, push, commentaryMode: config.llm.commentaryMode, retainGames: config.retainGames }, leader, {
    enabled: config.simulatorEnabled,
    intervalMs: config.ballIntervalMs,
    seed: config.simSeed,
  });
  const matchIds = new Set((await store.listMatches()).map((m) => m.id));
  const hub = new Hub(store, bus, presence, {
    ringSize: config.ringSize,
    maxClients: config.maxClientsPerInstance,
    instanceId: config.instanceId,
    knownMatch: async (id) => matchIds.has(id) || ((await store.getMatch(id)) != null && matchIds.add(id) != null),
  });
  for (const id of matchIds) {
    await hub.warm(id);
    await simulator.add(id);
  }

  const keepAlive: KeepAlive = { scheduled: false, lastPingAt: null };
  const app = createApp({ config, db, store, bus, auth, predictions, chat, llm, push, simulator, hub, limiter, keepAlive });
  const server = http.createServer(app);
  server.keepAliveTimeout = 65_000; // longer than typical load balancer idle timeouts
  hub.attach(server);

  return {
    config,
    db,
    store,
    bus,
    auth,
    predictions,
    chat,
    llm,
    push,
    simulator,
    hub,
    limiter,
    keepAlive,
    presence,
    server,
    async close() {
      await simulator.stop();
      await hub.close();
      await new Promise<void>((r) => server.close(() => r()));
      await bus.close();
      redis?.disconnect();
      if (limiter instanceof MemoryRateLimiter) limiter.close();
      await db.close();
    },
  };
}
