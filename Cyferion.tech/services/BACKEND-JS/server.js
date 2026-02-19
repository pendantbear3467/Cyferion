import crypto from 'node:crypto';

import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import pg from 'pg';

const { Pool } = pg;

const PORT = Number(process.env.PORT || 5050);
const POSTGRES_HOST = process.env.POSTGRES_HOST || 'localhost';
const POSTGRES_DB = process.env.POSTGRES_DB || 'postgres';
const POSTGRES_USER = process.env.POSTGRES_USER || 'postgres';
const POSTGRES_PASSWORD = process.env.POSTGRES_PASSWORD || '';

const COOKIE_SECURE = String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true';
const FRONTEND_ORIGINS = String(process.env.FRONTEND_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const JWT_SECRET = (process.env.JWT_SECRET && String(process.env.JWT_SECRET).trim())
  ? String(process.env.JWT_SECRET).trim()
  : crypto.randomBytes(32).toString('hex');

const pool = new Pool({
  host: POSTGRES_HOST,
  database: POSTGRES_DB,
  user: POSTGRES_USER,
  password: POSTGRES_PASSWORD,
});

async function ensureSchema() {
  await pool.query(`
    create table if not exists users (
      id text primary key,
      email text unique not null,
      name text,
      password_hash text not null,
      failed_logins int not null default 0,
      locked_until timestamptz,
      created_at timestamptz not null default now()
    );
  `);

  await pool.query(`
    create table if not exists user_settings (
      user_id text primary key references users(id) on delete cascade,
      analytics_enabled boolean not null default true,
      cookies_accepted boolean not null default true,
      cache_enabled boolean not null default true,
      developer_mode boolean not null default false,
      experimental_features boolean not null default false,
      updated_at timestamptz not null default now()
    );
  `);

  await pool.query(`
    create table if not exists subscriptions (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      plan text not null,
      status text not null default 'active',
      created_at timestamptz not null default now(),
      cancelled_at timestamptz
    );
  `);

  await pool.query(`
    create table if not exists contact_messages (
      id text primary key,
      name text not null,
      email text not null,
      topic text,
      message text not null,
      created_at timestamptz not null default now()
    );
  `);
}

function issueSessionToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

function verifySessionToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function normalizeOrigin(origin) {
  return String(origin || '').trim().replace(/\/$/, '');
}

function isAllowedOrigin(origin) {
  if (!origin) return true; // allow same-origin / non-browser clients
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;

  if (FRONTEND_ORIGINS.length) {
    return FRONTEND_ORIGINS.map(normalizeOrigin).includes(normalized);
  }

  // Safe defaults if FRONTEND_ORIGINS is not provided.
  try {
    const url = new URL(normalized);
    const host = url.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.cyferion.tech') || host === 'cyferion.tech';
  } catch {
    return false;
  }
}

function getCookie(req, name) {
  if (!req.cookies) return '';
  const value = req.cookies[name];
  return value ? String(value) : '';
}

function csrfCookieOptions(_req) {
  return {
    httpOnly: false,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
  };
}

function sessionCookieOptions(_req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

function requireCsrf(req, res) {
  const cookieToken = getCookie(req, 'cyferion_csrf');
  const headerToken = String(req.headers['x-csrf-token'] || '');
  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    res.status(403).json({ error: 'csrf_failed' });
    return false;
  }
  return true;
}

function requireAuth(req, res) {
  const token = getCookie(req, 'cyferion_session');
  if (!token) {
    res.status(401).json({ error: 'missing_session' });
    return null;
  }
  try {
    const claims = verifySessionToken(token);
    const userId = String(claims.sub || '');
    if (!userId) {
      res.status(401).json({ error: 'invalid_token' });
      return null;
    }
    return userId;
  } catch {
    res.status(401).json({ error: 'invalid_token' });
    return null;
  }
}

const app = express();
app.disable('x-powered-by');

// Required when behind Traefik so secure cookies / ip-based limits behave.
app.set('trust proxy', 1);

app.use(helmet({
  // API-only service; disable CSP so we don't accidentally block tooling.
  contentSecurityPolicy: false,
}));

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
}));

