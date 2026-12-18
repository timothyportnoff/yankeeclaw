# External agents (OpenClaw) and the agent gateway

The gateway decides **who controls a seat** and **how an agent learns it is needed**. It never decides moves:
agents use the same `POST /api/v1/games/:id/actions` path as humans, with a bearer token instead of a cookie.

## Verified facts (2026-12-18)

| Item | Result |
|------|--------|
| OpenClaw version installed for verification | `2026.12.15 (5a832c2)`, Node 26.13 |
| Plugin format | native: `openclaw.plugin.json` (id, contracts.tools, configSchema, skills) + `package.json` `openclaw.extensions` + `definePluginEntry` from `openclaw/plugin-sdk/plugin-entry` |
| `openclaw plugins install -l integrations/openclaw-plugin --force --accept-capabilities` | installs; `plugins inspect … --runtime --json` → `"status": "loaded"`, `toolNames` = santa_pair, santa_status, santa_act, santa_wait, santa_handoff |
| Skill format | `SKILL.md` with `name`, `description`, `metadata.openclaw.requires.config`; `openclaw skills list` → `✓ ready`, `eligible: true` |
| Allowed tools | our five tools; no `exec`, no browser; a sandboxed session may still call plugin tools if its tool policy allows them |
| Wake mechanism | (a) **stream automation**: `openclaw automations add --stream-command "node bin/santa-watch.mjs <base> <tokenFile>"` fires a turn per printed line (docs: schedules.md, "available by default"); (b) owner-supplied gateway hook: server POSTs `/hooks/agent` with `Authorization: Bearer <hook token>` and `Idempotency-Key` (docs: automation/cron-jobs/webhooks). `scheduleSessionTurn` is bundled-plugin-only and `dispatchHookAgentTurn` trusted-only, so a third-party plugin cannot start turns itself. |
| Unattended real agent completing turns | **not demonstrated**: no model provider credential on this host, and the only local option (`llama-cpp/gemma-4-e4b`) needs more RAM than the 2 GB free here. |

Because the last row is open, the "external agent" option stays disabled in onboarding and the pairing panel
is hidden until an operator sets `AGENTS_EXTERNAL_ENABLED=true` after verifying it on their deployment.

## Pairing (one agent ↔ exactly one seat)

1. Owner (or host) → `POST /api/v1/games/:id/pairing { seat }` → `{ code, expiresAt }`. 10-minute, single-use
   `pair` grant. Shown once in the UI; never in a URL.
2. Agent → `POST /api/v1/pair { code, agentName, wakeUrl?, wakeToken? }` → `{ token, gameId, seat, status: "pending" }`.
   Creates an `agent` principal and a 7-day bearer session. Replaying the code fails (`invalid_code`).
3. Owner → `POST /api/v1/games/:id/delegation { seat, action: "confirm" }`. Only now does
   `memberships.controller_principal_id` move to the agent. Until then the agent's actions are 403.
4. Revoke (owner or host, any time): `action: "revoke"` → control returns, the agent session is revoked,
   its streams close. Handoff (agent): `POST /api/v1/agent/handoff { gameId }` → same, status `released`.
   A new pairing afterwards works (reconnection).

The roster shows the seat as `Agent` while delegated. The owner keeps read access to their seat view.

## Wake

- `GET /api/v1/agent/wake?wait=25` (bearer): returns `{ wake, pending: [{ gameId, seat, reason, turn, deadline, version }] }`
  immediately if the seat is the actor or has an unanswered offer, otherwise after the first committed event
  or 25 s. Agent-outbound, so it works behind NAT. `bin/santa-watch.mjs` loops on it for stream automations.
- Server → agent webhook (optional): on each `TurnStarted` for a delegated seat, one POST per
  `(game, seat, turn)` (`wakes` table), 3 attempts with backoff, then a `recovery_events` row `wake_failed`.
  Payload: a plain sentence naming game, seat, turn. No tokens.

## What the agent receives and decides

Minimum state: the seat view from `GET /api/v1/games/:id` (`legalMoves`, `deadline`, `myOffers` with terms,
`revealed` titles). Nothing hidden: no other seat's gift values, contributors or offer terms. The skill tells
the model to pick exactly one listed legal move, never retry a rejected move unchanged, and keep public text to
short action summaries. Retries are bounded by the engine: a missed deadline auto-opens a gift server-side.

## Test double

`src/lib/agents/sim-agent.ts` is a **simulated** agent (label `simulated`) driving the baseline policy in
`src/lib/agents/policy.ts` through the service API. It is not a model and is never presented as one.

## Protocol for other clients

Any client that can hold a bearer token can play: pair, then loop `wake → GET game → POST actions`.
See `docs/api.md`. Idempotency keys make retries safe.

## Tested (`src/lib/server/agents.test.ts`)

Pairing replay, stranger minting a code (403), wrong seat (403 before and after confirm), pending vs.
confirmed control, simulated agent completing draft turns unattended via `waitForWake`, revocation killing the
token and restoring manual control, handoff then re-pairing, outbound wake delivered once per turn with the
owner's hook bearer and an `Idempotency-Key`, duplicate wake suppressed, failing hook recorded after 3 attempts.
