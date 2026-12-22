import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z, ZodError } from 'zod';
import { buildGameCard, BUCKETS } from '../../../shared/cricket.js';
import { answerQuestion } from '../ai/ask.js';
import { buildFacts } from '../ai/facts.js';
import type { Llm } from '../ai/llm.js';
import type { Bus } from '../bus/index.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import type { Hub } from '../hub/hub.js';
import type { RateLimiter } from '../infra/coordination.js';
import type { KeepAlive } from '../infra/keepalive.js';
import { log } from '../log.js';
import type { AuthService, User } from '../services/auth.js';
import type { ChatService } from '../services/chat.js';
import type { PredictionService } from '../services/predictions.js';
import type { PushService } from '../services/push.js';
import type { Store } from '../services/store.js';
import type { Simulator } from '../sim/runner.js';
import { forbidden, HttpError, notFound, unauthorized } from './errors.js';

export interface Services {
  config: Config;
  db: Db;
  store: Store;
  bus: Bus;
  auth: AuthService;
  predictions: PredictionService;
  chat: ChatService;
  llm: Llm;
  push: PushService | null;
  simulator: Simulator;
  hub: Hub | null;
  limiter: RateLimiter;
  keepAlive: KeepAlive;
}

// ------------------------------------------------------------------ validation schemas
const email = z.string().trim().toLowerCase().pipe(z.email({ message: 'A valid email is required' })).pipe(z.string().max(254));
const SignupBody = z.object({
  email,
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1).max(40).optional(),
});
const LoginBody = z.object({ email, password: z.string().min(1).max(128) });
const PredictionBody = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(0).max(19),
  bucket: z.string().trim().pipe(z.enum(BUCKETS as unknown as [string, ...string[]], { message: 'bucket must be one of 0-5, 6-10, 11+' })),
});
const ChatBody = z.object({ text: z.string().trim().min(1, 'Message cannot be empty').max(280, 'Max 280 characters') });
const AskBody = z.object({ question: z.string().trim().min(2, 'Ask a question').max(300) });
const SimBody = z.object({
  action: z.enum(['ball', 'pause', 'resume', 'speed', 'new_game']).default('ball'),
  intervalMs: z.coerce.number().int().min(300).max(3000).optional(),
  durationSec: z.coerce.number().int().min(5).max(300).optional(),
  count: z.coerce.number().int().min(1).max(60).optional(),
});
const PushBody = z.object({
  matchId: z.string().min(1).max(64).default('demo'),
  subscription: z.object({ endpoint: z.url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }),
});
const MatchBody = z.object({ id: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(), title: z.string().min(2).max(80).optional() });

const userOf = (res: Response): User | null => (res.locals.user as User | undefined) ?? null;

