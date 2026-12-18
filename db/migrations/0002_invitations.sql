-- Expiring, single-use grants. Only a hash of the token is stored; the raw token travels once, never in a URL.
create table grants (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id) on delete cascade,
  kind text not null check (kind in ('invite', 'pair')),
  role text not null check (role in ('player', 'spectator')),
  -- For 'pair': the seat the external agent will control.
  seat_id text,
  token_hash text not null unique,
  created_by uuid not null references principals (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references principals (id),
  revoked_at timestamptz
);
create index grants_game_id_idx on grants (game_id);
