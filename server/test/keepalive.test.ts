import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Queryable } from '../src/db/index.js';
import { scheduleKeepAlive } from '../src/infra/keepalive.js';
import { startTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('keep-alive', () => {
  it('records pings from the database without changing the health answer', async () => {
    const status = async () => (await t.http.get('/api/status')).body.keepAlive;
    expect((await t.http.get('/api/health')).body).toEqual({ status: 'ok' });
    expect(await status()).toEqual({ scheduled: false, lastPingAt: null });
    expect((await t.http.get('/api/health').set('x-keep-alive', 'database')).body).toEqual({ status: 'ok' });
    expect(Date.now() - Date.parse((await status()).lastPingAt)).toBeLessThan(5000);
  });

  it('a database without the scheduler does not stop the server', async () => {
    expect(await scheduleKeepAlive(t.sys.db, 'https://example.test')).toBe(false);
  });

  it('schedules a call to the health check every 5 minutes, once, however often the server boots', async () => {
    // stand-ins with the same signatures as pg_cron and pg_net, which PGlite doesn't have
    for (const sql of [
      'create schema cron',
      'create table cron.job (jobname text primary key, schedule text, command text)',
      `create function cron.schedule(n text, s text, c text) returns bigint language sql as
         $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = s, command = c returning 1::bigint $$`,
      'create schema net',
      'create table net.sent (url text, headers jsonb, ms int)',
      `create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
         returns bigint language sql as $$ insert into net.sent values (url, headers, timeout_milliseconds) returning 1::bigint $$`,
    ])
      await t.sys.db.query(sql);
    const db: Queryable = { query: async (sql, params) => (sql.startsWith('create extension') ? { rows: [], rowCount: 0 } : t.sys.db.query(sql, params)) };

    expect(await scheduleKeepAlive(db, 'https://old.example.test')).toBe(true);
    expect(await scheduleKeepAlive(db, "https://it's.example.test/")).toBe(true);
    const jobs = (await t.sys.db.query<{ schedule: string; command: string }>('select * from cron.job')).rows;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.schedule).toBe('*/5 * * * *');
    await t.sys.db.query(jobs[0]!.command); // what pg_cron will run
    expect((await t.sys.db.query('select * from net.sent')).rows).toEqual([{ url: "https://it's.example.test/api/health", headers: { 'x-keep-alive': 'database' }, ms: 60000 }]);
  });
});
