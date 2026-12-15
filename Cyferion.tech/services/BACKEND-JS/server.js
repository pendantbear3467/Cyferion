import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import Stripe from 'stripe';
import { readConfig } from './config.js';
import { applyMigrations } from './migrate.js';
import { createCsrfToken, isValidCsrfToken } from './security.js';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

export function createApp({ pool, config = readConfig(), logger = console }) {
  if (!pool) throw new Error('createApp requires a database pool');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use((req, res, next) => {
    req.requestId = crypto.randomUUID();
    res.set('X-Request-Id', req.requestId);
    res.set('Cache-Control', 'no-store');
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/ready') return;
      logger.info?.({ event: 'request', requestId: req.requestId, method: req.method,
        path: req.path, status: res.statusCode, durationMs: Date.now() - started });
    });
    next();
  });
  app.use(rateLimit({
    windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false,
    skip: (req) => ['/health', '/ready'].includes(req.path),
  }));
  app.post('/webhooks/stripe', express.raw({ type: 'application/json', limit: '1mb' }), asyncRoute(async (req, res) => {
    const secret = String(process.env.STRIPE_SECRET_KEY || '').trim();
    const webhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
    if (!secret) return res.status(501).json({ error: 'stripe_not_configured' });
    if (!webhookSecret) return res.status(501).json({ error: 'stripe_webhook_not_configured' });
    const signature = req.get('Stripe-Signature');
    if (!signature) return res.status(400).json({ error: 'missing_signature' });

    let event;
    try {
      event = new Stripe(secret).webhooks.constructEvent(req.body, signature, webhookSecret);
    } catch {
      return res.status(400).json({ error: 'invalid_signature' });
    }

    await transaction(pool, async (client) => {
      await client.query(
        `insert into events_inbox (stripe_event_id, type) values ($1, $2)
         on conflict (stripe_event_id) do nothing`,
        [event.id, event.type]
      );
      const inbox = await client.query(
        'select processed_at from events_inbox where stripe_event_id = $1 for update',
        [event.id]
      );
      if (inbox.rows[0]?.processed_at) return;

      const object = event.data?.object || {};
      if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)
          && ['paid', 'no_payment_required'].includes(object.payment_status)) {
        const sessionId = typeof object.id === 'string' ? object.id : '';
        const customerId = typeof object.customer === 'string' ? object.customer : object.customer?.id;
        const subscriptionId = typeof object.subscription === 'string' ? object.subscription : object.subscription?.id;
        const metadata = object.metadata || {};
        let orderId = '';
        const existing = sessionId
          ? await client.query('select id from orders where stripe_checkout_session_id = $1 for update', [sessionId])
          : { rows: [] };
        if (existing.rows.length) {
          orderId = String(existing.rows[0].id);
          await client.query(
            `update orders set status = 'paid', stripe_customer_id = coalesce($2, stripe_customer_id),
             stripe_subscription_id = coalesce($3, stripe_subscription_id), updated_at = now()
             where id = $1`,
            [orderId, customerId || null, subscriptionId || null]
          );
        } else if (metadata.userId && metadata.planId && sessionId) {
          orderId = String(metadata.orderId || crypto.randomUUID());
          await client.query(
            `insert into orders (id, user_id, plan_id, region, status, stripe_checkout_session_id, stripe_customer_id, stripe_subscription_id)
             values ($1, $2, $3, $4, 'paid', $5, $6, $7)
             on conflict (stripe_checkout_session_id) do nothing`,
            [orderId, String(metadata.userId), String(metadata.planId), metadata.region || null,
              sessionId, customerId || null, subscriptionId || null]
          );
          const created = await client.query('select id from orders where stripe_checkout_session_id = $1', [sessionId]);
          orderId = created.rows[0] ? String(created.rows[0].id) : '';
        }
        if (orderId) {
          await client.query(
            `insert into provisioning_jobs (id, kind, order_id, stripe_event_id, status, run_at, payload)
             values ($1, 'provision', $2, $3, 'queued', now(), $4)
             on conflict (order_id, kind) where order_id is not null and kind = 'provision' do nothing`,
            [crypto.randomUUID(), orderId, event.id, JSON.stringify({ provider: 'auto' })]
          );
        }
      } else if (event.type === 'invoice.paid') {
        const subscriptionId = typeof object.subscription === 'string' ? object.subscription : object.subscription?.id;
        if (subscriptionId) {
          const orders = await client.query(
            "update orders set status = 'paid', updated_at = now() where stripe_subscription_id = $1 returning id",
            [subscriptionId]
          );
          for (const order of orders.rows) {
            await client.query(
              `insert into provisioning_jobs (id, kind, order_id, stripe_event_id, status, run_at, payload)
               values ($1, 'provision', $2, $3, 'queued', now(), $4)
               on conflict (order_id, kind) where order_id is not null and kind = 'provision' do nothing`,
              [crypto.randomUUID(), String(order.id), event.id, JSON.stringify({ provider: 'auto' })]
            );
          }
        }
      } else if (event.type === 'invoice.payment_failed') {
        const subscriptionId = typeof object.subscription === 'string' ? object.subscription : object.subscription?.id;
        if (subscriptionId) {
          await client.query("update orders set status = 'past_due', updated_at = now() where stripe_subscription_id = $1", [subscriptionId]);
          await client.query(
            "update servers set status = 'suspended', updated_at = now() where order_id in (select id from orders where stripe_subscription_id = $1)",
            [subscriptionId]
          );
        }
      } else if (event.type === 'customer.subscription.deleted') {
        const subscriptionId = typeof object.id === 'string' ? object.id : '';
        if (subscriptionId) {
          await client.query("update orders set status = 'canceled', updated_at = now() where stripe_subscription_id = $1", [subscriptionId]);
        }
      }

      await client.query(
        "update events_inbox set processed_at = now(), result = 'ok' where stripe_event_id = $1",
        [event.id]
      );
    });
    res.json({ received: true });
  }));
  app.use(express.json({ limit: '64kb', inflate: false }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin && !config.origins.includes(origin)) return res.status(403).json({ error: 'origin_not_allowed' });
    next();
  });
  app.use(cors({
    origin: (origin, callback) => callback(null, !origin || config.origins.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    maxAge: 600,
  }));

  const cookieOptions = (httpOnly) => ({ httpOnly, sameSite: 'lax', secure: config.cookieSecure, path: '/' });
  const getCookie = (req, name) => typeof req.cookies?.[name] === 'string' ? req.cookies[name] : '';
  const clearSessionCookies = (res) => {
    res.clearCookie('cyferion_session', cookieOptions(true));
    res.clearCookie('cyferion_csrf', cookieOptions(false));
  };
  const setSessionCookies = (res, token) => {
    res.cookie('cyferion_session', token, { ...cookieOptions(true), maxAge: SESSION_MS });
    // A pre-login CSRF token must not remain valid after the session changes.
    res.cookie('cyferion_csrf', createCsrfToken(config.jwtSecret, token), cookieOptions(false));
  };
  function requireCsrf(req, res) {
    const csrfToken = getCookie(req, 'cyferion_csrf');
    const cookieToken = Buffer.from(csrfToken);
    const headerToken = Buffer.from(String(req.get('X-CSRF-Token') || ''));
    if (!isValidCsrfToken(csrfToken, config.jwtSecret, getCookie(req, 'cyferion_session'))
        || cookieToken.length !== headerToken.length || !crypto.timingSafeEqual(cookieToken, headerToken)) {
      res.status(403).json({ error: 'csrf_failed' });
      return false;
    }
    return true;
  }

  let stripeClient;
  const stripe = () => {
    const secret = String(process.env.STRIPE_SECRET_KEY || '').trim();
    if (!secret) return null;
    stripeClient ||= new Stripe(secret);
    return stripeClient;
  };
  app.post('/billing/checkout-session', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    const client = stripe();
    if (!client) return res.status(501).json({ error: 'stripe_not_configured' });

    const planId = typeof req.body?.planId === 'string' ? req.body.planId.trim().toLowerCase() : '';
    const region = typeof req.body?.region === 'string' ? req.body.region.trim().toLowerCase() : '';
    const priceId = {
      starter: process.env.STRIPE_PRICE_STARTER,
      intermediate: process.env.STRIPE_PRICE_INTERMEDIATE,
      pro: process.env.STRIPE_PRICE_PRO,
      premium: process.env.STRIPE_PRICE_PREMIUM,
    }[planId];
    if (!planId) return res.status(400).json({ error: 'missing_plan' });
    if (!priceId) return res.status(501).json({ error: 'stripe_price_not_configured' });
    if (region && !['us-east', 'us-west', 'eu-central', 'asia-pacific', 'uk', 'canada'].includes(region)) {
      return res.status(400).json({ error: 'invalid_region' });
    }

    const base = String(process.env.PUBLIC_BASE_URL || config.origins[0]).trim().replace(/\/+$/, '');
    let parsedBase;
    try { parsedBase = new URL(base); } catch { return res.status(500).json({ error: 'invalid_public_base_url' }); }
    if (!['http:', 'https:'].includes(parsedBase.protocol) || (config.production && parsedBase.protocol !== 'https:')) {
      return res.status(500).json({ error: 'invalid_public_base_url' });
    }

    try {
      const user = await pool.query('select email from users where id = $1', [userId]);
      if (!user.rowCount) return res.status(404).json({ error: 'user_not_found' });
      const currentCustomer = await pool.query('select stripe_customer_id from billing_customers where user_id = $1', [userId]);
      let customerId = currentCustomer.rows[0]?.stripe_customer_id;
      if (!customerId) {
        const customer = await client.customers.create(
          { email: String(user.rows[0].email), metadata: { userId } },
          { idempotencyKey: `cyferion-customer-${userId}` }
        );
        customerId = customer.id;
        await pool.query(
          'insert into billing_customers (user_id, stripe_customer_id) values ($1, $2) on conflict (user_id) do nothing',
          [userId, customerId]
        );
        const saved = await pool.query('select stripe_customer_id from billing_customers where user_id = $1', [userId]);
        customerId = saved.rows[0].stripe_customer_id;
      }

      const orderId = crypto.randomUUID();
      const session = await client.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: String(priceId).trim(), quantity: 1 }],
        success_url: `${base}/account/settings?billing=success`,
        cancel_url: `${base}/server-hosting.html?billing=cancel`,
        client_reference_id: userId,
        metadata: { userId, planId, region, orderId },
      });
      await pool.query(
        `insert into orders (id, user_id, plan_id, region, status, stripe_checkout_session_id, stripe_customer_id)
         values ($1, $2, $3, $4, 'pending', $5, $6)`,
        [orderId, userId, planId, region || null, session.id, customerId]
      );
      res.json({ url: session.url, orderId });
    } catch {
      logger.error?.({ event: 'checkout_error', requestId: req.requestId });
      res.status(500).json({ error: 'checkout_failed' });
    }
  }));
  app.get('/hosting/orders', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query(
      'select id, plan_id, region, status, created_at, updated_at from orders where user_id = $1 order by created_at desc limit 50',
      [userId]
    );
    res.json({ orders: result.rows });
  }));
  app.get('/hosting/servers', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query(
      'select id, order_id, provider, name, plan_id, region, ipv4, status, created_at, updated_at from servers where user_id = $1 order by created_at desc limit 50',
      [userId]
    );
    res.json({ servers: result.rows });
  }));

  async function issueSession(client, user) {
    const token = jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, {
      algorithm: 'HS256', audience: 'cyferion-web', issuer: 'cyferion-api',
      expiresIn: '7d', jwtid: crypto.randomUUID(),
    });
    await client.query(`delete from sessions where token_hash in (
      select token_hash from sessions where user_id = $1 and expires_at <= now() limit 100
    )`, [user.id]);
    await client.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)',
      [hashToken(token), user.id, new Date(Date.now() + SESSION_MS)]);
    return token;
  }

  async function requireAuth(req, res) {
    const token = getCookie(req, 'cyferion_session');
    if (!token) { res.status(401).json({ error: 'missing_session' }); return null; }
    let claims;
    try {
      claims = jwt.verify(token, config.jwtSecret, {
        algorithms: ['HS256'], audience: 'cyferion-web', issuer: 'cyferion-api',
      });
      if (typeof claims.sub !== 'string' || !claims.sub || !claims.jti) throw new Error('Invalid claims');
    } catch {
      res.status(401).json({ error: 'invalid_token' });
      return null;
    }
    const session = await pool.query(
      'select user_id from sessions where token_hash = $1 and user_id = $2 and expires_at > now()',
      [hashToken(token), claims.sub]
    );
    if (!session.rowCount) { res.status(401).json({ error: 'invalid_token' }); return null; }
    return claims.sub;
  }

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.get('/ready', asyncRoute(async (_req, res) => {
    try {
      await pool.query('select 1 as ok');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, error: 'db_unavailable' });
    }
  }));

  app.get('/auth/csrf', (req, res) => {
    // Keep one token per browser cookie so parallel forms/tabs don't invalidate
    // the token returned to another in-flight request.
    const current = getCookie(req, 'cyferion_csrf');
    const sessionToken = getCookie(req, 'cyferion_session');
    const token = isValidCsrfToken(current, config.jwtSecret, sessionToken)
      ? current : createCsrfToken(config.jwtSecret, sessionToken);
    res.cookie('cyferion_csrf', token, cookieOptions(false));
    res.json({ csrfToken: token });
  });

  const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 25, standardHeaders: 'draft-7', legacyHeaders: false });
  app.post('/auth/signup', authLimiter, asyncRoute(async (req, res) => {
    if (!requireCsrf(req, res)) return;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !email.includes('@') || email.length > 254) return res.status(400).json({ error: 'invalid_email' });
    if (name.length > 120) return res.status(400).json({ error: 'name_too_long' });
    if (password.length < 12) return res.status(400).json({ error: 'weak_password' });
    if (Buffer.byteLength(password) > 72) return res.status(400).json({ error: 'password_too_long' });
    const user = { id: crypto.randomUUID(), email, name: name || null };
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const token = await transaction(pool, async (client) => {
        await client.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)',
          [user.id, user.email, user.name, passwordHash]);
        return issueSession(client, user);
      });
      setSessionCookies(res, token);
      res.json({ user });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'email_in_use' });
      throw error;
    }
  }));

  app.post('/auth/login', authLimiter, asyncRoute(async (req, res) => {
    if (!requireCsrf(req, res)) return;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) return res.status(400).json({ error: 'missing_credentials' });
    if (email.length > 254 || Buffer.byteLength(password) > 72) return res.status(401).json({ error: 'invalid_credentials' });
    const result = await transaction(pool, async (client) => {
      const found = await client.query('select id, email, name, password_hash, failed_logins, locked_until from users where email = $1 for update', [email]);
      const user = found.rows[0];
      if (!user) return { status: 401, error: 'invalid_credentials' };
      if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) return { status: 429, error: 'account_locked' };
      if (!await bcrypt.compare(password, user.password_hash)) {
        // A completed lockout starts a new attempt window instead of immediately
        // locking the account again after the next single mistyped password.
        const previous = user.locked_until ? 0 : Number(user.failed_logins || 0);
        const failed = previous + 1;
        await client.query('update users set failed_logins = $1, locked_until = $2 where id = $3',
          [failed, failed >= 6 ? new Date(Date.now() + 15 * 60 * 1000) : null, user.id]);
        return { status: 401, error: 'invalid_credentials' };
      }
      await client.query('update users set failed_logins = 0, locked_until = null where id = $1', [user.id]);
      return { token: await issueSession(client, user), user: { id: user.id, email: user.email, name: user.name } };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    setSessionCookies(res, result.token);
    res.json({ user: result.user });
  }));

  app.post('/auth/logout', asyncRoute(async (req, res) => {
    if (!requireCsrf(req, res)) return;
    const token = getCookie(req, 'cyferion_session');
    if (token) await pool.query('delete from sessions where token_hash = $1', [hashToken(token)]);
    clearSessionCookies(res);
    res.json({ ok: true });
  }));

  app.get('/auth/me', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query('select id, email, name, created_at from users where id = $1', [userId]);
    if (!result.rowCount) return res.status(401).json({ error: 'user_not_found' });
    res.json({ user: result.rows[0] });
  }));

  app.get('/auth/forward', asyncRoute(async (req, res) => {
    if (!await requireAuth(req, res)) return;
    res.status(200).send('ok');
  }));

  app.post('/chat/ticket', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    const ticket = jwt.sign({}, config.jwtSecret, {
      algorithm: 'HS256', subject: userId, audience: 'cyferion-chat', issuer: 'cyferion-api',
      expiresIn: 60, jwtid: crypto.randomUUID(),
    });
    res.json({ ticket, expiresIn: 60 });
  }));

  app.get('/account/profile', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query('select id, email, name, created_at from users where id = $1', [userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'user_not_found' });
    res.json({ profile: result.rows[0] });
  }));

  app.patch('/account/profile', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : null;
    if (name !== null && name.length > 120) return res.status(400).json({ error: 'name_too_long' });
    const result = await pool.query('update users set name = coalesce($1, name) where id = $2 returning id, email, name, created_at', [name, userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'user_not_found' });
    res.json({ profile: result.rows[0] });
  }));

  const passwordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    // A stolen session must not permit distributed guesses of the old password.
    keyGenerator: (req) => req.authUserId,
    message: { error: 'account_locked' },
  });
  app.patch('/account/password', asyncRoute(async (req, res, next) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    req.authUserId = userId;
    next();
  }), passwordLimiter, asyncRoute(async (req, res) => {
    const userId = req.authUserId;
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'missing_fields' });
    if (newPassword.length < 12) return res.status(400).json({ error: 'weak_password' });
    if (Buffer.byteLength(currentPassword) > 72 || Buffer.byteLength(newPassword) > 72) return res.status(400).json({ error: 'password_too_long' });
    const result = await transaction(pool, async (client) => {
      const found = await client.query('select password_hash from users where id = $1 for update', [userId]);
      if (!found.rowCount) return 'user_not_found';
      // A request may have waited behind another password change after the first
      // authorization check. Recheck the session under the same transaction.
      const session = await client.query(
        'select user_id from sessions where token_hash = $1 and user_id = $2 and expires_at > now() for update',
        [hashToken(getCookie(req, 'cyferion_session')), userId]
      );
      if (!session.rowCount) return 'invalid_token';
      if (!await bcrypt.compare(currentPassword, found.rows[0].password_hash)) return 'wrong_password';
      await client.query('update users set password_hash = $1 where id = $2', [await bcrypt.hash(newPassword, 12), userId]);
      await client.query('delete from sessions where user_id = $1', [userId]);
      return null;
    });
    if (result) return res.status(result === 'user_not_found' ? 404 : result === 'invalid_token' ? 401 : 403).json({ error: result });
    clearSessionCookies(res);
    res.json({ ok: true });
  }));

  const settingsFields = ['analytics_enabled', 'cookies_accepted', 'cache_enabled', 'developer_mode', 'experimental_features'];
  app.get('/account/settings', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query(`select ${settingsFields.join(', ')} from user_settings where user_id = $1`, [userId]);
    res.json({ settings: result.rows[0] || {
      analytics_enabled: true, cookies_accepted: true, cache_enabled: true,
      developer_mode: false, experimental_features: false,
    } });
  }));

  app.patch('/account/settings', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    const updates = settingsFields.filter((key) => typeof req.body?.[key] === 'boolean');
    if (!updates.length) return res.status(400).json({ error: 'no_valid_fields' });
    const placeholders = updates.map((_, index) => `$${index + 2}`);
    const assignments = updates.map((key, index) => `${key} = ${placeholders[index]}`);
    const result = await pool.query(
      `insert into user_settings (user_id, ${updates.join(', ')}) values ($1, ${placeholders.join(', ')})
       on conflict (user_id) do update set ${assignments.join(', ')}, updated_at = now()
       returning ${settingsFields.join(', ')}`,
      [userId, ...updates.map((key) => req.body[key])]
    );
    res.json({ settings: result.rows[0] });
  }));

  app.get('/account/subscription', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;
    const result = await pool.query('select id, plan, status, created_at, cancelled_at from subscriptions where user_id = $1 order by created_at desc limit 1', [userId]);
    res.json({ subscription: result.rows[0] || null });
  }));

  app.delete('/account/subscription', asyncRoute(async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId || !requireCsrf(req, res)) return;
    const result = await pool.query("update subscriptions set status = 'cancelled', cancelled_at = now() where user_id = $1 and status = 'active' returning id", [userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'no_active_subscription' });
    res.json({ ok: true });
  }));

  const contactLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });
  app.post('/contact', contactLimiter, asyncRoute(async (req, res) => {
    if (!requireCsrf(req, res)) return;
    const text = (name) => typeof req.body?.[name] === 'string' ? req.body[name].trim() : '';
    const name = text('name'); const email = text('email').toLowerCase();
    const topic = text('topic'); const message = text('message');
    if (!name || name.length > 80) return res.status(400).json({ error: 'invalid_name' });
    if (!email.includes('@') || email.length > 120) return res.status(400).json({ error: 'invalid_email' });
    if (topic.length > 120) return res.status(400).json({ error: 'invalid_topic' });
    if (message.length < 10 || message.length > 2000) return res.status(400).json({ error: 'invalid_message' });
    await pool.query('insert into contact_messages (id, name, email, topic, message) values ($1, $2, $3, $4, $5)',
      [crypto.randomUUID(), name, email, topic || null, message]);
    res.json({ ok: true });
  }));

  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((error, req, res, _next) => {
    // Deliberately omit request bodies, cookies, tokens, SQL, and DB error strings.
    const status = error.type === 'entity.too.large' ? 413
      : error.type === 'encoding.unsupported' ? 415
      : error instanceof SyntaxError && error.status === 400 ? 400 : 500;
    logger.error?.({ event: 'request_error', requestId: req.requestId, method: req.method, path: req.path, status });
    res.status(status).json({ error: status === 500 ? 'server_error' : 'invalid_request', requestId: req.requestId });
  });
  return app;
}

export async function main() {
  const config = readConfig();
  const pool = new pg.Pool({ ...config.database, connectionTimeoutMillis: 5000, statement_timeout: 10000, query_timeout: 10000 });
  try {
    await applyMigrations(pool);
    const app = createApp({ pool, config });
    const server = app.listen(config.port, '0.0.0.0', () => process.stdout.write(`API listening on port ${config.port}\n`));
    const shutdown = () => {
      server.close(() => { pool.end().then(() => { process.exitCode = 0; }); });
      setTimeout(() => process.exit(1), 10000).unref();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    return { server, pool };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('API startup failed; verify configuration, database availability, and migration history\n');
    process.exitCode = 1;
  });
}
