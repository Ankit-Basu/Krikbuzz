import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { collect, startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
  await t.tick(10);
});
afterAll(async () => {
  await t.close();
});

const balls = (msgs: Record<string, unknown>[]) => msgs.filter((m) => m.type === 'ball') as { seq: number; replay?: boolean }[];

describe('WebSocket hub (M3)', () => {
  it('fans out every new ball to every connected client, seq increasing', async () => {
    const clients = await Promise.all(
      Array.from({ length: 5 }, () => collect(`${t.wsUrl}?matchId=demo`, (m) => m.some((x) => x.type === 'hello'))),
    );
    const received = clients.map(() => [] as number[]);
    clients.forEach((c, i) =>
      c.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.type === 'ball') received[i]!.push(m.seq);
      }),
    );
    await t.tick(6);
    await new Promise((r) => setTimeout(r, 150));
    for (const r of received) {
      expect(r.length).toBe(6);
      r.forEach((s, k) => k && expect(s).toBe(r[k - 1]! + 1));
    }
    expect(new Set(received.map((r) => r.join(','))).size).toBe(1);
    clients.forEach((c) => c.ws.close());
  });

  it('a reconnecting client sends ?since=<seq> and gets every missed ball in order, before live ones', async () => {
    const latest = (await t.http.get('/api/matches/demo')).body.latestSeq as number;
    const since = latest - 7;
    const { msgs, ws } = await collect(`${t.wsUrl}?matchId=demo&since=${since}`, (m) => m.some((x) => x.type === 'replay_done'));
    const replayed = balls(msgs);
    expect(replayed.map((b) => b.seq)).toEqual(Array.from({ length: 7 }, (_, i) => since + 1 + i));
    expect(replayed.every((b) => b.replay === true)).toBe(true);

    const live: number[] = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'ball') live.push(m.seq);
    });
    await t.tick(3);
    await new Promise((r) => setTimeout(r, 100));
    expect(live).toEqual([latest + 1, latest + 2, latest + 3]);
    ws.close();
  });

  it('replays from the database when the gap is older than the in-memory ring', async () => {
    t.sys.hub.ring('demo').since = () => null; // force the DB path
    const { msgs, ws } = await collect(`${t.wsUrl}?matchId=demo&since=0`, (m) => m.some((x) => x.type === 'replay_done'));
    const seqs = balls(msgs).map((b) => b.seq);
    expect(seqs[0]).toBe(1);
    seqs.forEach((s, k) => k && expect(s).toBe(seqs[k - 1]! + 1));
    ws.close();
  });

  it('balls bowled while a client replays are queued, de-duplicated and delivered after the replay', async () => {
    const latest = (await t.http.get('/api/matches/demo')).body.latestSeq as number;
    const ws = new WebSocket(`${t.wsUrl}?matchId=demo&since=0`);
    const seqs: number[] = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'ball') seqs.push(m.seq);
    });
    await new Promise((r) => ws.on('open', r));
    await t.tick(4); // races the replay on purpose
    await new Promise((r) => setTimeout(r, 300));
    expect(seqs.length).toBe(latest + 4);
    seqs.forEach((s, k) => expect(s).toBe(k + 1));
    ws.close();
  });

  it('replays everything that is left from memory, not the database, once old games are pruned', async () => {
    delete (t.sys.hub.ring('demo') as { since?: unknown }).since; // undo the override above
    await t.sys.db.query('DELETE FROM balls WHERE seq <= 3');
    const ring = t.sys.hub.ring('demo');
    while (ring.firstSeq <= 3) (ring as unknown as { items: unknown[] }).items.shift();
    const fromDb = vi.spyOn(t.sys.store, 'ballsSince');
    const { msgs, ws } = await collect(`${t.wsUrl}?matchId=demo&since=0`, (m) => m.some((x) => x.type === 'replay_done'));
    const seqs = balls(msgs).map((b) => b.seq);
    expect(seqs).toEqual(Array.from({ length: ring.lastSeq - 3 }, (_, i) => i + 4));
    expect(fromDb).not.toHaveBeenCalled();
    fromDb.mockRestore();
    ws.close();
  });

  it('tells someone who joins during a pause that the match is paused', async () => {
    const statusOnJoin = async () => {
      const latest = await t.sys.store.latestSeq('demo');
      const { msgs, ws } = await collect(`${t.wsUrl}?matchId=demo&since=${latest}`, (m) => m.some((x) => x.type === 'replay_done'));
      ws.close();
      return msgs.find((m) => m.type === 'sim_status');
    };
    const runner = t.sys.simulator.runners.get('demo')!;
    await runner.control({ action: 'pause', durationSec: 60 });
    expect(await statusOnJoin()).toMatchObject({ paused: true, pausedUntil: expect.any(Number) });
    await runner.control({ action: 'resume' });
    expect(await statusOnJoin()).toBeUndefined();
  });

  it('rejects unknown matches and bad since values', async () => {
    const status = (url: string) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(url);
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('open', () => resolve(101));
        ws.on('error', () => {});
      });
    expect(await status(`${t.wsUrl}?matchId=nope`)).toBe(404);
    expect(await status(`${t.wsUrl}?matchId=demo&since=abc`)).toBe(400);
  });
});
