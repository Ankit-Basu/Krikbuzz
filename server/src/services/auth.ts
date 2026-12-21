import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Config } from '../config.js';
import { isUniqueViolation, type Db } from '../db/index.js';
import { conflict, HttpError } from '../http/errors.js';
import { log } from '../log.js';

export type Role = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

const mapUser = (r: Record<string, unknown>): User => ({
  id: r.id as string,
  email: r.email as string,
  name: r.name as string,
  role: r.role as Role,
  createdAt: new Date(r.created_at as string).toISOString(),
});

// a real hash of a random string, so unknown-email logins take as long as wrong-password ones
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), 10);

export class AuthService {
  constructor(
    private db: Db,
    private cfg: Pick<Config, 'jwtSecret' | 'jwtTtl' | 'adminEmail' | 'adminPassword' | 'demoFanEmail' | 'demoFanPassword'>,
  ) {}

  /** Seed / refresh the admin account from env so roles are enforced from the database, not the client. */
  async ensureAdmin() {
    if (this.cfg.adminPassword) {
      const hash = await bcrypt.hash(this.cfg.adminPassword, 10);
      await this.db.query(
        `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, 'Match Admin', $3, 'admin')
         ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
        [randomUUID(), this.cfg.adminEmail, hash],
      );
    } else {
      log.warn('[auth] ADMIN_PASSWORD not set: no admin account seeded');
    }
    // optional shared test login for reviewers (role fan)
    if (this.cfg.demoFanPassword) {
      await this.db.query(
        `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, 'Demo Fan', $3, 'fan')
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
        [randomUUID(), this.cfg.demoFanEmail, await bcrypt.hash(this.cfg.demoFanPassword, 10)],
      );
    }
  }

  async signup(email: string, password: string, name: string): Promise<{ token: string; user: User }> {
    const hash = await bcrypt.hash(password, 10);
    try {
      const { rows } = await this.db.query<Record<string, unknown>>(
        `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, 'fan') RETURNING *`,
        [randomUUID(), email, name, hash],
      );
      const user = mapUser(rows[0]!);
      return { token: this.sign(user), user };
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
      throw e;
    }
  }

  async login(email: string, password: string): Promise<{ token: string; user: User }> {
    const { rows } = await this.db.query<Record<string, unknown>>(`SELECT * FROM users WHERE email = $1`, [email]);
    const row = rows[0];
    const ok = await bcrypt.compare(password, (row?.password_hash as string | undefined) ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    const user = mapUser(row);
    return { token: this.sign(user), user };
  }

  sign(user: User): string {
    return jwt.sign({ sub: user.id, role: user.role, name: user.name }, this.cfg.jwtSecret, {
      expiresIn: this.cfg.jwtTtl as jwt.SignOptions['expiresIn'],
      algorithm: 'HS256',
    });
  }

  /** Verify the token, then load the user so a role change or deletion takes effect immediately. */
  async verify(token: string): Promise<User | null> {
    try {
      const payload = jwt.verify(token, this.cfg.jwtSecret, { algorithms: ['HS256'] }) as { sub: string };
      const { rows } = await this.db.query<Record<string, unknown>>(`SELECT * FROM users WHERE id = $1`, [payload.sub]);
      return rows[0] ? mapUser(rows[0]) : null;
    } catch {
      return null;
    }
  }
}
