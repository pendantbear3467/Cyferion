import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { readConfig } from '../config.js';
import { createApp } from '../server.js';

async function start(t, pool, config = readConfig({}), logger = {}) {
  const server = createApp({ pool, config, logger }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('liveness works during database outage while readiness reports unavailable', async (t) => {
  const base = await start(t, { query: async () => { throw new Error('private-database-secret'); } });
  assert.equal((await fetch(`${base}/health`)).status, 200);
  const response = await fetch(`${base}/ready`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: 'db_unavailable' });
});

test('untrusted origins and missing CSRF are rejected before database mutation', async (t) => {
  let queries = 0;
  const base = await start(t, { query: async () => { queries++; return { rows: [], rowCount: 0 }; } });
  const rejected = await fetch(`${base}/auth/csrf`, { headers: { Origin: 'https://attacker.test' } });
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  for (const path of ['/auth/signup', '/auth/login', '/auth/logout', '/contact']) {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 403, path);
    assert.deepEqual(await response.json(), { error: 'csrf_failed' });
  }
  assert.equal(queries, 0);
});

test('CSRF endpoint returns usable token and secure cookie flags in production', async (t) => {
  const config = readConfig({ NODE_ENV: 'production', JWT_SECRET: 'test-only-production-secret-long-enough', FRONTEND_ORIGINS: 'https://example.test' });
  const base = await start(t, { query: async () => ({ rows: [], rowCount: 0 }) }, config);
  const response = await fetch(`${base}/auth/csrf`, { headers: { Origin: 'https://example.test' } });
  const body = await response.json();
  assert.match(body.csrfToken, /^[a-f0-9]{48}\.[a-f0-9]{64}$/);
  assert.match(response.headers.get('set-cookie'), /Secure/);
  assert.match(response.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('parallel CSRF reads preserve an existing token and replace malformed cookies', async (t) => {
  const base = await start(t, { query: async () => ({ rows: [], rowCount: 0 }) });
  const bootstrap = await fetch(`${base}/auth/csrf`);
  const { csrfToken } = await bootstrap.json();
  const cookie = `cyferion_csrf=${csrfToken}`;
  const responses = await Promise.all([
    fetch(`${base}/auth/csrf`, { headers: { Cookie: cookie } }),
    fetch(`${base}/auth/csrf`, { headers: { Cookie: cookie } }),
  ]);
  for (const response of responses) {
    assert.equal((await response.json()).csrfToken, csrfToken);
    assert(response.headers.get('set-cookie').startsWith(`cyferion_csrf=${csrfToken};`));
  }
  // The first response token still authorizes a mutation after later reads.
  const mutation = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken } });
  assert.equal(mutation.status, 200);
  for (const malformed of ['invalid-token', 'A'.repeat(48), 'a'.repeat(47), 'a'.repeat(49)]) {
    const response = await fetch(`${base}/auth/csrf`, { headers: { Cookie: `cyferion_csrf=${malformed}` } });
    const replaced = (await response.json()).csrfToken;
    assert.match(replaced, /^[a-f0-9]{48}\.[a-f0-9]{64}$/);
    assert.notEqual(replaced, malformed);
  }
});

test('matching attacker-controlled CSRF cookie/header pairs cannot authorize mutations', async (t) => {
  let queries = 0;
  const base = await start(t, { query: async () => { queries++; return { rows: [], rowCount: 0 }; } });
  for (const forged of ['attacker-chosen-token', `${'a'.repeat(48)}.${'b'.repeat(64)}`]) {
    const response = await fetch(`${base}/auth/logout`, {
      method: 'POST', headers: { Cookie: `cyferion_csrf=${forged}`, 'X-CSRF-Token': forged },
    });
    assert.equal(response.status, 403);
  }
  assert.equal(queries, 0);
});

test('CSRF tokens cannot be replayed with another session cookie', async (t) => {
  let queries = 0;
  const base = await start(t, { query: async () => { queries++; return { rows: [], rowCount: 0 }; } });
  const response = await fetch(`${base}/auth/csrf`, { headers: { Cookie: 'cyferion_session=session-a' } });
  const { csrfToken } = await response.json();
  const stolen = await fetch(`${base}/auth/logout`, {
    method: 'POST',
    headers: { Cookie: `cyferion_session=session-b; cyferion_csrf=${csrfToken}`, 'X-CSRF-Token': csrfToken },
  });
  assert.equal(stolen.status, 403);
  assert.equal(queries, 0);
  const rebound = await fetch(`${base}/auth/csrf`, {
    headers: { Cookie: `cyferion_session=session-b; cyferion_csrf=${csrfToken}` },
  });
  const replacement = (await rebound.json()).csrfToken;
  assert.notEqual(replacement, csrfToken);
  const accepted = await fetch(`${base}/auth/logout`, {
    method: 'POST',
    headers: { Cookie: `cyferion_session=session-b; cyferion_csrf=${replacement}`, 'X-CSRF-Token': replacement },
  });
  assert.equal(accepted.status, 200);
  assert.equal(queries, 1);
});

test('errors are JSON and do not disclose database details or request bodies', async (t) => {
  const entries = [];
  const base = await start(t, { query: async () => { throw new Error('private-database-secret'); } }, readConfig({}),
    { info: (entry) => entries.push(entry), error: (entry) => entries.push(entry) });
  const csrf = await fetch(`${base}/auth/csrf`);
  const { csrfToken } = await csrf.json();
  const response = await fetch(`${base}/contact`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `cyferion_csrf=${csrfToken}`, 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ name: 'Private Person', email: 'private@example.test', message: 'Private message content.' }),
  });
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.error, 'server_error');
  assert.match(body.requestId, /^[a-f0-9-]{36}$/);
  assert.doesNotMatch(JSON.stringify({ entries, body }), /private-database-secret|Private Person|private@example|Private message|test-token/);
  assert(!JSON.stringify({ entries, body }).includes(csrfToken));
});

test('malformed JSON, oversized bodies, and compressed bodies receive client errors', async (t) => {
  const base = await start(t, { query: async () => { throw new Error('Database must not be queried'); } });
  const malformed = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(malformed.status, 400);
  const oversized = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: 'x'.repeat(70000) }) });
  assert.equal(oversized.status, 413);
  const compressed = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: 'not-a-valid-gzip-body' });
  assert.equal(compressed.status, 415);
});

test('protected endpoints reject unauthenticated clients', async (t) => {
  const base = await start(t, { query: async () => { throw new Error('Database must not be queried'); } });
  for (const path of ['/auth/me', '/account/profile', '/account/settings', '/account/subscription']) {
    assert.equal((await fetch(`${base}${path}`)).status, 401, path);
  }
  assert.equal((await fetch(`${base}/chat/ticket`, { method: 'POST' })).status, 401);
});
