-- Hosted (server-launched, sandboxed) agents reuse the pairing protocol. A hosted pair grant auto-confirms,
-- because the seat owner asked for the hosted agent themselves. The sandbox name lets revocation tear it down.
alter table grants add column hosted boolean not null default false;
alter table grants add column sandbox text check (sandbox is null or char_length(sandbox) <= 120);
alter table delegations add column kind text not null default 'external' check (kind in ('external', 'hosted'));
alter table delegations add column sandbox text check (sandbox is null or char_length(sandbox) <= 120);
