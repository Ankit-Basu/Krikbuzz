import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { log } from '../log.js';

/**
 * The bus carries every client-facing event (balls, commentary, chat, leaderboard...) as an
 * already-serialised JSON string, so the publisher serialises once and every WebSocket hub
 * instance just forwards bytes. Local = one process; Redis = pub/sub across N instances (G1).
 */
export interface Bus {
  readonly kind: 'local' | 'redis';
  publish(matchId: string, json: string): Promise<void>;
  onEvent(handler: (matchId: string, json: string) => void): void;
  publishControl(msg: ControlMessage): Promise<void>;
  onControl(handler: (msg: ControlMessage) => void): void;
  close(): Promise<void>;
}

export interface ControlMessage {
  matchId: string;
  action: string;
  intervalMs?: number;
  durationSec?: number;
  from: string;
}

const EVENTS = 'kb:events';
const CONTROL = 'kb:control';

export class LocalBus implements Bus {
  readonly kind = 'local' as const;
  private em = new EventEmitter().setMaxListeners(0);
  async publish(matchId: string, json: string) {
    this.em.emit('e', matchId, json);
  }
  onEvent(handler: (matchId: string, json: string) => void) {
    this.em.on('e', handler);
  }
  async publishControl(msg: ControlMessage) {
    this.em.emit('c', msg);
  }
  onControl(handler: (msg: ControlMessage) => void) {
    this.em.on('c', handler);
  }
  async close() {
    this.em.removeAllListeners();
  }
}

export class RedisBus implements Bus {
  readonly kind = 'redis' as const;
  private sub: Redis;
  private eventHandlers: ((matchId: string, json: string) => void)[] = [];
  private controlHandlers: ((msg: ControlMessage) => void)[] = [];

  constructor(private pub: Redis, url: string) {
    this.sub = new Redis(url, { maxRetriesPerRequest: null, lazyConnect: false });
    this.sub.subscribe(EVENTS, CONTROL).catch((e) => log.error('[bus] subscribe failed', e));
    this.sub.on('message', (channel: string, message: string) => {
      if (channel === EVENTS) {
        const i = message.indexOf('|');
        const matchId = message.slice(0, i);
        const json = message.slice(i + 1);
        for (const h of this.eventHandlers) h(matchId, json);
      } else if (channel === CONTROL) {
        const msg = JSON.parse(message) as ControlMessage;
        for (const h of this.controlHandlers) h(msg);
      }
    });
    this.sub.on('ready', () => log.info('[bus] redis subscriber ready'));
  }
  async publish(matchId: string, json: string) {
    await this.pub.publish(EVENTS, `${matchId}|${json}`);
  }
  onEvent(handler: (matchId: string, json: string) => void) {
    this.eventHandlers.push(handler);
  }
  async publishControl(msg: ControlMessage) {
    await this.pub.publish(CONTROL, JSON.stringify(msg));
  }
  onControl(handler: (msg: ControlMessage) => void) {
    this.controlHandlers.push(handler);
  }
  async close() {
    this.sub.disconnect();
  }
}

export function createRedis(url: string): Redis {
  const r = new Redis(url, { maxRetriesPerRequest: 3, enableReadyCheck: true });
  r.on('error', (e: Error) => log.warn('[redis]', e.message));
  return r;
}
