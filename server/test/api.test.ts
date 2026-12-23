import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bucketFor, pointsFor, type Ball, type Bucket } from '../../shared/cricket.js';
import { eventually, startTestApp, type TestApp } from './helpers.js';
import { originPattern } from '../src/config.js';

/** Contract tests: exactly the endpoints and shapes the evaluation uses. */
let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('allowed web origins', () => {
  it('a * stands for part of one host name, never for another domain', () => {
    const p = originPattern('https://krikbuzz-live*-team.vercel.app') as RegExp;
    for (const ok of ['https://krikbuzz-live-team.vercel.app', 'https://krikbuzz-live-git-main-team.vercel.app']) expect(p.test(ok)).toBe(true);
    for (const no of ['https://krikbuzz-live-other.vercel.app', 'https://krikbuzz-live.evil.com/-team.vercel.app', 'https://krikbuzz-live-team.vercel.app.evil.com', 'http://krikbuzz-live-team.vercel.app'])
      expect(p.test(no)).toBe(false);
    expect(originPattern('https://a.example')).toBe('https://a.example');
  });
});

describe('health + auth (M1)', () => {
  it('GET /api/health → {status:"ok"}', async () => {
    const res = await t.http.get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('signup returns token + user (role fan), login works, duplicates and bad passwords are rejected', async () => {
    const email = `alice${Date.now()}@test.dev`;
    const s = await t.http.post('/api/auth/signup').send({ email, password: 'secret123', name: 'Alice' });
    expect(s.status).toBe(201);
    expect(typeof s.body.token).toBe('string');
    expect(s.body.user).toMatchObject({ email, name: 'Alice', role: 'fan' });
    expect(s.body.user.password_hash).toBeUndefined();

    const dup = await t.http.post('/api/auth/signup').send({ email, password: 'secret123', name: 'Alice' });
    expect(dup.status).toBe(409);

    const l = await t.http.post('/api/auth/login').send({ email, password: 'secret123' });
    expect(l.status).toBe(200);
    expect(l.body.token).toBeTruthy();
    expect(l.body.user.email).toBe(email);

    expect((await t.http.post('/api/auth/login').send({ email, password: 'nope-nope' })).status).toBe(401);
    expect((await t.http.post('/api/auth/login').send({ email: 'ghost@test.dev', password: 'whatever' })).status).toBe(401);
    expect((await t.http.post('/api/auth/signup').send({ email: 'not-an-email', password: 'secret123', name: 'x' })).status).toBe(400);
    expect((await t.http.get('/api/auth/me').set('Authorization', `Bearer ${l.body.token}`)).body.user.email).toBe(email);
    expect((await t.http.get('/api/auth/me').set('Authorization', 'Bearer forged.token.value')).status).toBe(401);
  });

  it('POST /simulate is admin only (401 / 403 / 200), enforced on the server', async () => {
    const fan = await t.signup();
    expect((await t.http.post('/api/matches/demo/simulate').send({})).status).toBe(401);
    expect((await t.http.post('/api/matches/demo/simulate').set('Authorization', `Bearer ${fan.token}`).send({})).status).toBe(403);
    const admin = await t.adminToken();
    const res = await t.http.post('/api/matches/demo/simulate').set('Authorization', `Bearer ${admin}`).send({ action: 'ball' });
    expect(res.status).toBe(200);
    expect(res.body.ball.type).toBe('ball');
  });
});

describe('matches + sequenced balls (M2)', () => {
  it('ensureMatch keeps an existing title, renameMatch replaces it', async () => {
    const { store } = t.sys;
    await store.ensureMatch('retitled', 'Old title');
    expect((await store.ensureMatch('retitled', 'New title')).title).toBe('Old title');
    await store.renameMatch('retitled', 'New title');
    expect((await store.getMatch('retitled'))!.title).toBe('New title');
  });

  it('lists matches including the always-live demo', async () => {
    const res = await t.http.get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches.some((m: { id: string }) => m.id === 'demo')).toBe(true);
  });

  it('GET /balls?since=<seq> returns every ball after seq, in order, with a correct scoreboard', async () => {
    await t.tick(12);
    const all = (await t.http.get('/api/matches/demo/balls?since=0')).body.balls as Ball[];
    expect(all.length).toBeGreaterThanOrEqual(12);
    all.forEach((b, i) => {
      expect(b.type).toBe('ball');
      expect(b.seq).toBe(i + 1);
    });
    const since = all[4]!.seq;
    const after = (await t.http.get(`/api/matches/demo/balls?since=${since}`)).body.balls as Ball[];
    expect(after.map((b) => b.seq)).toEqual(all.filter((b) => b.seq > since).map((b) => b.seq));

    // scoreboard correct to the ball: runs = sum, overs = legal balls only, run rate = runs / overs
    const inn1 = all.filter((b) => b.game === all.at(-1)!.game && b.innings === all.at(-1)!.innings);
    const last = inn1.at(-1)!;
    expect(last.score.runs).toBe(inn1.reduce((s, b) => s + b.totalRuns, 0));
    const legal = inn1.filter((b) => b.isLegal).length;
    expect(last.score.legalBalls).toBe(legal);
    expect(last.score.overs).toBe(`${Math.floor(legal / 6)}.${legal % 6}`);
    expect(last.score.runRate).toBeCloseTo((last.score.runs * 6) / legal, 2);

    expect((await t.http.get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await t.http.get('/api/matches/nope/balls')).status).toBe(404);
  });

  it('every ball gets one line of commentary, written without blocking the feed', async () => {
    await t.tick(1);
    const latest = (await t.http.get('/api/matches/demo')).body.balls.at(-1) as Ball;
    const withCommentary = await eventually(async () => {
      const b = ((await t.http.get(`/api/matches/demo/balls?since=${latest.seq - 1}`)).body.balls as Ball[])[0]!;
      return b.commentary ? b : null;
    });
    expect(withCommentary.commentary).toMatch(/\S/);
    expect(withCommentary.commentary).not.toMatch(/\n/);
  });
});

describe('predictions + leaderboard (M4)', () => {
  it('locks started overs, allows one prediction per fan per over, scores 10 / 3 after the over', async () => {
    const a = await t.signup('Asha');
    const b = await t.signup('Bilal');
    const c = await t.signup('Chen');
    const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

    // the next over to predict
    const w = (await t.http.get('/api/matches/demo/predictions/window')).body.window;
    const next = w.next as { innings: number; over: number };
    expect(next).toBeTruthy();

    // locked: the current over has already started
    const locked = await t.http
      .post('/api/matches/demo/predictions')
      .set(auth(a.token))
      .send({ innings: w.startedInnings, over: w.startedOver, bucket: '0-5' });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('PREDICTION_LOCKED');

    expect((await t.http.post('/api/matches/demo/predictions').send({ ...next, bucket: '0-5' })).status).toBe(401);
    expect((await t.http.post('/api/matches/demo/predictions').set(auth(a.token)).send({ ...next, bucket: '7-9' })).status).toBe(400);

    const buckets: Bucket[] = ['0-5', '6-10', '11+'];
    for (const [i, u] of [a, b, c].entries()) {
      const r = await t.http.post('/api/matches/demo/predictions').set(auth(u.token)).send({ ...next, bucket: buckets[i] });
      expect(r.status).toBe(201);
      expect(r.body.prediction).toMatchObject({ innings: next.innings, over: next.over, bucket: buckets[i], status: 'pending' });
    }
    const dup = await t.http.post('/api/matches/demo/predictions').set(auth(a.token)).send({ ...next, bucket: '6-10' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('ALREADY_PREDICTED');

    // bowl until that over is finished
    let overBalls: Ball[] = [];
    await eventually(
      async () => {
        await t.tick(1);
        const all = (await t.http.get('/api/matches/demo/balls?since=0')).body.balls as Ball[];
        overBalls = all.filter((x) => x.game === w.game && x.innings === next.innings && x.over === next.over);
        const done = overBalls.some((x) => x.events.includes('OVER_END') || x.events.includes('INNINGS_END'));
        if (done) {
          // once the over started, predicting it is locked
          const late = await t.http.post('/api/matches/demo/predictions').set(auth((await t.signup()).token)).send({ ...next, bucket: '0-5' });
          expect(late.status).toBe(409);
        }
        return done;
      },
      20_000,
      0,
    );
    const runs = overBalls.reduce((s, x) => s + x.totalRuns, 0);
    const actual = bucketFor(runs);

    const board = await eventually(async () => {
      const lb = (await t.http.get('/api/matches/demo/leaderboard')).body.leaderboard as { userId: string; points: number }[];
      return lb.length >= 2 ? lb : null;
    });
    for (const [i, u] of [a, b, c].entries()) {
      const expected = pointsFor(buckets[i]!, actual);
      const row = board.find((r) => r.userId === u.user.id);
      if (expected > 0) expect(row?.points, `${buckets[i]} vs ${actual}`).toBe(expected);
      else expect(row?.points ?? 0).toBe(0);
    }
    // sorted by points
    for (let i = 1; i < board.length; i++) expect(board[i - 1]!.points).toBeGreaterThanOrEqual(board[i]!.points);

    const mine = (await t.http.get('/api/matches/demo/predictions/me').set(auth(a.token))).body.predictions;
    expect(mine[0].status).not.toBe('pending');
  });
});

describe('fan chat (M5)', () => {
  it('posts, blocks abuse with 422, rate limits the 6th message in 10 s with 429', async () => {
    const u = await t.signup('Chatty');
    const auth = { Authorization: `Bearer ${u.token}` };
    expect((await t.http.post('/api/matches/demo/chat').send({ text: 'hi' })).status).toBe(401);

    const ok = await t.http.post('/api/matches/demo/chat').set(auth).send({ text: 'What a game!' });
    expect(ok.status).toBe(201);
    expect(ok.body.message).toMatchObject({ text: 'What a game!', name: 'Chatty' });

    const abuse = await t.http.post('/api/matches/demo/chat').set(auth).send({ text: 'you are an idiot' });
    expect(abuse.status).toBe(422);
    expect(abuse.body.code).toBe('MODERATION_BLOCKED');

    for (let i = 0; i < 3; i++) expect((await t.http.post('/api/matches/demo/chat').set(auth).send({ text: `msg ${i}` })).status).toBe(201);
    const limited = await t.http.post('/api/matches/demo/chat').set(auth).send({ text: 'one too many' });
    expect(limited.status).toBe(429);

    const recent = (await t.http.get('/api/matches/demo/chat')).body.messages as { text: string }[];
    expect(recent.map((m) => m.text)).toContain('What a game!');
    expect(recent.map((m) => m.text)).not.toContain('you are an idiot');
  });
});

describe('ask the match (M6b)', () => {
  it('answers from stored data and refuses what the data cannot answer', async () => {
    const r = await t.http.post('/api/matches/demo/ask').send({ question: 'Who is the top scorer?' });
    expect(r.status).toBe(200);
    expect(typeof r.body.answer).toBe('string');
    expect(r.body.source).toBe('rules');
    const card = (await t.http.get('/api/matches/demo/scorecard')).body.scorecard;
    const top = card.innings.flatMap((i: { batting: { name: string; runs: number }[] }) => i.batting).sort((x: { runs: number }, y: { runs: number }) => y.runs - x.runs)[0];
    expect(r.body.answer).toContain(top.name);

    const refusal = await t.http.post('/api/matches/demo/ask').send({ question: 'Who will win the World Cup?' });
    expect(refusal.body.source).toBe('refusal');
    expect((await t.http.post('/api/matches/demo/ask').send({})).status).toBe(400);
  });
});

describe('AI budget', () => {
  it('writes an AI innings summary only once someone is there to read it', async () => {
    let smartCalls = 0;
    const app = await startTestApp({
      llm: {
        available: true,
        provider: 'fake',
        canSpend: () => true,
        stats: () => ({ calls: 0, failures: 0, rateLimited: 0, circuitOpenUntil: 0 }),
        chat: async (o) => {
          if (o.model === 'smart') smartCalls++;
          return '{"summary":"A steady innings with wickets shared around."}';
        },
      },
    });
    const summary = async () => (await app.http.get('/api/matches/demo')).body.summaries.find((s: { innings: number }) => s.innings === 1);
    try {
      while (!(await summary())) await app.tick(6); // nobody is watching
      expect((await summary()).source).toBe('template');
      expect(smartCalls).toBe(0);
      const upgraded = await eventually(async () => {
        await app.sys.presence.report('demo', 1); // a fan opens the match
        await app.tick(6);
        const s = await summary();
        return s?.source === 'ai' && s;
      });
      expect(upgraded.summary).toBe('A steady innings with wickets shared around.');
      expect(smartCalls).toBe(1);
    } finally {
      await app.close();
    }
  });
});
