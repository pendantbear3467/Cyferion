create table if not exists billing_customers (
  user_id text primary key references users(id) on delete cascade,
  stripe_customer_id text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists products (
  plan_id text primary key,
  stripe_price_id text,
  provider text not null default 'mock',
  provider_template_id text,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  plan_id text not null,
  region text,
  status text not null default 'pending',
  stripe_checkout_session_id text unique,
  stripe_customer_id text,
  stripe_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_user_idx on orders(user_id, created_at desc);
create index if not exists orders_status_idx on orders(status);
create index if not exists orders_stripe_sub_idx on orders(stripe_subscription_id);

create table if not exists servers (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  order_id text references orders(id) on delete set null,
  provider text not null,
  provider_resource_id text,
  name text,
  plan_id text not null,
  region text,
  ipv4 text,
  status text not null default 'provisioning',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists servers_user_idx on servers(user_id, created_at desc);
create index if not exists servers_order_idx on servers(order_id);
create index if not exists servers_provider_resource_idx on servers(provider, provider_resource_id);

create table if not exists events_inbox (
  stripe_event_id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  result text
);

create table if not exists provisioning_jobs (
  id text primary key,
  kind text not null,
  order_id text references orders(id) on delete cascade,
  stripe_event_id text,
  status text not null default 'queued',
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  locked_at timestamptz,
  locked_by text,
  last_error text,
  payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists provisioning_jobs_run_idx on provisioning_jobs(status, run_at asc);
create unique index if not exists provisioning_jobs_order_kind_idx
  on provisioning_jobs(order_id, kind)
  where order_id is not null and kind = 'provision';
