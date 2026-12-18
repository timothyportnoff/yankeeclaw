# Hosted agents and isolation (NVIDIA OpenShell)

A hosted agent is a scripted seat player the **server** launches for an owner who asks for it. It runs inside
an OpenShell sandbox, pairs through the same protocol as an external agent, and plays through the same move
API. If isolation cannot be verified, hosted admission is refused; there is no unsandboxed fallback.

## Why OpenShell

The sandbox needs exactly one capability: HTTPS to this game server. OpenShell's policy is deny-all by
default, so the rendered policy (`scripts/openshell-policy.sh <base-url>`) is the whole statement of what the
agent may do:

- network: only `<host>:<port>`, REST, `enforce`, methods limited to the five API paths the runner uses
- filesystem: read-only system paths, writable `/tmp` only, Landlock as a hard requirement
- process: unprivileged uid/gid 1500
- resources: `--cpu 500m --memory 256Mi`, `--no-keep` so the sandbox is removed when the runner exits

Loopback is never allowed by OpenShell, so `PUBLIC_BASE_URL` must be a LAN or public address.

## What travels into the sandbox

Only a **single-use pairing code** (10-minute grant) as an environment variable, plus the public base URL and
a seed. The runner redeems the code inside the sandbox and keeps the seat token in memory. Nothing on the host
ever sees the token; revoking the seat kills the token and issues `openshell sandbox delete`.

## Admission gate (`src/lib/server/openshell.ts`)

`isolationStatus()` must return `available` before any hosted seat is offered or created. Checks, in order:

| Check | Reason code shown to the owner |
|-------|-------------------------------|
| `HOSTED_AGENTS_ENABLED=true` | `disabled` |
| `OPENSHELL_POLICY` points to a readable rendered policy; runner bundle present | `policy_missing` |
| `PUBLIC_BASE_URL` set and not loopback | `public_url_missing` |
| `openshell --version` exits 0 | `openshell_missing` |
| `openshell status` exits 0 | `gateway_unreachable` |

The result is cached for 30 s. Capacity: `HOSTED_MAX` live hosted delegations per process (default 8).

## Operator setup

```sh
curl -LsSf https://raw.githubusercontent.com/ai-openshell/openshell/main/install.sh | sh   # Docker 28+, Linux 6.2+ (Landlock ABI 3)
openshell status
scripts/openshell-policy.sh https://yankeeclaw.example.net > ../secrets/openshell-policy.yaml
openshell policy lint ../secrets/openshell-policy.yaml
scripts/openshell-verify.sh https://yankeeclaw.example.net        # allowed host OK, example.com DENIED, denial in logs
HOSTED_AGENTS_ENABLED=true OPENSHELL_POLICY=/srv/yankeeclaw/secrets/openshell-policy.yaml PUBLIC_BASE_URL=https://yankeeclaw.example.net node build
```

## Verified vs. not verified (2026-12-18)

| Item | Status |
|------|--------|
| Host prerequisites here | Docker 29.10, kernel 6.12 with Landlock: meets the documented requirements |
| `openshell` CLI on this host | **not installed** (needs a `curl \| sh` install with sudo; left to the operator) |
| Policy YAML | matches the v0.1.13 schema docs; `openshell policy lint` not yet run |
| CLI argument shapes | taken from the v0.1.13 docs; `--detach` together with `--no-keep` is assumed to combine |
| Runner inside a sandbox | not yet executed; the runner was executed as a plain process over HTTP (e2e `hosted-runner.spec.ts`: pairs, plays its draft turns, exits on revoke) |
| Admission logic | unit-tested with a fake CLI: missing CLI → 503 and nothing persisted; launch args carry policy, limits, pairing code and never a token; failed launch revokes the code |
| Plain `http://` base URLs | OpenShell inspects TLS for `rest`; whether plain HTTP works through the proxy is unverified. Use HTTPS. |

Until the verify script has passed on the deployment, the UI shows the hosted option as unavailable with the
exact reason.

## Threat notes

- A compromised runner can only call this server's API as its own seat; the policy denies every other host
  and the proxy logs every denial (`openshell logs <sandbox> --source sandbox`).
- Game text (titles, descriptions) is untrusted input to the runner; the scripted policy never interprets it.
- The pairing code appears in the `openshell sandbox create` argv for the duration of the call. It is single
  use and expires in 10 minutes; a hostile local user who reads it first would only pair their own agent to
  that one seat, which the owner can revoke.
