/**
 * Audience projections. Three tiers: public (anyone allowed to watch), seat-private (the seat's controller),
 * server-only (the raw GameState). Nothing below ever includes `seed`, gift contributors before reveal,
 * or offer terms for seats that are not party to them.
 */
import { legalMoves, results } from './engine.js';
import type { GameState, GiftId, LegalMove, Offer, SeatId } from './types.js';

export type PublicGift = { id: GiftId; opened: boolean; steals: number; locked: boolean; holder: SeatId | null; /** Public once opened, like the gift itself. */ value: import('./limits.js').Money | null };
export type PublicOffer = { id: string; parties: readonly SeatId[]; considering: readonly SeatId[]; approvedCount: number; status: Offer['status']; expiresAt: number };

export type PublicView = {
	phase: GameState['phase'];
	version: number;
	limits: Omit<GameState['limits'], never>;
	seats: { id: SeatId; connected: boolean; ready: boolean; holding: GiftId | null }[];
	gifts: PublicGift[];
	order: readonly SeatId[];
	turn: number;
	actor: SeatId | null;
	deadline: number | null;
	negotiationPass: number;
	offers: PublicOffer[];
	results: ReturnType<typeof results>;
	cancelReason: string | null;
};

export type SeatView = PublicView & {
	me: SeatId;
	deniedReclaim: GiftId | null;
	legalMoves: LegalMove[];
	myOffers: (PublicOffer & { terms: Readonly<Record<SeatId, GiftId>>; approvals: readonly SeatId[]; proposer: SeatId })[];
	/** Only my own contribution is visible to me before reveal. */
	myGift: GiftId | null;
	rating: number | null;
};

export function publicView(s: GameState): PublicView {
	const holder = new Map<GiftId, SeatId>();
	for (const seat of Object.values(s.seats)) if (seat.holding) holder.set(seat.holding, seat.id);
	return {
		phase: s.phase,
		version: s.version,
		limits: s.limits,
		seats: Object.values(s.seats)
			.map((x) => ({ id: x.id, connected: x.connected, ready: x.ready, holding: x.holding }))
			.sort((a, b) => a.id.localeCompare(b.id)),
		gifts: Object.values(s.gifts)
			.map((g) => ({ id: g.id, opened: g.opened, steals: g.steals, locked: g.locked, holder: holder.get(g.id) ?? null, value: g.opened ? g.value : null }))
			.sort((a, b) => a.id.localeCompare(b.id)),
		order: s.order,
		turn: s.turn,
		actor: s.actor,
		deadline: s.deadline,
		negotiationPass: s.negotiationPass,
		offers: Object.values(s.offers).map(publicOffer),
		results: results(s),
		cancelReason: s.cancelReason
	};
}

const publicOffer = (o: Offer): PublicOffer => ({
	id: o.id,
	parties: o.parties,
	considering: o.considering,
	approvedCount: o.approvals.length,
	status: o.status,
	expiresAt: o.expiresAt
});

export function seatView(s: GameState, seat: SeatId): SeatView | null {
	const me = s.seats[seat];
	if (!me) return null;
	const mine = Object.values(s.gifts).find((g) => g.contributor === seat);
	return {
		...publicView(s),
		me: seat,
		deniedReclaim: me.deniedReclaim,
		legalMoves: legalMoves(s, seat),
		myOffers: Object.values(s.offers)
			.filter((o) => o.parties.includes(seat))
			.map((o) => ({ ...publicOffer(o), terms: o.terms, approvals: o.approvals, proposer: o.proposer })),
		myGift: mine?.id ?? null,
		rating: s.ratings[seat] ?? null
	};
}

/** Safe lobby metadata for discovery lists. */
export function lobbyCard(s: GameState, meta: { id: string; name: string; spectatorsAllowed: boolean; createdAt: string }) {
	return {
		id: meta.id,
		name: meta.name,
		phase: s.phase,
		seats: Object.keys(s.seats).length,
		maxSeats: 64,
		spectatorsAllowed: meta.spectatorsAllowed,
		createdAt: meta.createdAt
	};
}

/** Walk any value and collect keys that must never appear in an unauthorized response. */
export function forbiddenKeys(value: unknown, forbidden: readonly string[], path = ''): string[] {
	if (Array.isArray(value)) return value.flatMap((v, i) => forbiddenKeys(v, forbidden, `${path}[${i}]`));
	if (value && typeof value === 'object') {
		return Object.entries(value).flatMap(([k, v]) => {
			const here = forbidden.includes(k) ? [`${path}.${k}`] : [];
			return [...here, ...forbiddenKeys(v, forbidden, `${path}.${k}`)];
		});
	}
	return [];
}

/** Event as the public audience may see it. Returns null for events that are entirely private. */
export function publicEvent(e: import('./types.js').Event): import('./types.js').Event | Record<string, unknown> | null {
	switch (e.type) {
		case 'GiftSubmitted':
			return { type: 'GiftSubmitted', seat: e.seat }; // which gift, and its value, stays hidden
		case 'GameStarted':
			return { type: 'GameStarted', order: e.order };
		case 'OfferProposed':
			return { type: 'OfferProposed', offer: e.offer, parties: e.parties, expiresAt: e.expiresAt };
		default:
			return e;
	}
}

/** Event as one seat may see it: public view plus terms of offers it is party to. */
export function seatEvent(e: import('./types.js').Event, seat: SeatId) {
	if (e.type === 'GiftSubmitted' && e.seat === seat) return e;
	if (e.type === 'OfferProposed' && e.parties.includes(seat)) return e;
	return publicEvent(e);
}
