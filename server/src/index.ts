import { bootstrap } from './bootstrap.js';
import { log } from './log.js';

const sys = await bootstrap();
const { config } = sys;

sys.server.listen(config.port, () => {
  log.info(`[krikbuzz] ${config.instanceId} listening on :${config.port}`);
  log.info(`[krikbuzz] db=${sys.db.kind} bus=${sys.bus.kind} llm=${sys.llm.provider} simulator=${config.simulatorEnabled ? 'on' : 'off'}`);
});

// Free hosts (Render) sleep after ~15 min without inbound traffic, which would pause the
// "always live" demo match. Ping our own public URL so the simulator keeps bowling.
const publicUrl = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL;
if (publicUrl && process.env.KEEPALIVE !== 'false') {
  const ping = () => fetch(`${publicUrl.replace(/\/$/, '')}/api/health`).catch(() => {});
  setInterval(ping, 10 * 60_000).unref();
  log.info(`[krikbuzz] keep-alive pinging ${publicUrl} every 10 min`);
}

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log.info(`[krikbuzz] ${signal}: shutting down`);
  const force = setTimeout(() => process.exit(1), 10_000).unref();
  try {
    await sys.close();
  } finally {
    clearTimeout(force);
    process.exit(0);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('[krikbuzz] unhandled rejection', e));
