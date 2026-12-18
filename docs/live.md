# Live updates and replay

## Transport decision

Commands go over HTTPS (`POST /api/v1/games/:id/actions`). Updates come back over **Server-Sent Events**
(`GET /api/v1/games/:id/stream`). Reasons, verified against this deployment:

- `@sveltejs/adapter-node` streams a `ReadableStream` response body natively; no custom server is needed.
- SSE is plain HTTP/1.1 or HTTP/2, so Caddy and Cloudflare Tunnel pass it without an upgrade path, which
  WebSockets would require and which SvelteKit routes do not handle on their own.
- Traffic is one-way after a command. The command path already returns the caller's own result.
- Browsers reconnect `EventSource` automatically and send `Last-Event-ID`.

WebSockets stay an option if two-way traffic (voice, cursors) ever warrants a sidecar.

## Protocol

- Each event frame: `id: <version>`, `event: game`, `data: { version, event }`. Ids are state versions,
  contiguous per game. The client applies in order, ignores duplicates, and on a gap reloads a snapshot
  (`GET /api/v1/games/:id`), which carries `view.version`.
- `event: ready { version }` ends catch-up. `event: closed { reason }` means access was revoked.
- `: ping` every 15 s keeps proxies from idling the connection.
- Every frame is projected for the audience of the stream (seat or public) at send time. Another seat's offer
  terms, gift values and contributors never appear; a spectator stream is identical to the public view.

## Bounds

- Per IP: 1200 API requests/min by default (`RATE_LIMIT_API`); a party behind one router shares it.
- Per principal per game: 4 streams. More → 429 `too_many_streams`.
- Per stream: 200 buffered events. A slower client is disconnected with `closed` and resyncs from a snapshot.
- Authorization is checked before the stream opens and re-checked every 60 s (session validity and
  membership). Leaving a game closes that principal's streams immediately.

## Replay

`GET /api/v1/games/:id/events?after=N` returns the audience-safe log (≤ 500 per call). A replay viewer plays
it locally; pausing affects only that viewer because the server is never involved in playback.

## Tested

- `src/lib/client/live.test.ts`: in-order, duplicate, older, gap and out-of-order convergence.
- `src/lib/server/live.test.ts`: catch-up then live for spectator and players, private fields per audience,
  no cross-game or unauthorized delivery, revocation on leave, session expiry closing on revalidation, slow
  client bound, reconnect catch-up from the durable log, per-principal cap.
- `e2e/live.spec.ts`: two phones and a spectator converge on joins and readiness from a third client, against
  the production build served by adapter-node.

Not yet tested: a real server restart under open connections (durable log makes it equivalent to reconnect).