app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());
app.use(cors({
  origin: function (origin, callback) {
    return callback(null, isAllowedOrigin(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  maxAge: 600,
}));

// ─── Health ───────────────────────────────────────────────────────────────────

app.get('/health', async (_req, res) => {
  try {
    await pool.query('select 1 as ok');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false, error: 'db_unavailable' });
  }
});

// ─── CSRF ─────────────────────────────────────────────────────────────────────

app.get('/auth/csrf', (req, res) => {
  const token = crypto.randomBytes(24).toString('hex');
  res.cookie('cyferion_csrf', token, csrfCookieOptions(req));
  res.json({ csrfToken: token });
});

// ─── Auth ─────────────────────────────────────────────────────────────────────

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

app.post('/auth/signup', authLimiter, async (req, res) => {
  if (!requireCsrf(req, res)) return;

  const name = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';

  if (!email || !email.includes('@')) return res.status(400).json({ error: 'invalid_email' });
  if (!password || password.length < 12) return res.status(400).json({ error: 'weak_password' });

  try {
    const existing = await pool.query('select id from users where email = $1', [email]);
    if (existing.rowCount) return res.status(409).json({ error: 'email_in_use' });

    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);

    await pool.query(
      'insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)',
      [id, email, name || null, passwordHash]
    );

    const token = issueSessionToken({ sub: id, email });
    res.cookie('cyferion_session', token, sessionCookieOptions(req));
    res.json({ user: { id, email, name: name || null } });
  } catch {
    res.status(500).json({ error: 'signup_failed' });
  }
});

app.post('/auth/login', authLimiter, async (req, res) => {
  if (!requireCsrf(req, res)) return;

  const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';

  if (!email || !password) return res.status(400).json({ error: 'missing_credentials' });

  try {
    const result = await pool.query('select id, email, name, password_hash, failed_logins, locked_until from users where email = $1', [email]);
    if (!result.rowCount) return res.status(401).json({ error: 'invalid_credentials' });

    const user = result.rows[0];

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return res.status(429).json({ error: 'account_locked' });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      const failed = Number(user.failed_logins || 0) + 1;
      const lock = failed >= 6 ? new Date(Date.now() + 15 * 60 * 1000) : null;
      await pool.query('update users set failed_logins = $1, locked_until = $2 where id = $3', [failed, lock, user.id]);
      return res.status(401).json({ error: 'invalid_credentials' });
    }

    await pool.query('update users set failed_logins = 0, locked_until = null where id = $1', [user.id]);

    const token = issueSessionToken({ sub: user.id, email: user.email });
    res.cookie('cyferion_session', token, sessionCookieOptions(req));
    res.json({ user: { id: user.id, email: user.email, name: user.name } });
  } catch {
    res.status(500).json({ error: 'login_failed' });
  }
});

app.post('/auth/logout', (req, res) => {
  res.clearCookie('cyferion_session', { path: '/' });
  res.clearCookie('cyferion_csrf', { path: '/' });
  res.json({ ok: true });
});

app.get('/auth/me', async (req, res) => {
  const token = getCookie(req, 'cyferion_session');
  if (!token) return res.status(401).json({ error: 'missing_session' });

  try {
    const claims = verifySessionToken(token);
    const userId = String(claims.sub || '');
    if (!userId) return res.status(401).json({ error: 'invalid_token' });

    const result = await pool.query('select id, email, name, created_at from users where id = $1', [userId]);
    if (!result.rowCount) return res.status(401).json({ error: 'user_not_found' });

    res.json({ user: result.rows[0] });
  } catch {
    res.status(401).json({ error: 'invalid_token' });
  }
});

app.get('/auth/forward', (req, res) => {
  const token = getCookie(req, 'cyferion_session');
  if (!token) return res.status(401).send('unauthorized');

  try {
    verifySessionToken(token);
    return res.status(200).send('ok');
  } catch {
    return res.status(401).send('unauthorized');
  }
});

// ─── Account: Profile ─────────────────────────────────────────────────────────

