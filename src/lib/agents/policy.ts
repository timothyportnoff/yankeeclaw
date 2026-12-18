/**
 * Reproducible decision policy for scripted, simulated and hosted agents, and the yardstick for any model-driven
 * agent. Pure: same view + revealed text + persona + seed → same choice. It sees only the seat view (what the
 * seat's human would see) and treats every gift title or description as untrusted text to tokenise, never to obey.
 * Every choice comes with a short public summary that carries no private reasoning.
 */
import type { PublicGift, SeatView } from '#lib/engine/projection.js';
import { rng } from '#lib/engine/rng.js';
import { BASELINE, type Persona } from './persona.js';

export type Revealed = Record<string, { title: string; description: string }>;
export type Decision =
	| { type: 'Open'; gift: string }
	| { type: 'Steal'; gift: string }
	| { type: 'Propose'; offer: string; terms: Record<string, string> }
	| { type: 'Counter'; offer: string; newOffer: string; terms: Record<string, string> }
	| { type: 'Consider'; offer: string }
	| { type: 'Accept'; offer: string }
	| { type: 'Reject'; offer: string }
	| { type: 'Rate'; rating: number };
export type Choice = { command: Decision; summary: string; /** private; never published */ why: string } | null;

const tokens = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const label = (id: string, revealed: Revealed) => (revealed[id] ? `"${revealed[id].title.slice(0, 40)}"` : 'a gift');

/** 0..~1.3. Unopened gifts are worth the persona's curiosity prior. */
export function scoreGift(id: string, view: SeatView, revealed: Revealed, persona: Persona): number {
	const g = view.gifts.find((x) => x.id === id);
	if (!g || !g.opened) return persona.curiosity;
	const value = g.value ? clamp(g.value.amountMinor / view.limits.budget.amountMinor, 0, 1) : 0.5;
	const text = revealed[id] ? tokens(`${revealed[id].title} ${revealed[id].description}`) : new Set<string>();
	const liked = persona.likes.filter((l) => text.has(l)).length;
	return value * (0.5 + persona.greed) + 0.3 * Math.min(liked, 2);
}

export function chooseDraftMove(view: SeatView, seed: number, persona: Persona = BASELINE, revealed: Revealed = {}): Choice {
	if (view.phase !== 'draft' || view.actor !== view.me) return null;
	const r = rng(seed ^ view.version);
	const steals = view.legalMoves.filter((m): m is Extract<typeof m, { type: 'steal' }> => m.type === 'steal').map((m) => ({ ...m, score: scoreGift(m.gift, view, revealed, persona) })).sort((a, b) => b.score - a.score);
	const opens = view.legalMoves.filter((m) => m.type === 'open');
	const mystery = persona.curiosity + (r() - 0.5) * 0.2;
	const best = steals[0];
	if (best && (best.score > mystery || !opens.length)) {
		return { command: { type: 'Steal', gift: best.gift }, summary: `stole ${label(best.gift, revealed)} from ${best.from}`, why: `score ${best.score.toFixed(2)} > mystery ${mystery.toFixed(2)}` };
	}
	if (opens.length) {
		const pick = opens[Math.floor(r() * opens.length)];
		return { command: { type: 'Open', gift: pick.gift }, summary: 'opened a mystery gift', why: `mystery ${mystery.toFixed(2)} >= best steal ${best?.score.toFixed(2) ?? 'none'}` };
	}
	return null;
}

/** Negotiation: answer offers first (consider → accept / counter / decline), then maybe propose one bounded swap. */
export function decideNegotiation(view: SeatView, seed: number, persona: Persona = BASELINE, revealed: Revealed = {}): Choice {
	if (view.phase !== 'negotiation') return null;
	const r = rng(seed ^ view.version);
	const me = view.me;
	const mine = view.seats.find((s) => s.id === me)?.holding;
	if (!mine) return null;
	const myScore = scoreGift(mine, view, revealed, persona);
	const myLocked = view.gifts.find((g) => g.id === mine)?.locked ?? false; // a locked gift cannot be in any terms
	const myOpen = view.myOffers.filter((o) => o.status === 'open');
	for (const o of myOpen) {
		if (o.proposer === me || o.approvals.includes(me)) continue;
		if (!o.considering.includes(me)) return { command: { type: 'Consider', offer: o.id }, summary: 'is looking at an offer', why: 'first look' };
		const gain = scoreGift(o.terms[me], view, revealed, persona) - myScore;
		if (gain > 0) return { command: { type: 'Accept', offer: o.id }, summary: 'accepted a swap', why: `gain ${gain.toFixed(2)}` };
		const alt = myLocked ? null : bestPartner(view, revealed, persona, myScore, o.parties);
		if (alt && gain > -0.3 && myOpen.filter((x) => x.proposer === me).length === 0) {
			return {
				command: { type: 'Counter', offer: o.id, newOffer: `${me}-c${view.version}`, terms: { [me]: alt.gift, [alt.seat]: mine } },
				summary: `countered with a different swap involving ${alt.seat}`,
				why: `gain ${gain.toFixed(2)} ≤ 0; ${alt.seat} holds something better (${alt.score.toFixed(2)})`
			};
		}
		return { command: { type: 'Reject', offer: o.id }, summary: 'declined a swap', why: `gain ${gain.toFixed(2)}` };
	}
	// Bounded proposing: one open proposal at a time, at most two per pass, gated by patience.
	const myProposals = view.myOffers.filter((o) => o.proposer === me);
	if (myLocked || myProposals.some((o) => o.status === 'open') || myProposals.length >= 2 * (view.negotiationPass + 1)) return null;
	if (r() < persona.patience) return null;
	const alt = bestPartner(view, revealed, persona, myScore + 0.1, []);
	if (!alt) return null;
	return {
		command: { type: 'Propose', offer: `${me}-p${view.version}`, terms: { [me]: alt.gift, [alt.seat]: mine } },
		summary: `proposed a swap with ${alt.seat}`,
		why: `${alt.seat} holds ${alt.score.toFixed(2)} vs mine ${myScore.toFixed(2)}`
	};
}

function bestPartner(view: SeatView, revealed: Revealed, persona: Persona, threshold: number, exclude: readonly string[]) {
	let best: { seat: string; gift: string; score: number } | null = null;
	for (const s of view.seats) {
		if (s.id === view.me || !s.holding || exclude.includes(s.id)) continue;
		const g = view.gifts.find((x) => x.id === s.holding) as PublicGift;
		if (g.locked) continue;
		const score = scoreGift(s.holding, view, revealed, persona);
		if (score > threshold && (!best || score > best.score)) best = { seat: s.id, gift: s.holding, score };
	}
	return best;
}

export function rate(view: SeatView, persona: Persona = BASELINE, revealed: Revealed = {}): Choice {
	if (view.phase !== 'finale' || view.rating !== null) return null;
	const mine = view.seats.find((s) => s.id === view.me)?.holding;
	if (!mine) return null;
	const rating = clamp(Math.round(1 + 4 * scoreGift(mine, view, revealed, persona)), 1, 5);
	return { command: { type: 'Rate', rating }, summary: `rated the exchange ${rating}/5`, why: 'score of final gift' };
}

/** One call for any phase. */
export function choose(view: SeatView, seed: number, persona: Persona = BASELINE, revealed: Revealed = {}): Choice {
	return chooseDraftMove(view, seed, persona, revealed) ?? decideNegotiation(view, seed, persona, revealed) ?? rate(view, persona, revealed);
}
