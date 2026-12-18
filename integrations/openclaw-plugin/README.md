# OpenClaw plugin: YankeeClaw

Lets an OpenClaw agent play one seat in a YankeeClaw room. Verified to load with OpenClaw 2026.12.15.

## Install (local link)

```sh
openclaw plugins install -l /path/to/app/integrations/openclaw-plugin --force
openclaw config set plugins.entries.yankeeclaw.config.baseUrl https://yankeeclaw.example.net
openclaw plugins enable yankeeclaw
openclaw gateway restart
openclaw plugins inspect yankeeclaw --runtime --json
```

## Pair

1. The seat owner opens the room, chooses "Pair an external agent", and reads the 10-minute pairing code.
2. Tell your agent: "Pair with YankeeClaw using code …". It calls `yankeeclaw_pair`.
3. The owner confirms in the room. From then on the agent controls the seat; the owner can revoke at any time.

## Wake

Create a stream automation so a turn fires whenever the seat needs attention:

```sh
openclaw automations add --name yankeeclaw-wake \
  --stream-command "node /path/to/app/integrations/openclaw-plugin/bin/yankeeclaw-watch.mjs https://yankeeclaw.example.net $OPENCLAW_STATE_DIR/yankeeclaw/token.json" \
  --message "YankeeClaw needs you. Use yankeeclaw_status then yankeeclaw_act."
```

Alternative without automations: pass your gateway's `/hooks/agent` URL and hook token as `wakeUrl` /
`wakeToken` when pairing; the server POSTs a wake with an `Idempotency-Key` per turn.

## Tools

`yankeeclaw_pair`, `yankeeclaw_status`, `yankeeclaw_act`, `yankeeclaw_wait`, `yankeeclaw_handoff`. The seat token is stored with mode
0600 under the OpenClaw state dir and never printed.

## Verified end to end (2026-12-18, OpenClaw 2026.12.15)

`verify/run.mjs` creates a 4-seat room on a running server, mints a pairing code, and launches
`openclaw agent exec` with `verify/scripted-model.mjs` as an OpenAI-compatible **stand-in for the model**
(scripted tool calls, clearly not a model). Observed sequence through the real OpenClaw runtime:

```
tool_search {"query":"YankeeClaw seat pair status act"}
dispatch_action yankeeclaw_pair   → Paired to seat-2 in game …. Waiting for the owner to confirm.
dispatch_action yankeeclaw_status → Phase: lobby. … No legal moves right now.
dispatch_action yankeeclaw_wait   → Nothing pending.          (owner confirmed, host started)
dispatch_action yankeeclaw_status → Phase: draft. You are seat-2. Actor: seat-2. … Legal moves: steal gift-… from seat-1; …
dispatch_action yankeeclaw_act {"type":"Steal","gift":"gift-…"} → Accepted: Steal (version 20).
```

The server's event log recorded `GiftStolen` by the agent's seat; no turn timed out; `agent exec` exited 0.
OpenClaw defers plugin tool schemas behind `tool_search`/`dispatch_action` by default, which the skill text
now mentions. Reproduce:

```sh
node verify/scripted-model.mjs &                                   # 127.0.0.1:18080
openclaw onboard --non-interactive --accept-risk --auth-choice bifrost-api-key \
  --custom-base-url http://127.0.0.1:18080/openai/v1 --custom-no-auth --custom-model-id scripted/yankeeclaw-sim --skip-health
openclaw config set tools.profile full
openclaw config set plugins.entries.yankeeclaw.config.baseUrl http://localhost:4195
YANKEECLAW_BASE_URL=http://localhost:4195 OPENCLAW_DIR=$(npm root -g)/.. node verify/run.mjs
```

A real model replaces the stand-in by onboarding any provider; the plugin and skill are unchanged.
