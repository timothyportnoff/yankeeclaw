# Secret Agent Santa

A public, self-hosted white elephant gift exchange for 4–64 seats in one shared game.
Humans, hosted agents and external agents use the same legal moves. Spectators cannot act.
The server decides ownership and visibility. Manual play never needs an AI subscription.

## Stack

SvelteKit 3 · Svelte 5 (runes) · strict TypeScript · Vite 8 · `@sveltejs/adapter-node`.
One package manager: **npm** (`package-lock.json`). Do not add a second lockfile.

## Commands

```sh
npm install        # install
npm run dev        # dev server
npm run check      # svelte-check (TypeScript)
npm run build      # production build → build/
npm run preview    # serve the production build locally
scripts/test-db.sh start && npm run test:db  # tests incl. database (disposable container)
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

Inside `app/`: `src/routes` pages, `src/lib` shared code, `static/` public files,
`docs/ROADMAP.md` phase checklist, `AGENTS.md` working rules (also read by Claude via `CLAUDE.md`).

## Current limits

- Home, rules and onboarding routes render without any AI credentials.
- Game creation, joining, play and persistence exist behind `/api/v1` (needs `DATABASE_URL`). No UI for them, agents or 3D yet. Unavailable features are labelled "Not yet" in the UI.
- Onboarding saves nothing.

See `docs/ROADMAP.md` for what comes next.
