import { bootstrap } from './bootstrap.js';
import { log } from './log.js';

const sys = await bootstrap();
const { config } = sys;

sys.server.listen(config.port, () => {
  log.info(`[krikbuzz] ${config.instanceId} listening on :${config.port}`);
  log.info(`[krikbuzz] db=${sys.db.kind} bus=${sys.bus.kind} llm=${sys.llm.provider} simulator=${config.simulatorEnabled ? 'on' : 'off'}`);
});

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
