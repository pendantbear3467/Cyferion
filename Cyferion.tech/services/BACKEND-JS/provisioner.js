import crypto from 'node:crypto';
import fs from 'node:fs/promises';

import pg from 'pg';

import { createDropletAndWait } from './provisioning/digitalocean.js';
import { ensureSchema } from './db/schema.js';

const { Pool } = pg;

const POSTGRES_HOST = process.env.POSTGRES_HOST || 'localhost';
const POSTGRES_DB = process.env.POSTGRES_DB || 'postgres';
const POSTGRES_USER = process.env.POSTGRES_USER || 'postgres';
const POSTGRES_PASSWORD = process.env.POSTGRES_PASSWORD || '';

const WORKER_ID = process.env.WORKER_ID ? String(process.env.WORKER_ID) : crypto.randomUUID();
const POLL_MS = Number(process.env.PROVISIONER_POLL_MS || 3000);

const PROVIDER = process.env.PROVISIONER_PROVIDER ? String(process.env.PROVISIONER_PROVIDER).trim().toLowerCase() : 'mock';

const pool = new Pool({
  host: POSTGRES_HOST,
  database: POSTGRES_DB,
  user: POSTGRES_USER,
  password: POSTGRES_PASSWORD,
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function claimNextJob() {
  const result = await pool.query(
    `with next as (
       select id
       from provisioning_jobs
       where status in ('queued', 'retry')
         and run_at <= now()
       order by run_at asc
       limit 1
       for update skip locked
     )
     update provisioning_jobs j
     set status = 'running',
         locked_at = now(),
         locked_by = $1,
         attempts = attempts + 1,
         updated_at = now()
     from next
     where j.id = next.id
     returning j.*`,
    [WORKER_ID]
  );

  return result.rowCount ? result.rows[0] : null;
}

async function completeJob(jobId) {
  await pool.query(
    "update provisioning_jobs set status = 'done', updated_at = now() where id = $1",
    [String(jobId)]
  );
}

async function failJob(jobId, err) {
  const message = err && err.message ? String(err.message) : String(err || 'unknown_error');
  const attemptsResult = await pool.query('select attempts from provisioning_jobs where id = $1', [String(jobId)]);
  const attempts = attemptsResult.rowCount ? Number(attemptsResult.rows[0].attempts || 0) : 0;

  const shouldRetry = attempts < 10;
  const nextDelaySec = Math.min(60 * 10, Math.max(5, attempts * 10));

  await pool.query(
    `update provisioning_jobs
     set status = $2,
         last_error = $3,
         locked_at = null,
         locked_by = null,
         run_at = case when $2 = 'retry' then now() + make_interval(secs => $4) else run_at end,
         updated_at = now()
     where id = $1`,
    [String(jobId), shouldRetry ? 'retry' : 'failed', message.slice(0, 2000), nextDelaySec]
  );
}

function planCatalog(planId) {
  const plan = String(planId || '').toLowerCase();
  // Defaults are intentionally conservative; override via env.
  const map = {
    starter: {
      doSize: process.env.DO_SIZE_STARTER || 's-2vcpu-4gb',
      doImage: process.env.DO_IMAGE || 'ubuntu-24-04-x64',
      template: process.env.PROVISION_TEMPLATE_STARTER || 'linux-vps-cloudinit.yaml',
    },
    intermediate: {
      doSize: process.env.DO_SIZE_INTERMEDIATE || 's-4vcpu-8gb',
      doImage: process.env.DO_IMAGE || 'ubuntu-24-04-x64',
      template: process.env.PROVISION_TEMPLATE_INTERMEDIATE || 'linux-vps-cloudinit.yaml',
    },
    pro: {
      doSize: process.env.DO_SIZE_PRO || 's-8vcpu-16gb',
      doImage: process.env.DO_IMAGE || 'ubuntu-24-04-x64',
      template: process.env.PROVISION_TEMPLATE_PRO || 'linux-vps-cloudinit.yaml',
    },
    premium: {
      doSize: process.env.DO_SIZE_PREMIUM || 's-16vcpu-32gb',
      doImage: process.env.DO_IMAGE || 'ubuntu-24-04-x64',
      template: process.env.PROVISION_TEMPLATE_PREMIUM || 'linux-vps-cloudinit.yaml',
    },
  };
  return map[plan] || null;
}

function toDigitalOceanRegion(region) {
  const raw = region ? String(region).trim().toLowerCase() : '';
  if (!raw) return '';

  // If it's already a DO region slug, keep it.
  // Examples: nyc3, sfo3, fra1, sgp1, lon1, tor1, ams3, blr1
  if (/^[a-z]{3}\d{1,2}$/.test(raw)) return raw;

  const map = {
    'us-east': 'nyc3',
    'us-west': 'sfo3',
    'eu-central': 'fra1',
    'asia-pacific': 'sgp1',
    uk: 'lon1',
    canada: 'tor1',
  };
  return map[raw] || '';
}

async function loadTemplate(templateName, context) {
  const dir = process.env.PROVISION_TEMPLATES_DIR
    ? String(process.env.PROVISION_TEMPLATES_DIR)
    : new URL('./provisioning/templates/v1/', import.meta.url).pathname;

  const filePath = `${dir.replace(/\\/g, '/')}${dir.endsWith('/') ? '' : '/'}${templateName}`;
  let content = await fs.readFile(filePath, 'utf8');

  for (const [key, value] of Object.entries(context || {})) {
    content = content.split(`{{${key}}}`).join(String(value));
  }

  // DigitalOcean user_data limit is 64KiB; keep ourselves under it.
  if (Buffer.byteLength(content, 'utf8') > 64 * 1024) {
    throw new Error('template_too_large');
  }

  return content;
}

async function provisionMock(order) {
  const serverId = crypto.randomUUID();
  await pool.query(
    `insert into servers (id, user_id, order_id, provider, provider_resource_id, name, plan_id, region, ipv4, status)
     values ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, 'active')`,
    [
      serverId,
      String(order.user_id),
      String(order.id),
      `mock-${serverId}`,
      `cyf-${String(order.user_id).slice(0, 8)}-${String(order.plan_id)}-001`,
      String(order.plan_id),
      order.region || null,
      '127.0.0.1',
    ]
  );
  await pool.query("update orders set status = 'active', updated_at = now() where id = $1", [String(order.id)]);
}

async function provisionDigitalOcean(order) {
  const token = process.env.DIGITALOCEAN_TOKEN ? String(process.env.DIGITALOCEAN_TOKEN).trim() : '';
  if (!token) throw new Error('missing_digitalocean_token');

  const plan = planCatalog(order.plan_id);
  if (!plan) throw new Error('unknown_plan');

  const mapped = toDigitalOceanRegion(order.region);
  const region = mapped || (process.env.DO_DEFAULT_REGION || 'nyc3');
  const dropletName = `cyf-${String(order.user_id).slice(0, 8)}-${String(order.plan_id)}-${String(order.id).slice(0, 6)}`;

  const userData = await loadTemplate(plan.template, {
    HOSTNAME: dropletName,
    PLAN_ID: String(order.plan_id),
    USER_ID: String(order.user_id),
    ORDER_ID: String(order.id),
  });

  const serverRowId = crypto.randomUUID();
  await pool.query(
    `insert into servers (id, user_id, order_id, provider, name, plan_id, region, status)
     values ($1, $2, $3, 'digitalocean', $4, $5, $6, $7)
     on conflict (id) do nothing`,
    [serverRowId, String(order.user_id), String(order.id), dropletName, String(order.plan_id), region, 'provisioning']
  );

  const result = await createDropletAndWait({
    token,
    name: dropletName,
    region,
    size: plan.doSize,
    image: plan.doImage,
    userData,
    tags: ['cyferion', `user:${String(order.user_id)}`, `plan:${String(order.plan_id)}`],
  });

  await pool.query(
    `update servers
     set provider_resource_id = $2,
         ipv4 = $3,
         status = 'active',
         updated_at = now()
     where id = $1`,
    [serverRowId, result.dropletId, result.ipv4 || null]
  );

  await pool.query("update orders set status = 'active', updated_at = now() where id = $1", [String(order.id)]);
}

async function handleProvisionJob(job) {
  const orderId = job.order_id ? String(job.order_id) : '';
  if (!orderId) throw new Error('missing_order_id');

  const orderResult = await pool.query(
    'select id, user_id, plan_id, region, status from orders where id = $1',
    [orderId]
  );
  if (!orderResult.rowCount) throw new Error('order_not_found');

  const order = orderResult.rows[0];

  // If already has an active/provisioning server, treat as idempotent.
  const existingServer = await pool.query(
    "select id from servers where order_id = $1 and status in ('provisioning', 'active', 'suspended') limit 1",
    [orderId]
  );
  if (existingServer.rowCount) {
    return;
  }

  await pool.query("update orders set status = 'provisioning', updated_at = now() where id = $1", [orderId]);

  if (PROVIDER === 'digitalocean') {
    await provisionDigitalOcean(order);
    return;
  }

  // Safe default: mock provisioning so local dev doesn't create real infrastructure.
  await provisionMock(order);
}

async function main() {
  process.stdout.write(`Provisioner worker starting (id=${WORKER_ID}, provider=${PROVIDER})\n`);

  // Ensure schema exists even if the API hasn't started yet.
  await ensureSchema(pool);

  let running = true;
  while (running) {
    const job = await claimNextJob();
    if (!job) {
      await sleep(POLL_MS);
      continue;
    }

    try {
      if (job.kind === 'provision') {
        await handleProvisionJob(job);
      } else {
        throw new Error(`unknown_job_kind:${String(job.kind)}`);
      }
      await completeJob(job.id);
    } catch (err) {
      await failJob(job.id, err);
    }
  }
}

main().catch((err) => {
  process.stderr.write(`Provisioner failed: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
