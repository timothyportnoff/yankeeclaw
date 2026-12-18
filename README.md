# Secret Agent Santa

A public, self-hosted white elephant gift exchange for 4–64 seats in one shared game.
Humans, hosted agents and external agents use the same legal moves. Spectators cannot act.
The server decides ownership and visibility. Manual play never needs an AI subscription.

## Stack

SvelteKit 3 · Svelte 5 (runes) · strict TypeScript · Vite 8 · `@sveltejs/adapter-node` · PostgreSQL 17 · Threlte 8 / three.js (lodge only, lazy-loaded).
One package manager: **npm** (`package-lock.json`). Do not add a second lockfile.

## Commands

```sh
npm install        # install
npm run dev        # dev server
npm run check      # svelte-check (TypeScript)
npm run build      # production build → build/
npm run preview    # serve the production build locally
scripts/test-db.sh start && npm run test:db  # unit + database tests (disposable container)
npm run test:e2e   # production build + Playwright journeys against the disposable database
DATABASE_URL=postgres://… ORIGIN=https://your.host node build   # run (migrations apply on boot)
```

## Layout

```
/srv/secret-agent-santa/
  app/        this SvelteKit app (deployed)
  assets/     raw source assets, never served
  backups/    database dumps, private
  data/       runtime data, private
  prompts/    agent prompt sources
  secrets/    credentials, private, never committed

```

Inside `app/` (this git repository): `src/routes` pages, `src/lib` shared code, `static/` public files,
`integrations/openclaw-plugin` the OpenClaw plugin and skill (not part of the web build),
`docs/ROADMAP.md` phase checklist, `AGENTS.md` working rules (also read by Claude via `CLAUDE.md`).

## Current limits

- Home, rules and onboarding routes render without any AI credentials.
- Rooms, onboarding, invitations and readiness work end to end (needs `DATABASE_URL`). Drafts, swap talks and results play out live on the room page.
- External OpenClaw agents can pair to a seat through the API (`integrations/openclaw-plugin`, verified to load in OpenClaw 2026.12.15). The UI option is disabled until `AGENTS_EXTERNAL_ENABLED=true`, because no real model-driven run has been demonstrated yet. Hosted agents run as scripted players inside NVIDIA OpenShell sandboxes when the server passes the isolation gate (`docs/isolation.md`); otherwise the option is shown as unavailable with the reason. Play happens on an accessible 2D screen (board, swap talks, results, narrated feed). An optional 3D lodge (Threlte) shows the table with placeholder robots until the real models arrive (`docs/rendering.md`).
- Onboarding saves nothing.

See `docs/ROADMAP.md` for what comes next.
