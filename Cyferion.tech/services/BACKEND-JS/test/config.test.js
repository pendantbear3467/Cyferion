import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../config.js';

const production = {
  NODE_ENV: 'production', JWT_SECRET: 'test-only-production-secret-long-enough',
  FRONTEND_ORIGINS: 'https://example.test',
};

test('local defaults do not trust forwarding headers or enable secure-only cookies', () => {
  const config = readConfig({});
  assert.equal(config.port, 5050);
  assert.equal(config.cookieSecure, false);
  assert.equal(config.trustProxy, false);
  assert(config.origins.includes('http://localhost:3000'));
  assert(config.jwtSecret.length >= 32);
});

test('production requires a stable signing secret and explicit HTTPS origins', () => {
  assert.throws(() => readConfig({ ...production, JWT_SECRET: '' }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...production, JWT_SECRET: 'short' }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...production, FRONTEND_ORIGINS: '' }), /FRONTEND_ORIGINS/);
  assert.throws(() => readConfig({ ...production, FRONTEND_ORIGINS: 'http://example.test' }), /HTTPS/);
  assert.throws(() => readConfig({ ...production, COOKIE_SECURE: 'false' }), /COOKIE_SECURE/);
  assert.equal(readConfig(production).cookieSecure, true);
  assert.equal(readConfig(production).jwtSecret, production.JWT_SECRET);
});

test('origins are canonical origins rather than arbitrary URLs or wildcards', () => {
  for (const origin of ['*', 'https://example.test/path', 'https://example.test/?x=1', 'https://user:password@example.test', 'file:///tmp']) {
    assert.throws(() => readConfig({ FRONTEND_ORIGINS: origin }), /FRONTEND_ORIGINS/);
  }
  assert.deepEqual(readConfig({ FRONTEND_ORIGINS: 'https://example.test/, https://second.test' }).origins,
    ['https://example.test', 'https://second.test']);
});

test('proxy trust accepts explicit addresses and rejects unsafe hop counts', () => {
  assert.deepEqual(readConfig({ TRUST_PROXY: '172.30.20.10/32,::1/128' }).trustProxy, ['172.30.20.10/32', '::1/128']);
  for (const value of ['true', '1', '-1', '127.0.0.1/99', 'invalid', '127.0.0.1/']) {
    assert.throws(() => readConfig({ TRUST_PROXY: value }), /TRUST_PROXY/);
  }
});

test('invalid ports and cookie flags fail before connecting to the database', () => {
  for (const port of ['0', '65536', 'not-a-port', '1.5']) assert.throws(() => readConfig({ PORT: port }), /PORT/);
  assert.throws(() => readConfig({ COOKIE_SECURE: 'yes' }), /COOKIE_SECURE/);
});
