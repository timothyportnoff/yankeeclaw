/**
 * Reproducible baseline decision policy. Pure: same view + same seed → same choice. Agents built on models
 * are compared against this. It sees only what the seat view shows; nothing hidden.
 */
import type { SeatView } from '#lib/engine/projection.js';
import { rng } from '#lib/engine/rng.js';

export type DraftChoice = { type: 'Open'; gift: string } | { type: 'Steal'; gift: string } | null;

export function chooseDraftMove(view: SeatView, seed: number): DraftChoice {
	if (view.phase !== 'draft' || view.actor !== view.me) return null;
	const r = rng(seed ^ view.version);
	const steals = view.legalMoves.filter((m) => m.type === 'steal');
	const opens = view.legalMoves.filter((m) => m.type === 'open');
	// Baseline: steal with probability proportional to how many revealed gifts exist, else open.
	if (steals.length && r() < steals.length / (steals.length + opens.length + 1)) {
		const pick = steals[Math.floor(r() * steals.length)];
		return { type: 'Steal', gift: pick.gift };
	}
	if (opens.length) return { type: 'Open', gift: opens[Math.floor(r() * opens.length)].gift };
	if (steals.length) return { type: 'Steal', gift: steals[0].gift };
	return null;
}

export type OfferResponse = { offer: string; type: 'Accept' | 'Reject' | 'Consider' } | null;

/** Baseline negotiation: consider first, then accept bilateral offers at 50 %, reject three-way ones. */
export function respondToOffers(view: SeatView, seed: number): OfferResponse {
	if (view.phase !== 'negotiation') return null;
	const r = rng(seed ^ view.version);
	for (const o of view.myOffers) {
		if (o.status !== 'open' || o.proposer === view.me || o.approvals.includes(view.me)) continue;
		if (!o.considering.includes(view.me)) return { offer: o.id, type: 'Consider' };
		if (o.parties.length === 2 && r() < 0.5) return { offer: o.id, type: 'Accept' };
		return { offer: o.id, type: 'Reject' };
	}
	return null;
}
