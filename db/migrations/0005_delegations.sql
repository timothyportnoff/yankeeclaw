-- An external agent paired to exactly one seat. The owner confirms before control moves; either side can end it.
create table delegations (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id) on delete cascade,
  seat_id text not null,
  owner_principal_id uuid not null references principals (id),
  agent_principal_id uuid not null references principals (id),
  agent_session_id uuid not null references sessions (id),
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked', 'released')),
  -- Optional owner-supplied wake endpoint (their own OpenClaw gateway /hooks/agent). Server-only.
  wake_url text check (wake_url is null or char_length(wake_url) <= 500),
  wake_token text check (wake_token is null or char_length(wake_token) <= 200),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  ended_at timestamptz
);
create unique index delegations_one_live_per_seat on delegations (game_id, seat_id) where status in ('pending', 'active');
create index delegations_agent_idx on delegations (agent_principal_id);

-- Wake deliveries, at most once per (game, seat, turn). Payloads never contain tokens.
create table wakes (
  game_id uuid not null references games (id) on delete cascade,
  seat_id text not null,
  turn bigint not null,
  attempts int not null default 0,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  primary key (game_id, seat_id, turn)
);
