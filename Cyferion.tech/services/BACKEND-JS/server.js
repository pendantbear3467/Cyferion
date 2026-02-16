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
  // CSRF token must be readable by JS (not httpOnly)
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
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  maxAge: 600,
}));

app.get('/health', async (req, res) => {
  try {
    await pool.query('select 1 as ok');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: 'db_unavailable' });
  }
});

app.get('/auth/csrf', (req, res) => {
  const token = crypto.randomBytes(24).toString('hex');
  res.cookie('cyferion_csrf', token, csrfCookieOptions(req));
  res.json({ csrfToken: token });
});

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
  } catch (err) {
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
  } catch (err) {
    res.status(500).json({ error: 'login_failed' });
  }
});

app.post('/auth/logout', (req, res) => {
  // Clear both cookies.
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
  } catch (err) {
    res.status(401).json({ error: 'invalid_token' });
  }
});

// Optional: can be used by proxies (Traefik forwardAuth) to gate specific paths.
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

async function main() {
  await ensureSchema();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`API listening on http://0.0.0.0:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start API', err);
  process.exit(1);
});
