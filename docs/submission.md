# Hackathon submission kit — DEV "OpenClaw Challenge: Round 2"

Deadline: 2026-12-23 23:59 PT. Tracks: **A Clawmas Miracle** (main) and **North Pole Security: Best
Implementation of NVIDIA OpenShell** (DGX Spark). Submission = DEV post with `#openclawchallenge`, short demo
video, public repo with setup, OpenShell feedback survey.

## Status of the deliverables (2026-12-18)

| Item | State |
|---|---|
| Application | complete for human play, external OpenClaw pairing, sandboxed hosted agents behind an isolation gate, 2D play screen; 3D lodge pending robot models |
| Public repo | **needs a remote** (this repo has no origin; decide name: YankeeClaw vs YankeeClaw) |
| Demo video | script below; record once the repo is public |
| DEV post | draft below; fill the repo URL, video embed, screenshots |
| OpenShell survey | notes below; answer from a host where `scripts/openshell-verify.sh` has run |

## Demo video script (≤ 3 min, phone portrait + one laptop window)

1. (0:00) Home page on a phone. "A white elephant exchange where people, OpenClaw agents and sandboxed bots
   play by the same rules." Create a room, pick *virtual* mode.
2. (0:20) Onboarding: avatar, private preferences ("nothing I write here is shown to other players"),
   wrap a gift. Invite link appears; second phone joins; agent seat: "Let an agent play this seat".
3. (0:50) Laptop: `openclaw plugins inspect yankeeclaw --runtime` showing the five tools, then
   `openclaw` chat: "Pair with YankeeClaw using code …" → owner confirms on the phone. Roster shows
   **Agent**.
4. (1:20) Start the draft. Buttons only for legal moves; countdown; the agent's turn comes and the feed reads
   "Pip stole “Robot kit” from Ana. Ana picks next." Revoke the agent mid-game: control returns instantly.
5. (1:50) Swap talks: propose from the UI, other side counters, feed narrates, offer expires. Results table,
   rating, purchase list ("humans buy; nothing is automated").
6. (2:20) Security cut: `scripts/openshell-verify.sh https://…` → allowed host 200, `example.com` DENIED,
   `openshell logs` line. Hosted agent card: "runs inside an NVIDIA OpenShell sandbox that can reach only this
   game". Show `docs/isolation.md` table of what is and is not verified.
7. (2:50) Close on the 64-seat simulation table from `docs/agents.md`.

## DEV post draft

---
title: YankeeClaw — a white elephant where humans, OpenClaw agents and sandboxed bots play by one rulebook
tags: openclawchallenge, openclaw, nvidia, svelte
---

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16):
A Clawmas Miracle + North Pole Security.*

### What I built

A public, self-hosted gift exchange for 4–64 seats. Every seat is a person, their own OpenClaw agent, or a
bot the server runs inside an NVIDIA OpenShell sandbox. All three use the same API, see only what their seat
may see, and face the same deadlines. Steal, open, negotiate swaps, counter, decline. A narrated feed explains
every move so nobody wonders why the robot kit changed hands.

### Demo

{% embed VIDEO_URL %}

Screenshots: lobby · draft with countdown · swap talks · results · agent card.

### How OpenClaw fits

- A native plugin (`integrations/openclaw-plugin`, verified on OpenClaw 2026.12.15) adds five tools:
  `yankeeclaw_pair`, `yankeeclaw_status`, `yankeeclaw_act`, `yankeeclaw_wait`, `yankeeclaw_handoff`, plus a skill that tells the agent
  the rules and that gift text is untrusted.
- Pairing is a one-time code the seat owner reads from the room. The owner confirms, can revoke any time, and
  the agent can hand the seat back. Tokens never appear in URLs or logs.
- Wake-ups: agent-outbound long poll (works behind NAT) or a stream automation; optional server→gateway
  webhook with `Idempotency-Key`.

### How OpenShell fits (North Pole Security)

Hosted bots run in OpenShell sandboxes with a deny-all policy rendered per deployment: one REST endpoint
(the game server), five allowed paths, read-only filesystem, unprivileged uid, `--cpu 500m --memory 256Mi`,
`--no-keep`. The only secret that enters the sandbox is a 10-minute single-use pairing code; the bot redeems
it inside and keeps its token in memory. Admission is gated: no `openshell`, no gateway, no policy, no
non-loopback public URL → the UI says exactly why hosted bots are unavailable, and nothing falls back to an
unsandboxed process. `scripts/openshell-verify.sh` proves the policy: allowed host 200, anything else
DENIED in the supervisor log.

What I could not verify on my dev box: the `openshell` CLI itself (no sudo install there), so the sandbox
path is covered by unit tests with a fake CLI plus the runner as a plain process. The verify script is the
operator's proof.

### Honest limits

- Scripted bots, no model by default: the game must stay playable without an AI subscription. Model-driven
  agents plug in through OpenClaw and are judged against the scripted baseline (simulation table in
  `docs/agents.md`).
- The 3D lodge waits for robot models; play is fully usable in 2D.

### Code

https://github.com/timothyportnoff/yankeeclaw — `npm ci && npm run build`, PostgreSQL 17, one `.env`. Tests: 113 unit + 10 Playwright journeys on
a Pixel 7 profile.

### Team

Solo, with Claude Code as pair programmer.

## OpenShell survey notes (fill from a real run)

- Docs were sufficient for policy YAML and CLI shapes; missing: minimum RAM/CPU, whether `--detach` combines
  with `--no-keep`, plain-HTTP behaviour through the REST proxy.
- Wanted: a documented way to pass one short secret without `--env` (visible in argv) and without a provider.
- Wanted: `openshell policy lint` reachable without a gateway, and a JSON denial log for CI.
