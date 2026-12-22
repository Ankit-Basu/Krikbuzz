import type { Queryable } from '../db/index.js';
import { log } from '../log.js';

/** What `/api/status` shows, so anyone can check that the pings really arrive. */
export interface KeepAlive {
  scheduled: boolean;
  lastPingAt: string | null;
}

/**
 * Free Render services sleep after 15 minutes without inbound traffic, and a service calling its own address doesn't
 * keep it up: on 22 Dec 2026 it pinged itself every 10 minutes and still slept for five hours. The database never
 * sleeps, so it makes the call instead: Supabase's pg_cron decides when and pg_net sends the request. That also wakes
 * the site again after a restart or an outage. Scheduling under the same name replaces the job, so every boot can do it.
 */
export async function scheduleKeepAlive(db: Queryable, siteUrl: string): Promise<boolean> {
  const url = `${siteUrl.replace(/\/$/, '')}/api/health`;
  try {
    await db.query('create extension if not exists pg_cron');
    await db.query('create extension if not exists pg_net');
    await db.query(
      `select cron.schedule('krikbuzz-keep-alive', '*/5 * * * *',
         format('select net.http_get(%L, headers := %L, timeout_milliseconds := 60000)', $1::text, '{"x-keep-alive":"database"}'))`,
      [url],
    );
    log.info(`[krikbuzz] keep-alive: the database calls ${url} every 5 min`);
    return true;
  } catch (e) {
    log.warn(`[krikbuzz] keep-alive: this database can't schedule requests (${(e as Error).message}). Point an uptime monitor at ${url}`);
    return false;
  }
}
