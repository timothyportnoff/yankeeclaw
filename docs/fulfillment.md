# Contributions and fulfillment

## What a contribution is

One gift per seat: a title and description (revealed when the gift is opened), an integer value in the
room's currency within the budget, and optionally a purchase link and a private note (visible only to the
contributor, and in virtual rooms the link also to the assigned buyer after the finale). The engine only sees
`{ gift id, value }`; everything else lives in `gift_private`. Gift ids are random (`gift-xxxxx`) and carry
no content. Re-submitting replaces the seat's gift and clears its ready flag. Readiness requires a gift, so a
false "ready" is impossible.

Wishlists are the seat's optional `preferences` text: seat-private, shown to a delegated agent only.

## Modes and who pays

| Mode | Who buys | When | Delivery |
|------|----------|------|----------|
| physical (default) | each contributor buys their own gift | before the party | brought wrapped to the room |
| virtual | buyers are assigned after the finale | after results freeze | buyer ships to the final holder |

Virtual assignment (`src/lib/engine/fulfillment.ts`): seats sorted, seat *i* buys for seat *i+1*. It is a
derangement, so nobody buys for themselves, every recipient has exactly one buyer and every buyer buys exactly
one gift. The buyer sees that gift's title, description and link; the recipient never learns who bought it.
The host sees an overview (gift, recipient, buyer, confirmed) without links. Buyers confirm purchases by hand
(`POST /api/v1/games/:id/fulfillment`). Nothing in this system places orders.

## Policies

- **Receiving your own contribution**: allowed. The draft and negotiation decide ownership; the result stands.
  In virtual rooms the rotation still assigns a different buyer.
- **Duplicate items**: two seats may contribute the same thing. Both are valid gifts; the game does not dedupe.
- **Withdrawn items**: in the lobby, a contributor re-submits to replace. After start, gifts cannot be
  withdrawn; `gift_private.withdrawn_at` exists for an operator to mark a gift that will not be delivered, and
  the host arranges a replacement outside the game. Ownership in the game does not change.
- **Unavailable products**: the buyer buys the closest equivalent within budget and notes it to the host.
  No automated substitution.
- Rules do not change mid-game. Gift submissions carry no exclusions, steal caps or other rule fields; such
  payloads are rejected by the schema.

## Not fetched, not imported

The server never fetches `source_url` or any other link. Automated wishlist imports are deferred until a
specific provider integration with a restricted retrieval path is verified. Until then entry is manual.

## Before reveal

Public and spectator views carry gift ids, open/steal/lock state and holders only. Titles appear in
`revealed` once a gift is opened. Contributor seats appear in `results` only in the finale and only if the
room's `revealContributors` policy is on. The 3D view (phase 15) must use one generic wrapped model for every
unopened gift and must not preload per-gift assets.

## Tested

`src/lib/server/fulfillment.test.ts`: duplicate submissions, budget and currency edges, four concurrent
submissions, rejected rule fields, a real four-seat draft start with reveal checks, a virtual five-seat room
through finale with one-to-one buyers, no self-purchase, link visibility and manual confirmation.
