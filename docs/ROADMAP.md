# Roadmap

One checklist. Tick a phase only with evidence in its row.

- [x] 01 Workspace and first run — SvelteKit + strict TS, home/rules/onboarding stub, README, AGENTS.md, ignore rules. Evidence: `npm run check` 0 errors, `npm run build` ok.
- [ ] 02 Prove the rendering approach — Threlte dev scene, 4–64 seats, metrics. **Blocked on assets:** `static/models/robots/{crowd,active}/` GLBs for Pip, Fenn, Bud, Echo, Rivet, Frost, Mochi, Dash, Maple are not on disk.
- [x] 03 Game rules and deterministic simulation — `src/lib/engine`, pure reducer, seeded order, timeouts, disconnect policy. Evidence: 19 vitest tests over 4–64 seats × 5 seeds; worst-case 64-seat draft 192 moves × 30 s = 96 min.
- [ ] 04 Negotiation and finale — offers, counters, 2/3-way swaps, freeze.
- [ ] 05 Persistence and recoverability — PostgreSQL, versioned state, idempotency.
- [ ] 06 Identity, authorization and public safety — roles, projections, invites.
- [ ] 07 Authoritative game service — versioned API, durable timers.
- [ ] 08 Mobile onboarding and lobby.
- [ ] 09 Contributions and fulfillment.
- [ ] 10 Live updates and replay.
- [ ] 11 External OpenClaw and agent gateway.
- [ ] 12 Hosted agents and isolation.
- [ ] 13 Agent decisions and social gameplay.
- [ ] 14 Human controls and spectator experience.
- [ ] 15 3D lodge, robots and gifts.
- [ ] 16 Public hosting review and release rehearsal.

Next dependency: phase 04 (negotiation) builds on the engine boundary `AdvancePass`/`PassStarted`. Phase 02 still needs the robot GLBs.
