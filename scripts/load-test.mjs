#!/usr/bin/env node
/**
 * Realtime load test — mirrors the evaluation: N fans on the live link, every ball to every
 * client within 1 s, plus a reconnect-replay check.
 *
 *   node scripts/load-test.mjs --url https://your-app.onrender.com --clients 50 --seconds 30
 *
 * Latency = client receive time − ball.ts, with the client clock corrected to the server's
 * (offset estimated from /api/status serverTime, accurate to ± half the best round trip).
 */
import WebSocket from 'ws';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []),
);
const base = (args.url ?? 'http://localhost:8787').replace(/\/$/, '');
const matchId = args.match ?? 'demo';
const N = Number(args.clients ?? 50);
const seconds = Number(args.seconds ?? 20);
const wsBase = base.replace(/^http/, 'ws');

const clients = [];
let connected = 0;

function open(i, since) {
  return new Promise((resolve) => {
    const url = `${wsBase}/ws?matchId=${matchId}${since != null ? `&since=${since}` : ''}`;
    const ws = new WebSocket(url);
    const c = clients[i] ?? { i, seqs: [], latencies: [], errors: 0 };
    clients[i] = c;
    c.ws = ws;
    ws.on('open', () => {
      connected++;
      resolve(c);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type !== 'ball') return;
      c.seqs.push(msg.seq);
      if (!msg.replay) c.latencies.push(Math.round(Date.now() + offset - Date.parse(msg.ts)));
    });
    ws.on('error', () => c.errors++);
  });
}

const health = await fetch(`${base}/api/health`).then((r) => r.json());
console.log(`health: ${JSON.stringify(health)}  →  ${N} clients on ${wsBase}/ws?matchId=${matchId} for ${seconds}s`);

// Clock offset (server − local), NTP-style: keep the sample with the shortest round trip.
// Without it, a client clock a few hundred ms off makes latency meaningless (even negative).
let offset = 0;
let bestRtt = Infinity;
for (let k = 0; k < 7; k++) {
  const t0 = Date.now();
  const st = await fetch(`${base}/api/status`).then((r) => r.json()).catch(() => null);
  const t1 = Date.now();
  if (typeof st?.serverTime !== 'number') break;
  if (t1 - t0 < bestRtt) {
    bestRtt = t1 - t0;
    offset = st.serverTime - (t0 + t1) / 2;
  }
}
console.log(
  Number.isFinite(bestRtt)
    ? `clock offset vs server: ${Math.round(offset)} ms (±${Math.round(bestRtt / 2)} ms, round trip ${bestRtt} ms)`
    : 'clock offset: server has no serverTime, latency assumes synced clocks',
);

const t0 = Date.now();
await Promise.all(Array.from({ length: N }, (_, i) => open(i, null)));
console.log(`connected ${connected}/${N} in ${Date.now() - t0} ms`);

// reconnect test: client 0 disconnects for ~7 s, then reconnects with its last seq
setTimeout(async () => {
  const c = clients[0];
  const last = c.seqs[c.seqs.length - 1] ?? 0;
  c.ws.terminate();
  c.reconnectFrom = last;
  console.log(`client 0 disconnected at seq ${last}`);
  setTimeout(async () => {
    await open(0, last);
    console.log(`client 0 reconnected with since=${last}`);
  }, 7000);
}, Math.min(5000, (seconds * 1000) / 4));

await new Promise((r) => setTimeout(r, seconds * 1000));
for (const c of clients) c.ws.close();

// ---- report
const all = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
const pct = (p) => all[Math.min(all.length - 1, Math.floor((p / 100) * all.length))];
const ranges = clients.map((c) => [Math.min(...c.seqs), Math.max(...c.seqs)]);
const commonFrom = Math.max(...ranges.map((r) => r[0]));
const commonTo = Math.min(...ranges.map((r) => r[1]));
let gaps = 0;
let dupes = 0;
let outOfOrder = 0;
for (const c of clients) {
  const seen = new Set();
  for (let k = 0; k < c.seqs.length; k++) {
    if (seen.has(c.seqs[k])) dupes++;
    seen.add(c.seqs[k]);
    if (k && c.seqs[k] < c.seqs[k - 1]) outOfOrder++;
  }
  for (let s = commonFrom; s <= commonTo; s++) if (!seen.has(s)) gaps++;
}
console.log('\n=== results ===');
console.log(`balls seen per client: ${Math.min(...clients.map((c) => c.seqs.length))}..${Math.max(...clients.map((c) => c.seqs.length))}  (common range ${commonFrom}..${commonTo})`);
console.log(`latency ms  p50=${pct(50)}  p95=${pct(95)}  p99=${pct(99)}  max=${all[all.length - 1]}  (${all.length} deliveries)`);
console.log(`over 1000 ms: ${all.filter((x) => x > 1000).length}`);
console.log(`missing balls: ${gaps}   duplicates: ${dupes}   out-of-order: ${outOfOrder}   socket errors: ${clients.reduce((s, c) => s + c.errors, 0)}`);
const c0 = clients[0];
console.log(`reconnect: client 0 resumed from ${c0.reconnectFrom}, received ${c0.seqs.length} balls, contiguous=${c0.seqs.every((s, k) => !k || s === c0.seqs[k - 1] + 1)}`);
const pass = gaps === 0 && dupes === 0 && outOfOrder === 0 && all.filter((x) => x > 1000).length === 0;
console.log(pass ? '\nPASS ✅' : '\nFAIL ❌');
process.exit(pass ? 0 : 1);
