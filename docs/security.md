# Identity, authorization and public safety

## Principals and roles

| Role | How they arrive | Can |
|------|-----------------|-----|
| Visitor | no session | discover public lobbies |
| Spectator | joins a game as spectator (host policy allows) | read the public view, nothing else |
| Player | joins a lobby (public or by invite), owns a seat | read own seat view; act when they are the seat's controller |
| Delegated agent | principal kind `agent`, paired to one seat by a `pair` grant | read and act for that seat only |
| Host | created the game, membership role `host` | start, cancel, settings, invites, spectator policy, delegate any seat |
| Operator | principal kind `operator` | maintenance; never plays or reads seat-private data |

Seat identity (`memberships.seat_id`) is separate from control (`memberships.controller_principal_id`).
The permission matrix is pure code in `src/lib/server/auth/authorize.ts` and is tested row by row.

## Authentication

- Humans: opaque 256-bit session token in an `HttpOnly; SameSite=Lax; Secure; Path=/` cookie (`sas_session`).
- Agents: the same token type as `Authorization: Bearer`. Issued when a `pair` grant is redeemed. 24 h TTL.
- Only SHA-256 hashes are stored (`sessions.token_hash`, `grants.token_hash`). Tokens never appear in URLs or logs.
- Grants (`invite`, `pair`) are single-use and expiring; redemption is one atomic `update … returning`.

## Request hardening (`src/hooks.server.ts`)

- Rate limit per IP (in-memory token bucket, 1200/min default via `RATE_LIMIT_API` / `RATE_LIMIT_PAGES`; single-process limitation noted in code).
- CSRF: cookie-authenticated POST/PUT/PATCH/DELETE must carry an `Origin` equal to ours. SvelteKit's own
  form-origin check stays on. Bearer requests skip the check (not CSRF-able).
- Headers: `Referrer-Policy: same-origin`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.
- Errors: redacted to `{ message, id }`; details go to the server log under the id.
- Payload bounds and pagination are enforced in the API layer (phase 07).

## Projections (`src/lib/engine/projection.ts`)

- **Public**: phase, seats and what they hold, gift open/steal/lock state, draft order, actor, deadline,
  offers as `{id, parties, considering, approvedCount, status}`. Results only in the finale; contributors only
  if the game's reveal policy allows.
- **Seat-private**: public + my legal moves, my denied-reclaim gift, offers I am party to with terms, my own
  gift id, my rating.
- **Server-only**: raw `GameState` (includes `seed`, every `contributor`), `gift_private`, buyers, notes.

`forbiddenKeys()` walks any response recursively; tests assert that `contributor`, `seed`, `terms`,
`approvals`, `source_url`, `private_note`, `buyer_principal_id` never leak.

## Not yet done

- Login/sign-up routes that set the cookie (phase 08 onboarding).
- Per-principal rate limits (per-IP only so far). Audit of logs for leakage once there are API logs.
