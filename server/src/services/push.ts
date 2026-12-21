import { generateVAPIDKeys, sendNotification, type PushSubscription } from 'web-push';
import type { Ball } from '../../../shared/cricket.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { log } from '../log.js';
import type { Store } from './store.js';

/** Web Push (VAPID) wicket alerts. Keys come from env, or are generated once and kept in the kv table. */
export class PushService {
  publicKey = '';
  private privateKey = '';

  constructor(
    private db: Db,
    private store: Store,
    private cfg: Config['vapid'],
  ) {}

  async init() {
    if (this.cfg.publicKey && this.cfg.privateKey) {
      this.publicKey = this.cfg.publicKey;
      this.privateKey = this.cfg.privateKey;
      return;
    }
    let keys = await this.store.kvGet<{ publicKey: string; privateKey: string }>('vapid');
    if (!keys) {
      keys = generateVAPIDKeys();
      await this.store.kvSet('vapid', keys);
      log.info('[push] generated VAPID keys (stored in db)');
    }
    this.publicKey = keys.publicKey;
    this.privateKey = keys.privateKey;
  }

  async subscribe(sub: PushSubscription, matchId: string, userId: string | null) {
    await this.db.query(
      `INSERT INTO push_subscriptions (endpoint, match_id, user_id, subscription) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, user_id = EXCLUDED.user_id, subscription = EXCLUDED.subscription`,
      [sub.endpoint, matchId, userId, JSON.stringify(sub)],
    );
  }

  async unsubscribe(endpoint: string) {
    await this.db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  }

  async notifyWicket(ball: Ball) {
    if (!ball.wicket || !this.publicKey) return;
    const { rows } = await this.db.query<{ endpoint: string; subscription: PushSubscription }>(
      `SELECT endpoint, subscription FROM push_subscriptions WHERE match_id = $1 LIMIT 5000`,
      [ball.matchId],
    );
    if (!rows.length) return;
    const payload = JSON.stringify({
      title: `WICKET! ${ball.wicket.playerOut} is out`,
      body: `${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}) · ${ball.wicket.kind} b ${ball.bowler}`,
      tag: `wicket-${ball.matchId}`,
      url: `/match/${ball.matchId}`,
    });
    const options = { TTL: 120, urgency: 'high' as const, vapidDetails: { subject: this.cfg.subject, publicKey: this.publicKey, privateKey: this.privateKey } };
    // small concurrency pool so a big subscriber list never floods the event loop
    let i = 0;
    const worker = async () => {
      while (i < rows.length) {
        const r = rows[i++]!;
        try {
          await sendNotification(r.subscription, payload, options);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await this.unsubscribe(r.endpoint);
          else log.debug('[push] send failed', code, (e as Error).message);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, rows.length) }, worker));
  }
}
