import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Ball } from '../../../shared/cricket.js';
import type { Bus } from '../bus/index.js';
import type { Presence } from '../infra/coordination.js';
import { log } from '../log.js';
import type { Store } from '../services/store.js';

/** Recent balls per match, kept in memory so reconnect replays rarely touch the database. */
export class BallRing {
  private items: { seq: number; ball: Ball; json: string | null }[] = [];
  constructor(private size: number) {}

  push(ball: Ball) {
    const last = this.items[this.items.length - 1];
    if (last && ball.seq <= last.seq) return; // duplicate / out of order
    if (last && ball.seq !== last.seq + 1) this.items = []; // gap (e.g. missed pub/sub message) → only trust DB
    this.items.push({ seq: ball.seq, ball, json: null });
    if (this.items.length > this.size) this.items.splice(0, this.items.length - this.size);
  }

  setCommentary(seq: number, text: string, source: Ball['commentarySource']) {
    const first = this.items[0];
    if (!first) return;
    const item = this.items[seq - first.seq];
    if (item && item.seq === seq) {
      item.ball = { ...item.ball, commentary: text, commentarySource: source };
      item.json = null;
    }
  }

  /** Balls with seq > since if the ring fully covers that range, else null (caller falls back to DB). */
  since(since: number): string[] | null {
    const first = this.items[0];
    if (!first || since < first.seq - 1) return null;
    const out: string[] = [];
    for (const it of this.items) {
      if (it.seq <= since) continue;
      it.json ??= JSON.stringify(it.ball);
      out.push(it.json);
    }
    return out;
  }

  get firstSeq() {
    return this.items[0]?.seq ?? 0;
  }

  get lastSeq() {
    return this.items[this.items.length - 1]?.seq ?? 0;
  }
}

interface Client {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  queue: { json: string; seq: number | null }[];
  lastSentSeq: number;
  alive: boolean;
}

const MAX_BUFFERED = 1_000_000; // bytes; a client this far behind is dropped and will replay on reconnect

