import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { readConfig } from '../config.js';
import { createApp } from '../server.js';

test('Stripe webhook receives a raw body and reports missing configuration', async (t) => {
  const stripeSecret = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  t.after(() => {
    if (stripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = stripeSecret;
    if (webhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
  });

  const app = createApp({ pool: { query: async () => { throw new Error('unexpected database query'); } },
    config: readConfig({}), logger: {} });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/webhooks/stripe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not-json',
  });
  assert.equal(response.status, 501);
  assert.deepEqual(await response.json(), { error: 'stripe_not_configured' });
});