app.get('/account/profile', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;

  try {
    const result = await pool.query(
      'select id, email, name, created_at from users where id = $1',
      [userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'user_not_found' });
    res.json({ profile: result.rows[0] });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

app.patch('/account/profile', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  if (!requireCsrf(req, res)) return;

  const name = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : null;
  if (name !== null && name.length > 120) return res.status(400).json({ error: 'name_too_long' });

  try {
    const result = await pool.query(
      'update users set name = coalesce($1, name) where id = $2 returning id, email, name, created_at',
      [name, userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'user_not_found' });
    res.json({ profile: result.rows[0] });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

// ─── Account: Password ────────────────────────────────────────────────────────

app.patch('/account/password', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  if (!requireCsrf(req, res)) return;

  const currentPassword = req.body && typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = req.body && typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'missing_fields' });
  if (newPassword.length < 12) return res.status(400).json({ error: 'weak_password' });

  try {
    const result = await pool.query('select password_hash from users where id = $1', [userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'user_not_found' });

    const ok = await bcrypt.compare(currentPassword, result.rows[0].password_hash);
    if (!ok) return res.status(403).json({ error: 'wrong_password' });

    const newHash = await bcrypt.hash(newPassword, 12);
    await pool.query('update users set password_hash = $1 where id = $2', [newHash, userId]);

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

// ─── Account: Settings (privacy / developer) ──────────────────────────────────

app.get('/account/settings', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;

  try {
    const result = await pool.query(
      'select analytics_enabled, cookies_accepted, cache_enabled, developer_mode, experimental_features from user_settings where user_id = $1',
      [userId]
    );

    if (!result.rowCount) {
      // Return defaults if no row exists yet.
      return res.json({
        settings: {
          analytics_enabled: true,
          cookies_accepted: true,
          cache_enabled: true,
          developer_mode: false,
          experimental_features: false,
        },
      });
    }

    res.json({ settings: result.rows[0] });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

app.patch('/account/settings', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  if (!requireCsrf(req, res)) return;

  const allowed = ['analytics_enabled', 'cookies_accepted', 'cache_enabled', 'developer_mode', 'experimental_features'];
  const updates = {};
  for (const key of allowed) {
    if (req.body && typeof req.body[key] === 'boolean') updates[key] = req.body[key];
  }

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'no_valid_fields' });

  const setClauses = Object.keys(updates).map((k, i) => `${k} = $${i + 2}`).join(', ');
  const values = [userId, ...Object.values(updates)];

  try {
    await pool.query(
      `insert into user_settings (user_id, ${Object.keys(updates).join(', ')})
       values ($1, ${Object.keys(updates).map((_, i) => `$${i + 2}`).join(', ')})
       on conflict (user_id) do update set ${setClauses}, updated_at = now()`,
      values
    );

    const result = await pool.query(
      'select analytics_enabled, cookies_accepted, cache_enabled, developer_mode, experimental_features from user_settings where user_id = $1',
      [userId]
    );

    res.json({ settings: result.rows[0] });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

// ─── Account: Subscription ────────────────────────────────────────────────────

app.get('/account/subscription', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;

  try {
    const result = await pool.query(
      'select id, plan, status, created_at, cancelled_at from subscriptions where user_id = $1 order by created_at desc limit 1',
      [userId]
    );

    if (!result.rowCount) {
      return res.json({ subscription: null });
    }

    res.json({ subscription: result.rows[0] });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

app.delete('/account/subscription', async (req, res) => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  if (!requireCsrf(req, res)) return;

  try {
    const result = await pool.query(
      "update subscriptions set status = 'cancelled', cancelled_at = now() where user_id = $1 and status = 'active' returning id",
      [userId]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'no_active_subscription' });
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
});

// ─── Contact ──────────────────────────────────────────────────────────────────

const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

app.post('/contact', contactLimiter, async (req, res) => {
  if (!requireCsrf(req, res)) return;

  const name = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const topic = req.body && typeof req.body.topic === 'string' ? req.body.topic.trim() : '';
  const message = req.body && typeof req.body.message === 'string' ? req.body.message.trim() : '';

  if (!name || name.length > 80) return res.status(400).json({ error: 'invalid_name' });
  if (!email || !email.includes('@') || email.length > 120) return res.status(400).json({ error: 'invalid_email' });
  if (!message || message.length < 10 || message.length > 2000) return res.status(400).json({ error: 'invalid_message' });

  try {
    const id = crypto.randomUUID();
    await pool.query(
      'insert into contact_messages (id, name, email, topic, message) values ($1, $2, $3, $4, $5)',
      [id, name, email, topic || null, message]
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'send_failed' });
  }
});

// ─── Boot ─────────────────────────────────────────────────────────────────────

async function main() {
  await ensureSchema();
  app.listen(PORT, '0.0.0.0', () => {
    process.stdout.write(`API listening on http://0.0.0.0:${PORT}\n`);
  });
}

main().catch((err) => {
  process.stderr.write(`Failed to start API: ${err}\n`);
  process.exit(1);
});
