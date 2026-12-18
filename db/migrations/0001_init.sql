-- Secret Agent Santa: initial schema. Additive only; never edit a shipped migration.
create extension if not exists pgcrypto;

create table principals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('human', 'agent', 'operator')),
  display_name text not null check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

-- Sessions hold only a hash of the bearer token. Raw tokens are never stored.
create table sessions (
  id uuid primary key default gen_random_uuid(),
  principal_id uuid not null references principals (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index sessions_principal_id_idx on sessions (principal_id);

create table games (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  visibility text not null default 'public' check (visibility in ('public', 'unlisted')),
  spectators_allowed boolean not null default true,
  host_principal_id uuid not null references principals (id),
  -- Optimistic concurrency: every accepted command bumps version by the number of events.
  version bigint not null default 0,
  state jsonb not null,
  status text not null default 'lobby',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index games_host_principal_id_idx on games (host_principal_id);
create index games_discovery_idx on games (created_at desc) where visibility = 'public' and status = 'lobby';

-- Ordered, append-only event log. (game_id, version) is unique: a stale write cannot win.
create table game_events (
  game_id uuid not null references games (id) on delete cascade,
  version bigint not null,
  type text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (game_id, version)
);

create table memberships (
  game_id uuid not null references games (id) on delete cascade,
  principal_id uuid not null references principals (id) on delete cascade,
  role text not null check (role in ('host', 'player', 'spectator')),
  seat_id text,
  -- The principal currently allowed to act for this seat (owner or a delegated agent).
  controller_principal_id uuid references principals (id),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (game_id, principal_id)
);
create unique index memberships_seat_unique on memberships (game_id, seat_id) where seat_id is not null and left_at is null;
create index memberships_principal_id_idx on memberships (principal_id);
create index memberships_controller_idx on memberships (controller_principal_id);

-- Database-level mirror of engine ownership. Rewritten in the same transaction as the event.
create table holdings (
  game_id uuid not null references games (id) on delete cascade,
  seat_id text not null,
  gift_id text not null,
  primary key (game_id, seat_id),
  unique (game_id, gift_id)
);

-- Sensitive gift fields live apart from game state and are never projected before reveal.
-- Retention: rows are deleted 30 days after games.finished_at (see docs/persistence.md).
create table gift_private (
  game_id uuid not null references games (id) on delete cascade,
  seat_id text not null,
  gift_id text not null,
  title text not null check (char_length(title) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  source_url text check (source_url is null or char_length(source_url) <= 500),
  private_note text check (private_note is null or char_length(private_note) <= 500),
  buyer_principal_id uuid references principals (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (game_id, seat_id),
  unique (game_id, gift_id)
);

-- Idempotent command results, scoped to actor + session + key. Retries return the stored result.
create table decisions (
  game_id uuid not null references games (id) on delete cascade,
  principal_id uuid not null references principals (id) on delete cascade,
  session_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 64),
  command_type text not null,
  accepted boolean not null,
  result jsonb not null,
  version_before bigint not null,
  version_after bigint not null,
  created_at timestamptz not null default now(),
  primary key (game_id, principal_id, session_id, idempotency_key)
);

-- Operational events: restarts, timer reschedules, resyncs. Never contain secrets.
create table recovery_events (
  id bigint generated always as identity primary key,
  game_id uuid references games (id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index recovery_events_game_id_idx on recovery_events (game_id);

-- Durable timers: at most one pending timer per game; fired exactly once.
create table timers (
  game_id uuid primary key references games (id) on delete cascade,
  kind text not null,
  turn bigint not null,
  due_at timestamptz not null,
  fired_at timestamptz
);
create index timers_due_idx on timers (due_at) where fired_at is null;
