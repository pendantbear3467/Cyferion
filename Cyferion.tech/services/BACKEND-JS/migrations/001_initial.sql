-- Compatible baseline for both a fresh database and the former startup schema.
create table if not exists users (
  id text primary key,
  email text unique not null,
  name text,
  password_hash text not null,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists user_settings (
  user_id text primary key references users(id) on delete cascade,
  analytics_enabled boolean not null default true,
  cookies_accepted boolean not null default true,
  cache_enabled boolean not null default true,
  developer_mode boolean not null default false,
  experimental_features boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists subscriptions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  plan text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);

create table if not exists contact_messages (
  id text primary key,
  name text not null,
  email text not null,
  topic text,
  message text not null,
  created_at timestamptz not null default now()
);
