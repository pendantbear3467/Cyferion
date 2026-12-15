import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { readConfig } from '../config.js';
import { applyMigrations } from '../migrate.js';
import { createApp } from '../server.js';

test('PostgreSQL application and migration integration', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = `recovery_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.query(`create schema ${schema}`);
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${schema}` });
  t.after(async () => {
    await pool.end();
    await admin.query(`drop schema ${schema} cascade`);
    await admin.end();
  });

  await t.test('migrations preserve legacy users and serialize concurrent startup', async () => {
    await pool.query(`create table users (
      id text primary key, email text unique not null, name text, password_hash text not null,
      failed_logins int not null default 0, locked_until timestamptz,
      created_at timestamptz not null default now()
    )`);
    await pool.query('insert into users (id, email, password_hash) values ($1, $2, $3)',
      ['legacy-user', 'legacy@example.test', await bcrypt.hash('Legacy-password123', 4)]);
    await Promise.all([applyMigrations(pool), applyMigrations(pool), applyMigrations(pool)]);
    assert.equal((await pool.query('select count(*)::int as count from schema_migrations')).rows[0].count, 3);
    assert.equal((await pool.query('select id from users where email = $1', ['legacy@example.test'])).rows[0].id, 'legacy-user');
    await applyMigrations(pool);
    assert.equal((await pool.query('select count(*)::int as count from schema_migrations')).rows[0].count, 3);
  });

  const config = readConfig({ JWT_SECRET: 'test-only-integration-secret-long-enough', FRONTEND_ORIGINS: 'http://localhost:3000' });
  const server = createApp({ pool, config, logger: {} }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  function client(targetBase = base) {
    const cookies = new Map();
    return {
      cookies,
      async request(endpoint, { method = 'GET', body, csrf = true, headers: extraHeaders = {} } = {}) {
        const headers = { Origin: 'http://localhost:3000' };
        if (cookies.size) headers.Cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
        if (csrf && method !== 'GET' && cookies.has('cyferion_csrf')) headers['X-CSRF-Token'] = cookies.get('cyferion_csrf');
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        Object.assign(headers, extraHeaders);
        const response = await fetch(`${targetBase}${endpoint}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        for (const cookie of response.headers.getSetCookie()) {
          const [key, value] = cookie.split(';', 1)[0].split('=');
          if (value) cookies.set(key, value); else cookies.delete(key);
        }
        return { status: response.status, body: await response.json(), response };
      },
    };
  }
  async function fixture(password, targetBase = base) {
    const userId = crypto.randomUUID();
    await pool.query('insert into users (id, email, password_hash) values ($1, $2, $3)',
      [userId, `${userId}@example.test`, await bcrypt.hash(password, 4)]);
    const token = jwt.sign({}, config.jwtSecret, {
      algorithm: 'HS256', subject: userId, audience: 'cyferion-web', issuer: 'cyferion-api',
      jwtid: crypto.randomUUID(), expiresIn: '1h',
    });
    await pool.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)',
      [crypto.createHash('sha256').update(token).digest('hex'), userId, new Date(Date.now() + 3600000)]);
    const browser = client(targetBase);
    browser.cookies.set('cyferion_session', token);
    await browser.request('/auth/csrf');
    return { browser, userId, token };
  }
  async function extraServer(caseT, poolOverride = pool, configOverride = config) {
    const extra = createApp({ pool: poolOverride, config: configOverride, logger: {} }).listen(0, '127.0.0.1');
    await once(extra, 'listening');
    caseT.after(() => new Promise((resolve) => { extra.close(resolve); extra.closeAllConnections(); }));
    return `http://127.0.0.1:${extra.address().port}`;
  }
  const alice = client(); const bob = client();
  let aliceId; let bobId;
  const password = 'Original-password123';

  await t.test('signup creates secure password hashes and usable authenticated sessions', async () => {
    for (const [browser, email] of [[alice, 'alice@example.test'], [bob, 'bob@example.test']]) {
      await browser.request('/auth/csrf');
      const signup = await browser.request('/auth/signup', { method: 'POST', body: { email, password, name: 'Test User' } });
      assert.equal(signup.status, 200);
      const identity = await browser.request('/auth/me');
      assert.equal(identity.status, 200);
      assert.equal(identity.body.user.email, email);
      const record = (await pool.query('select password_hash from users where email = $1', [email])).rows[0];
      assert.equal(bcrypt.getRounds(record.password_hash), 12);
      assert.notEqual(record.password_hash, password);
      assert.match(signup.response.headers.get('set-cookie'), /HttpOnly/);
    }
    aliceId = (await alice.request('/auth/me')).body.user.id;
    bobId = (await bob.request('/auth/me')).body.user.id;
    const records = await pool.query('select token_hash from sessions');
    assert(records.rows.every((row) => /^[a-f0-9]{64}$/.test(row.token_hash)));
  });

  await t.test('pre-login and cross-user CSRF tokens cannot mutate an authenticated account', async () => {
    const anonymous = client();
    await anonymous.request('/auth/csrf');
    for (const csrfToken of [anonymous.cookies.get('cyferion_csrf'), bob.cookies.get('cyferion_csrf')]) {
      const replay = client();
      replay.cookies.set('cyferion_session', alice.cookies.get('cyferion_session'));
      replay.cookies.set('cyferion_csrf', csrfToken);
      assert.equal((await replay.request('/account/profile', { method: 'PATCH', body: { name: 'Rejected replay' } })).status, 403);
    }
    assert.equal((await alice.request('/account/profile')).body.profile.name, 'Test User');
  });

  await t.test('profiles/settings remain scoped to authenticated ownership', async () => {
    const changed = await alice.request('/account/profile', { method: 'PATCH', body: { name: 'Alice Updated', user_id: bobId } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.profile.id, aliceId);
    assert.equal((await bob.request('/account/profile')).body.profile.name, 'Test User');
    const settings = await alice.request('/account/settings', { method: 'PATCH', body: { analytics_enabled: false, user_id: bobId, arbitrary_column: true } });
    assert.equal(settings.status, 200);
    assert.equal(settings.body.settings.analytics_enabled, false);
    assert.equal((await bob.request('/account/settings')).body.settings.analytics_enabled, true);
    assert.equal((await alice.request('/account/profile', { method: 'PATCH', csrf: false, body: { name: 'Rejected' } })).status, 403);
  });

  await t.test('chat tickets are short-lived, audience-bound, and require CSRF plus a valid session', async () => {
    assert.equal((await alice.request('/chat/ticket', { method: 'POST', csrf: false })).status, 403);
    const issued = await alice.request('/chat/ticket', { method: 'POST' });
    assert.equal(issued.status, 200);
    assert.equal(issued.body.expiresIn, 60);
    const claims = jwt.verify(issued.body.ticket, config.jwtSecret, { algorithms: ['HS256'], audience: 'cyferion-chat', issuer: 'cyferion-api' });
    assert.equal(claims.sub, aliceId);
    assert.equal(claims.exp - claims.iat, 60);
    assert.match(claims.jti, /^[a-f0-9-]{36}$/);
    const wrongAudience = client();
    wrongAudience.cookies.set('cyferion_session', issued.body.ticket);
    assert.equal((await wrongAudience.request('/auth/me')).status, 401);
  });

  await t.test('contact stores messages and subscription cancellation only affects the current user', async () => {
    const sent = await alice.request('/contact', { method: 'POST', body: { name: 'Alice', email: 'alice@example.test', message: 'A message for the team.' } });
    assert.equal(sent.status, 200);
    assert.equal((await pool.query('select message from contact_messages')).rows[0].message, 'A message for the team.');
    for (const userId of [aliceId, bobId]) {
      await pool.query('insert into subscriptions (id, user_id, plan) values ($1, $2, $3)', [crypto.randomUUID(), userId, 'test']);
    }
    assert.equal((await alice.request('/account/subscription', { method: 'DELETE' })).status, 200);
    assert.equal((await alice.request('/account/subscription')).body.subscription.status, 'cancelled');
    assert.equal((await bob.request('/account/subscription')).body.subscription.status, 'active');
  });

  await t.test('logout invalidates a copied token without revoking other sessions', async () => {
    const second = client();
    await second.request('/auth/csrf');
    assert.equal((await second.request('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password } })).status, 200);
    const copied = client();
    copied.cookies.set('cyferion_session', alice.cookies.get('cyferion_session'));
    assert.equal((await copied.request('/auth/me')).status, 200);
    assert.equal((await alice.request('/auth/logout', { method: 'POST' })).status, 200);
    assert.equal((await copied.request('/auth/me')).status, 401);
    assert.equal((await second.request('/auth/me')).status, 200);
    await alice.request('/auth/csrf');
    assert.equal((await alice.request('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password } })).status, 200);
  });

  await t.test('password changes revoke all sessions including copied tokens and current browser', async () => {
    const copied = client();
    copied.cookies.set('cyferion_session', alice.cookies.get('cyferion_session'));
    const changed = await alice.request('/account/password', { method: 'PATCH', body: { currentPassword: password, newPassword: 'Changed-password123' } });
    assert.equal(changed.status, 200);
    assert.equal((await alice.request('/auth/me')).status, 401);
    assert.equal((await copied.request('/auth/me')).status, 401);
    assert.equal((await pool.query('select count(*)::int as count from sessions where user_id = $1', [aliceId])).rows[0].count, 0);
    await alice.request('/auth/csrf');
    assert.equal((await alice.request('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password } })).status, 401);
    assert.equal((await alice.request('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password: 'Changed-password123' } })).status, 200);
  });

  await t.test('expired sessions cannot access protected data', async () => {
    await pool.query("update sessions set expires_at = now() - interval '1 second' where user_id = $1", [bobId]);
    assert.equal((await bob.request('/auth/me')).status, 401);
    assert.equal((await alice.request('/auth/me')).status, 200);
  });

  await t.test('a login racing a password change cannot leave an old-password session active', async () => {
    const browser = client();
    await browser.request('/auth/csrf');
    assert.equal((await browser.request('/auth/signup', { method: 'POST', body: { email: 'race@example.test', password } })).status, 200);
    const racingId = (await browser.request('/auth/me')).body.user.id;
    const concurrent = client();
    await concurrent.request('/auth/csrf');
    const [changed, login] = await Promise.all([
      browser.request('/account/password', { method: 'PATCH', body: { currentPassword: password, newPassword: 'Concurrent-password123' } }),
      concurrent.request('/auth/login', { method: 'POST', body: { email: 'race@example.test', password } }),
    ]);
    assert.equal(changed.status, 200);
    assert([200, 401].includes(login.status));
    assert.equal((await concurrent.request('/auth/me')).status, 401);
    assert.equal((await pool.query('select count(*)::int as count from sessions where user_id = $1', [racingId])).rows[0].count, 0);
  });

  await t.test('password changes reject sessions revoked while waiting for the account lock', async (caseT) => {
    let reachedLock;
    const waiting = new Promise((resolve) => { reachedLock = resolve; });
    const trackedPool = {
      query: (...args) => pool.query(...args),
      connect: async () => {
        const connection = await pool.connect();
        return {
          query: (sql, ...args) => {
            if (sql.startsWith('select password_hash from users')) reachedLock();
            return connection.query(sql, ...args);
          },
          release: () => connection.release(),
        };
      },
    };
    const targetBase = await extraServer(caseT, trackedPool);
    const { browser, userId } = await fixture(password, targetBase);
    const blocker = await pool.connect();
    let timeout;
    try {
      await blocker.query('begin');
      await blocker.query('select id from users where id = $1 for update', [userId]);
      const pending = browser.request('/account/password', { method: 'PATCH', body: { currentPassword: password, newPassword: 'Rejected-password123' } });
      await Promise.race([waiting, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Password request did not reach lock')), 5000); })]);
      clearTimeout(timeout);
      await pool.query('delete from sessions where user_id = $1', [userId]);
      await blocker.query('commit');
      const response = await pending;
      assert.equal(response.status, 401);
      assert.equal(response.body.error, 'invalid_token');
      const record = (await pool.query('select password_hash from users where id = $1', [userId])).rows[0];
      assert(await bcrypt.compare(password, record.password_hash));
    } finally {
      clearTimeout(timeout);
      await blocker.query('rollback');
      blocker.release();
    }
  });

  await t.test('password changes enforce UTF-8 byte limits on both old and new credentials', async () => {
    const boundary = 'a'.repeat(72);
    const { browser, userId } = await fixture(boundary);
    const oldTooLong = await browser.request('/account/password', { method: 'PATCH', body: { currentPassword: `${boundary}ignored-suffix`, newPassword: 'Must-not-be-set123' } });
    assert.equal(oldTooLong.status, 400);
    assert.equal(oldTooLong.body.error, 'password_too_long');
    const newTooLong = await browser.request('/account/password', { method: 'PATCH', body: { currentPassword: boundary, newPassword: '😀'.repeat(19) } });
    assert.equal(newTooLong.status, 400);
    assert.equal(newTooLong.body.error, 'password_too_long');
    const record = (await pool.query('select password_hash from users where id = $1', [userId])).rows[0];
    assert(await bcrypt.compare(boundary, record.password_hash));
  });

  await t.test('password-guess throttling follows the account across different client IPs', async (caseT) => {
    const targetBase = await extraServer(caseT, pool, { ...config, trustProxy: ['loopback'] });
    const { browser, userId } = await fixture(password, targetBase);
    for (let index = 1; index <= 10; index++) {
      const response = await browser.request('/account/password', {
        method: 'PATCH', headers: { 'X-Forwarded-For': `192.0.2.${index}` },
        body: { currentPassword: 'Wrong-password123', newPassword: 'Must-not-be-set123' },
      });
      assert.equal(response.status, 403);
    }
    const blocked = await browser.request('/account/password', {
      method: 'PATCH', headers: { 'X-Forwarded-For': '192.0.2.11' },
      body: { currentPassword: password, newPassword: 'Must-not-be-set123' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'account_locked');
    const record = (await pool.query('select password_hash from users where id = $1', [userId])).rows[0];
    assert(await bcrypt.compare(password, record.password_hash));
  });

  await t.test('failed-login counters persist and lock an account after six attempts', async () => {
    const browser = client();
    await browser.request('/auth/csrf');
    for (let index = 0; index < 6; index++) {
      assert.equal((await browser.request('/auth/login', { method: 'POST', body: { email: 'legacy@example.test', password: 'Wrong-password123' } })).status, 401);
    }
    assert.equal((await browser.request('/auth/login', { method: 'POST', body: { email: 'legacy@example.test', password: 'Legacy-password123' } })).status, 429);
    const record = (await pool.query('select failed_logins, locked_until from users where id = $1', ['legacy-user'])).rows[0];
    assert.equal(record.failed_logins, 6);
    assert(new Date(record.locked_until).getTime() > Date.now());
  });

  await t.test('an expired login lockout grants a fresh attempt window', async () => {
    await pool.query("update users set locked_until = now() - interval '1 second' where id = $1", ['legacy-user']);
    const browser = client();
    await browser.request('/auth/csrf');
    assert.equal((await browser.request('/auth/login', { method: 'POST', body: { email: 'legacy@example.test', password: 'Wrong-password123' } })).status, 401);
    const record = (await pool.query('select failed_logins, locked_until from users where id = $1', ['legacy-user'])).rows[0];
    assert.equal(record.failed_logins, 1);
    assert.equal(record.locked_until, null);
    assert.equal((await browser.request('/auth/login', { method: 'POST', body: { email: 'legacy@example.test', password: 'Legacy-password123' } })).status, 200);
  });

  await t.test('failed migrations roll back completely and modified migration history is rejected', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'cyferion-migration-test-'));
    try {
      await writeFile(path.join(directory, '003_bad.sql'), 'create table must_rollback (id int); invalid SQL;');
      await assert.rejects(applyMigrations(pool, pathToFileURL(`${directory}/`)));
      assert.equal((await pool.query("select to_regclass('must_rollback') as name")).rows[0].name, null);
      assert.equal((await pool.query("select count(*)::int as count from schema_migrations where version = '003_bad.sql'")).rows[0].count, 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    await pool.query("update schema_migrations set checksum = 'modified' where version = '001_initial.sql'");
    await assert.rejects(applyMigrations(pool), /Applied migration was modified/);
  });
});