export class Hub {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024, perMessageDeflate: false });
  private rooms = new Map<string, Set<Client>>();
  private rings = new Map<string, BallRing>();
  private pauses = new Map<string, { until: number; json: string }>(); // announced once, so late joiners need it repeated
  private timers: NodeJS.Timeout[] = [];
  readonly stats = { connections: 0, sent: 0, dropped: 0, replayed: 0 };

  constructor(
    private store: Store,
    private bus: Bus,
    private presence: Presence,
    private opts: { ringSize: number; maxClients: number; instanceId: string; knownMatch: (id: string) => Promise<boolean> },
  ) {
    bus.onEvent((matchId, json) => this.onBusEvent(matchId, json));
    // heartbeat: terminate dead sockets (mobile networks drop silently)
    this.timers.push(
      setInterval(() => {
        for (const room of this.rooms.values()) {
          for (const c of room) {
            if (!c.alive) {
              c.ws.terminate();
              continue;
            }
            c.alive = false;
            c.ws.ping();
          }
        }
      }, 25_000),
    );
    // presence: report viewers so the AI only spends budget when someone is watching
    this.timers.push(
      setInterval(() => {
        for (const [matchId, room] of this.rooms) {
          void this.presence
            .report(matchId, room.size)
            .then(() => this.presence.total(matchId))
            .then((viewers) => this.broadcastLocal(matchId, JSON.stringify({ type: 'presence', viewers })))
            .catch(() => {});
        }
      }, 5_000),
    );
  }

  ring(matchId: string): BallRing {
    let r = this.rings.get(matchId);
    if (!r) this.rings.set(matchId, (r = new BallRing(this.opts.ringSize)));
    return r;
  }

  /** Warm the ring from the DB so the first reconnects after a boot are served from memory. */
  async warm(matchId: string) {
    const latest = await this.store.latestSeq(matchId);
    const balls = await this.store.ballsSince(matchId, Math.max(0, latest - this.opts.ringSize), this.opts.ringSize);
    const ring = this.ring(matchId);
    for (const b of balls) ring.push(b);
  }

  attach(server: Server) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') return; // let other upgrade handlers (e.g. Vite HMR) have it
      void this.handleUpgrade(req, socket, head, url);
    });
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL) {
    const reject = (code: number, msg: string) => {
      socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    const matchId = url.searchParams.get('matchId') ?? '';
    const sinceRaw = url.searchParams.get('since');
    const since = sinceRaw == null || sinceRaw === '' ? null : Number(sinceRaw);
    if (!matchId) return reject(400, 'Bad Request');
    if (since != null && (!Number.isInteger(since) || since < 0)) return reject(400, 'Bad Request');
    if (this.stats.connections >= this.opts.maxClients) return reject(503, 'Service Unavailable');
    if (!(await this.opts.knownMatch(matchId).catch(() => false))) return reject(404, 'Not Found');
    this.wss.handleUpgrade(req, socket, head, (ws) => void this.onConnection(ws, matchId, since));
  }

  private async onConnection(ws: WebSocket, matchId: string, since: number | null) {
    // every client starts in 'replaying' mode so live events queue until hello (+ replay) has been sent
    const client: Client = { ws, matchId, replaying: true, queue: [], lastSentSeq: since ?? 0, alive: true };
    let room = this.rooms.get(matchId);
    if (!room) this.rooms.set(matchId, (room = new Set()));
    room.add(client); // join BEFORE replay: live events queue up while we replay, so nothing slips between
    const broadcastSeqAtJoin = this.ring(matchId).lastSeq; // everything after this will reach the queue
    this.stats.connections++;
    ws.on('pong', () => (client.alive = true));
    ws.on('message', (data) => {
      // tiny client protocol: {"type":"ping"} → pong (app-level keepalive through proxies)
      if (data.toString().includes('"ping"')) this.send(client, JSON.stringify({ type: 'pong', t: Date.now() }));
    });
    ws.on('close', () => {
      room!.delete(client);
      this.stats.connections--;
    });
    ws.on('error', () => ws.terminate());

    const latestSeq = Math.max(this.ring(matchId).lastSeq, await this.store.latestSeq(matchId).catch(() => 0));
    this.send(client, JSON.stringify({ type: 'hello', matchId, latestSeq, since, instance: this.opts.instanceId, serverTime: Date.now() }));
    const pause = this.pauses.get(matchId);
    if (pause && pause.until > Date.now()) this.send(client, pause.json);
    if (since == null) {
      client.lastSentSeq = broadcastSeqAtJoin || latestSeq; // live only: no history, but nothing broadcast after joining is lost
    } else {
      try {
        await this.replay(client, since);
      } catch (e) {
        log.warn('[hub] replay failed', (e as Error).message);
        ws.close(1011, 'replay failed');
        return;
      }
    }
    // flush everything that arrived during replay, skipping balls the replay already covered
    for (const item of client.queue) {
      if (item.seq != null && item.seq <= client.lastSentSeq) continue;
      this.send(client, item.json);
      if (item.seq != null) client.lastSentSeq = item.seq;
    }
    client.queue = [];
    client.replaying = false;
    if (since != null) this.send(client, JSON.stringify({ type: 'replay_done', lastSeq: client.lastSentSeq }));
  }

  private async replay(client: Client, since: number) {
    const ring = this.ring(client.matchId);
    let recent = ring.since(since);
    // older than the ring, but the database has nothing older either (retention): the ring is still the full answer
    if (!recent && ring.firstSeq && ring.firstSeq <= (await this.store.oldestSeq(client.matchId))) recent = ring.since(ring.firstSeq - 1);
    if (recent) {
      for (const json of recent) this.sendBallJson(client, json);
      return;
    }
    // ring does not cover it: page through the DB in seq order
    let cursor = since;
    for (;;) {
      const page = await this.store.ballsSince(client.matchId, cursor, 1000);
      for (const b of page) this.sendBallJson(client, JSON.stringify(b), b.seq);
      if (page.length < 1000 || client.ws.readyState !== WebSocket.OPEN) break;
      cursor = page[page.length - 1]!.seq;
    }
  }

  private sendBallJson(client: Client, json: string, seq?: number) {
    const s = seq ?? Number(/"seq":(\d+)/.exec(json)?.[1] ?? 0);
    if (s <= client.lastSentSeq) return;
    this.send(client, `${json.slice(0, -1)},"replay":true}`); // same ball, flagged so clients can skip effects
    client.lastSentSeq = s;
    this.stats.replayed++;
  }

  private onBusEvent(matchId: string, json: string) {
    let seq: number | null = null;
    if (json.startsWith('{"type":"ball"')) {
      const ball = JSON.parse(json) as Ball;
      seq = ball.seq;
      this.ring(matchId).push(ball);
    } else if (json.startsWith('{"type":"commentary"')) {
      const c = JSON.parse(json) as { seq: number; text: string; source: Ball['commentarySource'] };
      this.ring(matchId).setCommentary(c.seq, c.text, c.source);
    } else if (json.startsWith('{"type":"sim_status"')) {
      const { pausedUntil } = JSON.parse(json) as { pausedUntil: number | null };
      this.pauses.set(matchId, { until: pausedUntil ?? 0, json });
    }
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const c of room) {
      if (c.replaying) {
        c.queue.push({ json, seq });
        continue;
      }
      if (seq != null) {
        if (seq <= c.lastSentSeq) continue;
        c.lastSentSeq = seq;
      }
      this.send(c, json);
    }
  }

  private broadcastLocal(matchId: string, json: string) {
    const room = this.rooms.get(matchId);
    if (room) for (const c of room) if (!c.replaying) this.send(c, json);
  }

  private send(c: Client, json: string) {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED) {
      // slow consumer: drop it rather than let memory grow; it reconnects with ?since and catches up
      this.stats.dropped++;
      c.ws.terminate();
      return;
    }
    c.ws.send(json);
    this.stats.sent++;
  }

  viewers(matchId: string) {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  async close() {
    this.timers.forEach(clearInterval);
    for (const room of this.rooms.values()) for (const c of room) c.ws.close(1012, 'server restarting');
    await new Promise<void>((r) => this.wss.close(() => r()));
  }
}
