# Hosting review (phase 16)

No deployment was performed. This is what an operator needs to run Secret Agent Santa safely.

## Process model

One Node process (`node build`, adapter-node) + PostgreSQL 17. On boot the process applies `db/migrations`
in order, recovers durable timers, and starts the in-process scheduler (1 s poll). Several app replicas would
each run a scheduler; timers are claimed in SQL so duplicates are harmless, but SSE fan-out is per process,
so run **one replica** unless you add a shared publish channel.

## Environment

See `.env.example`. Required: `DATABASE_URL`, `ORIGIN`. Behind a proxy set `ADDRESS_HEADER=x-forwarded-for`
and `XFF_DEPTH` to the number of trusted proxies, otherwise every visitor shares one rate-limit bucket.
`PUBLIC_BASE_URL` is only needed for hosted agents (sandboxes cannot reach loopback).

## Reverse proxy

- Terminate TLS; forward `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`.
- `/api/v1/games/*/stream` is Server-Sent Events: disable response buffering (`proxy_buffering off` in nginx,
  `flush_interval -1` in Caddy's reverse_proxy) and allow long idle connections (≥ 60 s; the server sends a
  comment every 25 s).
- Keep request bodies small (`client_max_body_size 64k`); the API rejects JSON over 16 KiB anyway.

## Security posture (verified in code and tests)

| Control | Where |
|---|---|
| Opaque session tokens, hashed at rest; cookie `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS | `auth/session.ts`, `api/v1/session` |
| Bearer tokens for agents only; single-use grants for invites and pairing; tokens never in URLs (invite tokens live in the URL fragment, which browsers do not send) | `auth/grants.ts`, `/invite` |
| Permission matrix checked on every action: membership, role, controller, state version, legality | `auth/authorize.ts`, `game-service.ts` |
| Audience projections; leak tests for contributors, seed, terms, preferences | `engine/projection.ts`, `projection.test.ts`, e2e `play.spec.ts` |
| CSRF origin check for cookie mutations; per-IP rate limits; bounded JSON bodies; strict schemas | `hooks.server.ts`, `api.ts` |
| CSP (`default-src 'self'`, nonce'd inline scripts, `frame-ancestors 'none'`), `nosniff`, `X-Frame-Options`, same-origin referrer | `vite.config.ts`, `hooks.server.ts` |
| Errors redacted to a message + id; database and provider errors never reach clients | `hooks.server.ts` `handleError`, `/api/v1/ready` |
| Agents: same move API as humans, revocable, sandboxed when hosted, deny-all egress policy | `docs/agents.md`, `docs/isolation.md` |
| Purchases: humans confirm by hand; no payment integration exists | `docs/fulfillment.md` |
| `npm audit --omit=dev`: 0 vulnerabilities (2026-12-18) | |

Known gaps: rate limiting is in-memory per process; no account recovery beyond the device cookie (by design:
no passwords, no e-mail); no audit log export UI (tables `recovery_events`, `wakes`, `decisions` hold it).

## Data

- Game state is an append-only event log plus a snapshot; nothing is deleted by the app.
- Private columns: `gift_private` (links, notes, buyer), `memberships.preferences`, `delegations.wake_token`.
- Backups: `scripts/backup.sh` writes `pg_dump` output to `../backups` (mode 600, 14 kept). Restore with
  `psql "$DATABASE_URL" < file`. Test restores on a disposable database only.
- Retention: no automatic deletion. A `DELETE FROM games WHERE created_at < now() - interval '90 days'`
  cascades to events, holdings, grants and delegations; run it by hand if you need it.

## Health

`GET /api/v1/health` liveness (always 200). `GET /api/v1/ready` readiness (503 until the database answers).
The Dockerfile's HEALTHCHECK uses `/ready`.

## Resource expectations

Idle: ~80 MB RSS. A 64-seat room produces at most 64 × 3 draft events plus offers; SSE holds one connection
per open tab (4 per principal max). Hosted agents add one OpenShell sandbox each (`--cpu 500m --memory 256Mi`).

## Containers

`Dockerfile` (multi-stage, non-root, Node 22) and `compose.yaml` (Postgres 17 + app bound to loopback) are
reference files. Neither was built or started during this review; image tags are unverified on this host.

## Checklist before going public

1. `../secrets/app.env` with `ORIGIN`, `DATABASE_URL`, proxy headers.
2. Reverse proxy with TLS and SSE buffering off.
3. `scripts/backup.sh` on a timer; test a restore.
4. Leave `AGENTS_EXTERNAL_ENABLED` and `HOSTED_AGENTS_ENABLED` at `false` until `scripts/openshell-verify.sh`
   and a real OpenClaw pairing have passed on that host.
5. Watch `/api/v1/ready` and the process log (`migrations applied`, `scheduler:` lines on boot).
