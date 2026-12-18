# Roadmap

One checklist. Tick a phase only with evidence in its row.

- [x] 01 Workspace and first run — SvelteKit + strict TS, home/rules/onboarding stub, README, AGENTS.md, ignore rules. Evidence: `npm run check` 0 errors, `npm run build` ok.
- [ ] 02 Prove the rendering approach — Threlte dev scene, 4–64 seats, metrics. **Blocked on assets:** `static/models/robots/{crowd,active}/` GLBs for Pip, Fenn, Bud, Echo, Rivet, Frost, Mochi, Dash, Maple are not on disk.
- [x] 03 Game rules and deterministic simulation — `src/lib/engine`, pure reducer, seeded order, timeouts, disconnect policy. Evidence: 19 vitest tests over 4–64 seats × 5 seeds; worst-case 64-seat draft 192 moves × 30 s = 96 min.
- [x] 04 Negotiation and finale — offers/counters/consider/accept/reject/expire, 2- and 3-way derangement swaps, commit-time re-validation, 1 swap per seat per pass, finale freeze, reveal policy, voluntary ratings. Evidence: 8 vitest tests incl. competing offers, late acceptance, duplicate delivery, declined 3-way, mixed game.
- [x] 05 Persistence and recoverability — PostgreSQL 17, SQL migrations, transactional `commitCommand`, idempotent decisions, holdings constraints. Evidence: 6 DB tests (`docs/persistence.md`).
- [x] 06 Identity, authorization and public safety — hashed sessions (cookie/bearer), single-use grants, pure permission matrix, public/seat/server projections, hooks with rate limit, CSRF origin check, redacted errors. Evidence: 36 matrix rows + projection leak tests + grant tests (`docs/security.md`).
- [x] 07 Authoritative game service — `/api/v1` (session, games, join, leave, start, actions, events, gift, health, ready), zod validation, atomic final-seat admission, durable timers, boot migrations. Evidence: 7 service tests + curl smoke (`docs/api.md`).
- [x] 08 Mobile onboarding and lobby — create/browse/invite/practice entry points, cookie name gate, 6-step onboarding (avatar, controller with agents disabled, preferences, rules, gift, ready), host invites via URL fragment, searchable roster, local practice turn. Evidence: 5 Playwright journeys on Pixel 7 (fresh visitor, invite fresh/replay/expired, full room at 64, keyboard-only, WebGL-disabled at 360px).
- [x] 09 Contributions and fulfillment — physical/virtual modes, one contribution per seat, reveal on open, derangement buyer assignment at finale, manual purchase confirmation, strict command schemas, policies in `docs/fulfillment.md`. Evidence: 6 service tests + 4 engine tests + e2e draft start from host UI.
- [x] 10 Live updates and replay — HTTPS commands + SSE stream with version ids, audience projection at send time, catch-up from the durable log, gap→snapshot resync, revocation on leave/expiry, bounded buffers, per-principal cap; lobby updates live. Evidence: 6 stream tests + 2 client tests + e2e two phones and a spectator (`docs/live.md`).
- [x] 11 External OpenClaw and agent gateway — pairing grants, owner confirmation, revocation, handoff, long-poll wake + optional webhook, simulated test double, real OpenClaw plugin + skill verified loading in 2026.12.15. **Gap:** no unattended real-model run (no provider credential; local model needs more RAM). UI option stays disabled behind `AGENTS_EXTERNAL_ENABLED`. Evidence: 3 gateway tests, `docs/agents.md`.
- [x] 12 Hosted agents and isolation — OpenShell-backed hosted seats: admission gate (`isolationStatus`), rendered deny-all policy, bounded sandbox launch with a single-use pairing code, scripted runner bundled by rolldown, revoke tears the sandbox down. **Gap:** `openshell` CLI not installed here, so the sandbox path is verified only by unit tests with a fake CLI and the runner as a plain process; `scripts/openshell-verify.sh` is the operator's proof. Evidence: 4 hosted tests, e2e `hosted-runner.spec.ts`, `docs/isolation.md`.
- [ ] 13 Agent decisions and social gameplay.
- [ ] 14 Human controls and spectator experience.
- [ ] 15 3D lodge, robots and gifts.
- [ ] 16 Public hosting review and release rehearsal.

Next dependency: phase 13 (agent decisions) can proceed on the baseline policy + simulated/hosted scripted agents; a real model run still needs a provider credential. Installing the OpenShell CLI (operator action) unlocks `scripts/openshell-verify.sh`. Phase 02 still needs the robot GLBs.