export function createApp(s: Services) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'font-src': ["'self'", 'data:'],
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'worker-src': ["'self'", 'blob:'],
          'media-src': ["'self'", 'data:', 'blob:'],
          'upgrade-insecure-requests': s.config.production ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(compression());
  if (s.config.corsOrigins.length) app.use(cors({ origin: s.config.corsOrigins }));
  app.use(express.json({ limit: '16kb' }));

  // auth: parse the bearer token on every request; routes decide whether it is required
  app.use(async (req, res, next) => {
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) {
      const user = await s.auth.verify(h.slice(7).trim());
      if (user) res.locals.user = user;
      else res.locals.badToken = true;
    }
    next();
  });
  const requireAuth = (_req: Request, res: Response, next: NextFunction) => (userOf(res) ? next() : next(unauthorized(res.locals.badToken ? 'Invalid or expired token' : undefined)));
  const requireAdmin = (_req: Request, res: Response, next: NextFunction) => {
    const u = userOf(res);
    if (!u) return next(unauthorized());
    if (u.role !== 'admin') return next(forbidden());
    next();
  };
  const limit = (name: string, max: number, windowMs: number) => async (req: Request, res: Response, next: NextFunction) => {
    const key = `${name}:${userOf(res)?.id ?? req.ip}`;
    const r = await s.limiter.hit(key, max, windowMs);
    if (r.ok) return next();
    res.setHeader('Retry-After', Math.ceil(r.retryAfterMs / 1000));
    next(new HttpError(429, 'RATE_LIMITED', 'Too many requests, slow down.', { retryAfterMs: r.retryAfterMs }));
  };
  const loadMatch = async (req: Request, res: Response, next: NextFunction) => {
    const m = await s.store.getMatch(String(req.params.id));
    if (!m) return next(notFound(`Match ${req.params.id} not found`));
    res.locals.match = m;
    next();
  };

  const api = express.Router();

  // ------------------------------------------------------------------ health / status
  api.get('/health', (req, res) => {
    if (req.get('x-keep-alive')) s.keepAlive.lastPingAt = new Date().toISOString();
    res.json({ status: 'ok' });
  });
  api.get('/status', (_req, res) => {
    res.json({
      status: 'ok',
      instance: s.config.instanceId,
      db: s.db.kind,
      bus: s.bus.kind,
      llm: { provider: s.llm.provider, available: s.llm.available, ...s.llm.stats() },
      ws: s.hub?.stats ?? null,
      simulator: [...s.simulator.runners.values()].map((r) => ({ ...r.status(), leader: s.simulator.isLeader(r.matchId) })),
      keepAlive: s.keepAlive,
      uptimeSec: Math.round(process.uptime()),
      serverTime: Date.now(), // lets the load test correct for client clock skew
    });
  });

  // ------------------------------------------------------------------ auth
  api.post('/auth/signup', limit('signup', 10, 60_000), async (req, res) => {
    const body = SignupBody.parse(req.body ?? {});
    const name = body.name ?? body.email.split('@')[0]!.slice(0, 40);
    res.status(201).json(await s.auth.signup(body.email, body.password, name));
  });
  api.post('/auth/login', limit('login', 20, 60_000), async (req, res) => {
    const body = LoginBody.parse(req.body ?? {});
    res.json(await s.auth.login(body.email, body.password));
  });
  api.get('/auth/me', requireAuth, (_req, res) => {
    res.json({ user: userOf(res) });
  });

  // ------------------------------------------------------------------ matches & balls
  let matchesCache: { at: number; body: unknown } | null = null;
  api.get('/matches', async (_req, res) => {
    if (matchesCache && Date.now() - matchesCache.at < 1000) return res.json(matchesCache.body);
    const matches = await s.store.listMatches();
    const out = await Promise.all(
      matches.map(async (m) => {
        const [game, last] = await Promise.all([s.store.latestGame(m.id), s.store.latestBall(m.id)]);
        const meta = game ? s.store.gameMeta(game) : null;
        return {
          id: m.id,
          title: m.title,
          status: m.status,
          game: game?.game ?? null,
          venue: game?.venue ?? null,
          result: game?.result ?? null,
          teams: meta ? [meta.team1, meta.team2].map((t) => ({ code: t.code, name: t.name, color: t.color })) : [],
          latestSeq: last?.seq ?? 0,
          live: last && last.game === game?.game ? { innings: last.innings, battingTeam: last.battingTeam, score: last.score, label: last.label } : null,
        };
      }),
    );
    matchesCache = { at: Date.now(), body: { matches: out } };
    res.json({ matches: out });
  });

  api.post('/matches', requireAdmin, async (req, res) => {
    const body = MatchBody.parse(req.body ?? {});
    const id = body.id ?? `match-${Date.now().toString(36)}`;
    if (await s.store.getMatch(id)) throw new HttpError(409, 'MATCH_EXISTS', 'A match with this id already exists');
    const m = await s.store.ensureMatch(id, body.title ?? 'Krikbuzz Exhibition');
    await s.simulator.add(id);
    res.status(201).json({ match: m });
  });

  api.get('/matches/:id', loadMatch, async (req, res) => {
    const m = res.locals.match;
    const game = await s.store.latestGame(m.id);
    const balls = game ? await s.store.gameBallsCached(m.id, game.game) : [];
    const meta = game ? s.store.gameMeta(game) : null;
    res.json({
      match: { id: m.id, title: m.title, status: m.status },
      game: meta
        ? { game: meta.game, venue: meta.venue, status: meta.status, result: meta.result, team1: meta.team1, team2: meta.team2 }
        : null,
      balls,
      latestSeq: await s.store.latestSeq(m.id),
      window: await s.predictions.window(m.id),
      summaries: game ? await s.store.summaries(m.id, game.game) : [],
      viewers: s.hub?.viewers(m.id) ?? 0,
    });
  });

  api.get('/matches/:id/balls', loadMatch, async (req, res) => {
    const since = req.query.since == null || req.query.since === '' ? 0 : Number(req.query.since);
    const lim = req.query.limit == null ? 5000 : Number(req.query.limit);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'BAD_REQUEST', 'since must be a non-negative integer');
    if (!Number.isInteger(lim) || lim < 1) throw new HttpError(400, 'BAD_REQUEST', 'limit must be a positive integer');
    const capped = Math.min(lim, 10_000);
    const balls = await s.store.ballsSince(res.locals.match.id, since, capped + 1);
    const hasMore = balls.length > capped;
    if (hasMore) balls.length = capped;
    res.json({ balls, lastSeq: balls[balls.length - 1]?.seq ?? since, hasMore });
  });

  api.get('/matches/:id/scorecard', loadMatch, async (req, res) => {
    const gameNo = req.query.game ? Number(req.query.game) : (await s.store.latestGame(res.locals.match.id))?.game;
    const game = gameNo ? await s.store.getGame(res.locals.match.id, gameNo) : null;
    if (!game) throw notFound('No game yet');
    const card = buildGameCard(s.store.gameMeta(game), await s.store.gameBallsCached(res.locals.match.id, game.game));
    res.json({ scorecard: card });
  });

  api.get('/matches/:id/summaries', loadMatch, async (req, res) => {
    res.json({ summaries: await s.store.summaries(res.locals.match.id, req.query.game ? Number(req.query.game) : undefined) });
  });

  // ------------------------------------------------------------------ predictions & leaderboard
  api.get('/matches/:id/predictions/window', loadMatch, async (_req, res) => {
    res.json({ window: await s.predictions.window(res.locals.match.id) });
  });
  api.post('/matches/:id/predictions', requireAuth, loadMatch, async (req, res) => {
    const body = PredictionBody.parse(req.body ?? {});
    const prediction = await s.predictions.submit(userOf(res)!.id, res.locals.match.id, {
      innings: body.innings,
      over: body.over,
      bucket: body.bucket as (typeof BUCKETS)[number],
    });
    res.status(201).json({ prediction });
  });
  api.get('/matches/:id/predictions/me', requireAuth, loadMatch, async (_req, res) => {
    const u = userOf(res)!;
    const [predictions, me] = await Promise.all([s.predictions.mine(u.id, res.locals.match.id), s.predictions.myRank(res.locals.match.id, u.id)]);
    res.json({ predictions, me });
  });
  api.get('/matches/:id/leaderboard', loadMatch, async (req, res) => {
    const n = Math.min(100, Math.max(1, Number(req.query.limit ?? 20) || 20));
    const u = userOf(res);
    res.json({ leaderboard: await s.predictions.leaderboard(res.locals.match.id, n), me: u ? await s.predictions.myRank(res.locals.match.id, u.id) : null });
  });

  // ------------------------------------------------------------------ chat
  api.get('/matches/:id/chat', loadMatch, async (req, res) => {
    res.json({ messages: await s.chat.recent(res.locals.match.id, Math.min(100, Number(req.query.limit ?? 50) || 50)) });
  });
  api.post('/matches/:id/chat', requireAuth, loadMatch, async (req, res) => {
    const body = ChatBody.parse(req.body ?? {});
    const u = userOf(res)!;
    res.status(201).json({ message: await s.chat.post({ id: u.id, name: u.name }, res.locals.match.id, body.text) });
  });

  // ------------------------------------------------------------------ ask the match
  api.post('/matches/:id/ask', limit('ask', 15, 60_000), loadMatch, async (req, res) => {
    const body = AskBody.parse(req.body ?? {});
    const m = res.locals.match;
    const game = await s.store.latestGame(m.id);
    if (!game) return res.json({ answer: 'The match has not started yet, so there is no data to answer from.', grounded: true, source: 'refusal', intent: 'no_data', facts: [] });
    const { facts } = buildFacts(m.title, s.store.gameMeta(game), await s.store.gameBallsCached(m.id, game.game));
    res.json(await answerQuestion(body.question, facts, s.llm));
  });

  // ------------------------------------------------------------------ admin: simulator control
  api.post('/matches/:id/simulate', requireAdmin, loadMatch, async (req, res) => {
    const body = SimBody.parse(req.body ?? {});
    const matchId = res.locals.match.id as string;
    const runner = s.simulator.runner(matchId) ?? (await s.simulator.add(matchId));
    if (s.simulator.isLeader(matchId)) {
      const out = await runner.control(body);
      return res.json({ action: body.action, ...out });
    }
    // another instance owns the simulator: hand the command over the bus
    await s.bus.publishControl({ matchId, ...body, from: s.config.instanceId });
    res.status(202).json({ ok: true, action: body.action, forwarded: true });
  });

  // ------------------------------------------------------------------ web push (bonus)
  api.get('/push/vapid', (_req, res) => {
    if (!s.push?.publicKey) throw new HttpError(503, 'PUSH_DISABLED', 'Push notifications are not configured');
    res.json({ publicKey: s.push.publicKey });
  });
  api.post('/push/subscribe', async (req, res) => {
    if (!s.push) throw new HttpError(503, 'PUSH_DISABLED', 'Push notifications are not configured');
    const body = PushBody.parse(req.body ?? {});
    await s.push.subscribe(body.subscription, body.matchId, userOf(res)?.id ?? null);
    res.status(201).json({ ok: true });
  });
  api.post('/push/unsubscribe', async (req, res) => {
    const endpoint = z.object({ endpoint: z.url() }).parse(req.body ?? {}).endpoint;
    await s.push?.unsubscribe(endpoint);
    res.json({ ok: true });
  });

  api.use((_req, _res, next) => next(notFound('No such API route')));
  app.use('/api', api);

  // ------------------------------------------------------------------ static web client (single deployable)
  const dist = [s.config.webDist, path.resolve(process.cwd(), 'web/dist'), path.resolve(process.cwd(), '../web/dist')].find(
    (p) => p && fs.existsSync(path.join(p, 'index.html')),
  );
  if (dist) {
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, file) => {
          if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path === '/ws') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
    log.info(`[http] serving web client from ${dist}`);
  }

  // ------------------------------------------------------------------ errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      return res.status(400).json({
        error: issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request',
        code: 'VALIDATION_ERROR',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    if ((err as { type?: string }).type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body', code: 'BAD_JSON' });
    if ((err as { type?: string }).type === 'entity.too.large') return res.status(413).json({ error: 'Body too large', code: 'TOO_LARGE' });
    log.error('[http] unhandled', err);
    res.status(500).json({ error: 'Internal server error', code: 'INTERNAL' });
  });

  return app;
}
