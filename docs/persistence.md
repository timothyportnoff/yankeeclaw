# Persistence and recovery

PostgreSQL 17 via `postgres` (postgres.js). Plain SQL migrations in `db/migrations/`, applied once each by
`src/lib/server/db/migrate.ts` (tracked in `schema_migrations`). No ORM: the schema is small and the
engine already owns the types. All database code is under `src/lib/server` and never reaches the client.

## Model

- `games.state` is the latest engine snapshot; `games.version` is the optimistic lock.
- `game_events (game_id, version)` is the append-only log. Replaying it must equal the snapshot (tested).
- `holdings` mirrors ownership with `unique (game_id, gift_id)` and `primary key (game_id, seat_id)`, so the
  database itself rejects two seats holding one gift even if the engine had a bug.
- `decisions` stores every command result keyed by `(game, principal, session, idempotency_key)`. A retry
  returns the stored result and applies nothing.
- `gift_private` keeps titles, descriptions, URLs, notes and buyers apart from game state.
- `recovery_events` records restarts, timer reschedules and resyncs. `timers` holds at most one pending
  timer per game (used by phase 07).

## Commit path (`commitCommand`)

One transaction: `select … for update` the game → idempotency lookup → optional expected-version check →
`decide()` → insert events → `update games … where version = old` → rewrite holdings → insert decision.
Only events returned from a committed transaction are published.

## Recovery after restart

1. Load every game whose `status` is not terminal.
2. Rebuild from `game_events` (or trust the snapshot; both agree by test) and read `state.deadline`.
3. Reschedule the timer for `(game, turn)`; the `timers` row guarantees at-most-once firing.
4. Write a `recovery_events` row with the counts.

## Retention

- `gift_private` rows: delete 30 days after `games.finished_at`.
- `sessions`: delete 7 days after `expires_at` or `revoked_at`.
- `decisions`: delete with the game.
No job runs these yet; they are documented for phase 16.

## Testing

```sh
scripts/test-db.sh start                        # disposable postgres:17-alpine on 127.0.0.1:55432
DATABASE_URL_TEST=$(scripts/test-db.sh url) npm test
scripts/test-db.sh stop
```
Covered: fresh migration, idempotent migration, duplicate requests (same and different session),
four simultaneous moves, stale expected version, forged event version, duplicate holding, rollback,
restart rebuild from log.

## Not yet tested

- Restart with an actually due timer (phase 07 owns the scheduler).
- Retention jobs. Connection-pool exhaustion. Behaviour on a Postgres failover.
