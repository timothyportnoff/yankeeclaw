# API v1

Base path `/api/v1`. JSON in and out. Bodies are capped at 16 KiB; lists at 50 items. Humans authenticate
with the `sas_session` cookie, agents with `Authorization: Bearer <token>`. Cookie-authenticated mutations
must send an `Origin` header equal to the site origin. Errors are `{ "error": "<code>", "message"?: string }`
and never contain stack traces, SQL or tokens. All ids below are synthetic.

| Method | Path | Who | Purpose |
|--------|------|-----|---------|
| GET | `/health` | anyone | liveness `{ "ok": true }` |
| GET | `/ready` | anyone | readiness `{ "ready": true }` or 503 `{ "ready": false }` |
| POST | `/session` | anyone | `{ "displayName": "Host" }` → 201 `{ "principal": { "id", "kind": "human", "displayName" } }`, sets cookie |
| GET | `/session` | anyone | `{ "principal": …\|null, "via": "cookie"\|"bearer"\|"none" }` |
| DELETE | `/session` | signed in | revoke, clear cookie |
| GET | `/games?limit=20&cursor=<iso>` | anyone | public lobbies: `{ "games": [ { id, name, phase, seats, maxSeats, spectatorsAllowed, createdAt } ], "nextCursor" }` |
| POST | `/games` | human | `{ "name", "visibility"?: "public"\|"unlisted", "spectatorsAllowed"?, "limits"? }` → 201 `{ "id", "seat": "seat-1" }` |
| GET | `/games/:id` | member, or anyone if public+spectators | `{ id, name, visibility, spectatorsAllowed, role, isHost, mySeats, view }`; `view` is the seat view when you control exactly one seat, else the public view |
| POST | `/games/:id/join` | human | `{ "role"?: "player"\|"spectator", "invite"?: "<token>" }` → `{ "seat": "seat-2"\|null, "role" }`; 409 `full` at 64 |
| POST | `/games/:id/leave` | member | lobby: seat removed; in play: seat disconnected and left to timeouts |
| POST | `/games/:id/start` | host | `{ "version" }`; 409 `seat_count` / `missing_gift` / `not_ready` with offending seats in `message` |
| POST | `/games/:id/actions` | controller of the seat | see below; 200 on accept, 409 on engine rejection |
| GET | `/games/:id/events?after=0` | as for GET game | `{ "events": [ { "version", "event" } ] }` filtered for your audience, ≤ 500 |
| GET | `/games/:id/gift?seat=seat-1` | seat owner/controller | your own gift's private details |

## Actions

```json
{ "idempotencyKey": "k-7f3a", "expectedVersion": 12, "command": { "type": "Open", "seat": "seat-1", "gift": "gift-448xoh" } }
```

Command types: `Open`, `Steal`, `Propose {offer, terms}`, `Counter {offer, newOffer, terms}`, `Consider`, `Accept`,
`Reject`, `Rate {rating 1–5}`, `Ready {ready}`, `SubmitGift {value, title, description?, sourceUrl?, privateNote?}`,
`Cancel {reason}` (host). `seat` must be a seat you currently control; the server never trusts it blindly.
The same key from the same session returns the stored result with `"replayed": true`. `expectedVersion`
mismatch returns `{ "ok": false, "rejection": { "reason": "stale" } }`.

Accepted response (tested):
```json
{ "ok": true, "version": 2, "replayed": false, "events": [ { "type": "GiftSubmitted", "seat": "seat-1", "gift": "gift-448xoh", "value": { "amountMinor": 2000, "currency": "USD" } } ] }
```
The same event seen by another seat is `{ "type": "GiftSubmitted", "seat": "seat-1" }`.

Rejected response:
```json
{ "ok": false, "version": 2, "replayed": false, "rejection": { "type": "Rejected", "command": "Open", "reason": "not_your_turn" } }
```

## Legal moves and deadlines

The seat view carries `legalMoves` (`{type:"open", gift}` / `{type:"steal", gift, from}`), `deadline` (epoch ms),
`actor`, `turn`, `negotiationPass`, and `myOffers` with terms. Public views carry offers without terms.

## Timers

One durable row per game in `timers`. The in-process scheduler polls every second, claims due rows with a
single `update … returning` (at most once), and submits `Timeout {turn}` or `AdvancePass` as the system
actor through the same command path. On boot the server applies pending migrations, counts pending timers,
and logs a `recovery_events` row. Durable rows survive restarts; nothing is rebuilt from memory.

## Tested

`src/lib/server/game-service.test.ts`: complete 4-seat session (draft → negotiation → finale with timers),
two concurrent games, 5 simultaneous joins at 63 seats (exactly one admitted, 64 cap held), invitations,
invalid payloads (bad JSON, unknown type, out-of-range rating, oversized body), replayed commands, stale
versions, expired turn timer firing once, mid-game leave. HTTP smoke run with curl against the built server.
