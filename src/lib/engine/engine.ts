import { LIMITS, defaultLimits, type Limits } from './limits.js';
import { rng, shuffle } from './rng.js';
import type { Command, Decision, Event, GameState, GiftId, LegalMove, Rejection, SeatId } from './types.js';

export function createGame(limits: Partial<Limits> = {}): GameState {
	return {
		version: 0,
		phase: 'lobby',
		limits: { ...defaultLimits(), ...limits },
		seats: {},
		gifts: {},
		order: [],
		orderCursor: 0,
		turn: 0,
		actor: null,
		deadline: null,
		negotiationPass: 0,
		offers: {},
		swapsThisPass: {},
		ratings: {},
		cancelReason: null,
		seed: 0
	};
}

const reject = (command: Command['type'], reason: Rejection['reason'], detail?: string): Decision => ({
	ok: false,
	rejection: { type: 'Rejected', command, reason, detail }
});

export function legalMoves(s: GameState, seat: SeatId): LegalMove[] {
	if (s.phase !== 'draft' || s.actor !== seat) return [];
	const me = s.seats[seat];
	const moves: LegalMove[] = [];
	for (const g of Object.values(s.gifts)) {
		if (!g.opened) moves.push({ type: 'open', gift: g.id });
		else if (!g.locked && g.id !== me.deniedReclaim) {
			const holder = Object.values(s.seats).find((x) => x.holding === g.id);
			if (holder && holder.id !== seat) moves.push({ type: 'steal', gift: g.id, from: holder.id });
		}
	}
	return moves;
}

/** Validate a command against state at time `now`; return the events it produces or a rejection. */
export function decide(s: GameState, cmd: Command, now: number): Decision {
	const events = validate(s, cmd, now);
	if (!Array.isArray(events)) return events;
	return { ok: true, events, state: events.reduce(apply, s) };
}

function validate(s: GameState, cmd: Command, now: number): Event[] | Decision {
	const terminal = s.phase === 'finale' || s.phase === 'cancelled';
	switch (cmd.type) {
		case 'AddSeat': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			if (s.seats[cmd.seat]) return reject(cmd.type, 'duplicate');
			if (Object.keys(s.seats).length >= LIMITS.maxSeats) return reject(cmd.type, 'seat_count');
			return [{ type: 'SeatAdded', seat: cmd.seat }];
		}
		case 'RemoveSeat': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			return [{ type: 'SeatRemoved', seat: cmd.seat }];
		}
		case 'SubmitGift': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			const existing = s.gifts[cmd.gift];
			if (existing && existing.contributor !== cmd.seat) return reject(cmd.type, 'duplicate');
			if (cmd.value.currency !== s.limits.budget.currency) return reject(cmd.type, 'wrong_currency');
			if (!Number.isInteger(cmd.value.amountMinor) || cmd.value.amountMinor < 0)
				return reject(cmd.type, 'over_budget', 'amount must be a non-negative integer');
			if (cmd.value.amountMinor > s.limits.budget.amountMinor) return reject(cmd.type, 'over_budget');
			return [{ type: 'GiftSubmitted', seat: cmd.seat, gift: cmd.gift, value: cmd.value }];
		}
		case 'Ready': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			if (cmd.ready && !Object.values(s.gifts).some((g) => g.contributor === cmd.seat)) return reject(cmd.type, 'missing_gift');
			if (s.seats[cmd.seat].ready === cmd.ready) return reject(cmd.type, 'duplicate');
			return [{ type: 'SeatReady', seat: cmd.seat, ready: cmd.ready }];
		}
		case 'Start': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			const ids = Object.keys(s.seats).sort();
			if (ids.length < LIMITS.minSeats || ids.length > LIMITS.maxSeats) return reject(cmd.type, 'seat_count');
			const missing = ids.filter((id) => !Object.values(s.gifts).some((g) => g.contributor === id));
			if (missing.length) return reject(cmd.type, 'missing_gift', missing.join(','));
			const notReady = ids.filter((id) => !s.seats[id].ready);
			if (notReady.length) return reject(cmd.type, 'not_ready', notReady.join(','));
			const order = shuffle(ids, rng(cmd.seed));
			return [
				{ type: 'GameStarted', order, seed: cmd.seed },
				{ type: 'TurnStarted', turn: 1, seat: order[0], deadline: now + s.limits.turnMs }
			];
		}
		case 'Open':
		case 'Steal': {
			if (s.phase !== 'draft') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			if (s.actor !== cmd.seat) return reject(cmd.type, 'not_your_turn');
			const g = s.gifts[cmd.gift];
			if (!g) return reject(cmd.type, 'unknown_gift');
			if (cmd.type === 'Open') {
				if (g.opened) return reject(cmd.type, 'already_opened');
				return [{ type: 'GiftOpened', seat: cmd.seat, gift: g.id, auto: false }, ...afterOpen(s, now)];
			}
			if (!g.opened) return reject(cmd.type, 'not_opened');
			if (g.locked) return reject(cmd.type, 'locked');
			const holder = Object.values(s.seats).find((x) => x.holding === g.id);
			if (!holder || holder.id === cmd.seat) return reject(cmd.type, 'own_gift');
			if (s.seats[cmd.seat].deniedReclaim === g.id) return reject(cmd.type, 'immediate_reclaim');
			const steals = g.steals + 1;
			const ev: Event[] = [{ type: 'GiftStolen', seat: cmd.seat, from: holder.id, gift: g.id, steals }];
			if (steals >= s.limits.stealsPerGift) ev.push({ type: 'GiftLocked', gift: g.id });
			ev.push({ type: 'TurnStarted', turn: s.turn + 1, seat: holder.id, deadline: now + s.limits.turnMs });
			return ev;
		}
		case 'Timeout': {
			if (s.phase !== 'draft') return reject(cmd.type, 'wrong_phase');
			if (cmd.turn !== s.turn) return reject(cmd.type, 'stale');
			if (s.deadline === null || now < s.deadline) return reject(cmd.type, 'not_due');
			const actor = s.actor!;
			const unopened = Object.values(s.gifts)
				.filter((g) => !g.opened)
				.map((g) => g.id)
				.sort();
			if (!unopened.length) return reject(cmd.type, 'no_legal_move');
			const pick = unopened[Math.floor(rng(s.seed ^ s.turn)() * unopened.length)];
			return [
				{ type: 'TurnTimedOut', turn: s.turn, seat: actor },
				{ type: 'GiftOpened', seat: actor, gift: pick, auto: true },
				...afterOpen(s, now)
			];
		}
		case 'Disconnect':
		case 'Reconnect': {
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			const want = cmd.type === 'Reconnect';
			if (s.seats[cmd.seat].connected === want) return reject(cmd.type, 'duplicate');
			return [{ type: want ? 'SeatReconnected' : 'SeatDisconnected', seat: cmd.seat }];
		}
		case 'Cancel': {
			if (terminal) return reject(cmd.type, 'wrong_phase');
			return [{ type: 'GameCancelled', reason: cmd.reason }];
		}
		case 'AdvancePass': {
			if (s.phase !== 'negotiation') return reject(cmd.type, 'wrong_phase');
			const expired: Event[] = openOffers(s).map((o) => ({ type: 'OfferExpired', offer: o.id }));
			if (s.negotiationPass >= s.limits.negotiationPasses) return [...expired, { type: 'Finalized' }];
			return [...expired, { type: 'PassStarted', pass: s.negotiationPass + 1, deadline: now + s.limits.offerMs }];
		}
		case 'Propose':
		case 'Counter': {
			if (s.phase !== 'negotiation') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			const newId = cmd.type === 'Counter' ? cmd.newOffer : cmd.offer;
			if (s.offers[newId]) return reject(cmd.type, 'duplicate');
			const ev: Event[] = [];
			if (cmd.type === 'Counter') {
				const prior = s.offers[cmd.offer];
				if (!prior) return reject(cmd.type, 'unknown_offer');
				if (prior.status !== 'open') return reject(cmd.type, 'offer_closed');
				if (!prior.parties.includes(cmd.seat)) return reject(cmd.type, 'not_party');
				ev.push({ type: 'OfferSuperseded', offer: prior.id, by: newId });
			}
			const bad = termsProblem(s, cmd.seat, cmd.terms);
			if (bad) return reject(cmd.type, 'bad_terms', bad);
			const parties = Object.keys(cmd.terms).sort();
			ev.push({ type: 'OfferProposed', offer: newId, seat: cmd.seat, parties, terms: cmd.terms, expiresAt: now + s.limits.offerMs });
			return ev;
		}
		case 'Consider':
		case 'Accept':
		case 'Reject': {
			if (s.phase !== 'negotiation') return reject(cmd.type, 'wrong_phase');
			const o = s.offers[cmd.offer];
			if (!o) return reject(cmd.type, 'unknown_offer');
			if (o.status !== 'open') return reject(cmd.type, 'offer_closed');
			if (!o.parties.includes(cmd.seat)) return reject(cmd.type, 'not_party');
			if (now >= o.expiresAt) return reject(cmd.type, 'expired');
			if (cmd.type === 'Consider') {
				if (o.considering.includes(cmd.seat)) return reject(cmd.type, 'duplicate');
				return [{ type: 'OfferConsidered', offer: o.id, seat: cmd.seat }];
			}
			if (cmd.type === 'Reject') return [{ type: 'OfferRejected', offer: o.id, seat: cmd.seat }];
			if (o.approvals.includes(cmd.seat)) return reject(cmd.type, 'duplicate');
			const ev: Event[] = [{ type: 'OfferAccepted', offer: o.id, seat: cmd.seat }];
			if (o.approvals.length + 1 < o.parties.length) return ev;
			// Unanimous: re-check everything at commit time. All-or-nothing.
			const problem = commitProblem(s, o);
			if (problem) return [...ev, { type: 'OfferFailed', offer: o.id, reason: problem }];
			return [...ev, { type: 'SwapCommitted', offer: o.id, terms: { ...o.terms } }];
		}
		case 'ExpireOffer': {
			if (s.phase !== 'negotiation') return reject(cmd.type, 'wrong_phase');
			const o = s.offers[cmd.offer];
			if (!o) return reject(cmd.type, 'unknown_offer');
			if (o.status !== 'open') return reject(cmd.type, 'offer_closed');
			if (now < o.expiresAt) return reject(cmd.type, 'not_due');
			return [{ type: 'OfferExpired', offer: o.id }];
		}
		case 'Rate': {
			if (s.phase !== 'finale') return reject(cmd.type, 'wrong_phase');
			if (!s.seats[cmd.seat]) return reject(cmd.type, 'unknown_seat');
			if (!Number.isInteger(cmd.rating) || cmd.rating < 1 || cmd.rating > 5) return reject(cmd.type, 'bad_rating');
			return [{ type: 'Rated', seat: cmd.seat, rating: cmd.rating }];
		}
	}
}

const openOffers = (s: GameState) => Object.values(s.offers).filter((o) => o.status === 'open');

/** Static validity of proposed terms: 2–3 parties incl. proposer, a derangement of exactly their current gifts, none locked. */
function termsProblem(s: GameState, proposer: SeatId, terms: Record<SeatId, GiftId>): string | null {
	const parties = Object.keys(terms);
	if (parties.length < 2 || parties.length > 3) return 'offer must involve 2 or 3 seats';
	if (!parties.includes(proposer)) return 'proposer must be a party';
	for (const p of parties) if (!s.seats[p]) return `unknown seat ${p}`;
	const held = parties.map((p) => s.seats[p].holding);
	if (held.some((h) => h === null)) return 'a party holds nothing';
	const given = new Set(held as GiftId[]);
	const received = new Set(Object.values(terms));
	if (received.size !== parties.length || [...received].some((g) => !given.has(g))) return 'terms must permute the parties\' own gifts';
	for (const p of parties) if (terms[p] === s.seats[p].holding) return `${p} would keep their own gift`;
	for (const g of given) if (s.gifts[g].locked) return `gift ${g} is locked`;
	return null;
}

/** Re-validate at commit: ownership, locks, participation and the per-pass swap cap. */
function commitProblem(s: GameState, o: { parties: readonly SeatId[]; terms: Readonly<Record<SeatId, GiftId>>; proposer: SeatId }): string | null {
	const bad = termsProblem(s, o.proposer, { ...o.terms });
	if (bad) return bad;
	for (const p of o.parties) if ((s.swapsThisPass[p] ?? 0) >= s.limits.swapsPerPass) return `${p} already swapped this pass`;
	return null;
}

/** Final, frozen results. Contributors appear only under the agreed reveal policy. */
export function results(s: GameState) {
	if (s.phase !== 'finale') return null;
	return Object.values(s.seats)
		.map((seat) => {
			const gift = s.gifts[seat.holding!];
			return {
				seat: seat.id,
				gift: gift.id,
				steals: gift.steals,
				contributor: s.limits.revealContributors ? gift.contributor : null,
				rating: s.ratings[seat.id] ?? null
			};
		})
		.sort((a, b) => a.seat.localeCompare(b.seat));
}

/** After an open, the next empty-handed seat in draft order acts; if none, the draft ends. */
function afterOpen(s: GameState, now: number): Event[] {
	const n = s.order.length;
	for (let step = 1; step <= n; step++) {
		const id = s.order[(s.orderCursor + step) % n];
		if (s.seats[id].holding === null && id !== s.actor)
			return [{ type: 'TurnStarted', turn: s.turn + 1, seat: id, deadline: now + s.limits.turnMs }];
	}
	return [{ type: 'DraftCompleted' }, { type: 'PassStarted', pass: 1, deadline: now + s.limits.offerMs }];
}

/** Pure event fold. Replaying the same events always yields the same state. */
export function apply(s: GameState, e: Event): GameState {
	const v = s.version + 1;
	switch (e.type) {
		case 'SeatAdded':
			return {
				...s,
				version: v,
				seats: { ...s.seats, [e.seat]: { id: e.seat, connected: true, ready: false, holding: null, deniedReclaim: null } }
			};
		case 'SeatRemoved': {
			const { [e.seat]: _, ...seats } = s.seats;
			const gifts = Object.fromEntries(Object.entries(s.gifts).filter(([, g]) => g.contributor !== e.seat));
			return { ...s, version: v, seats, gifts };
		}
		case 'GiftSubmitted': {
			const gifts = Object.fromEntries(Object.entries(s.gifts).filter(([, g]) => g.contributor !== e.seat));
			gifts[e.gift] = { id: e.gift, contributor: e.seat, value: e.value, opened: false, steals: 0, locked: false };
			// A changed gift needs a fresh ready confirmation.
			return { ...s, version: v, gifts, seats: { ...s.seats, [e.seat]: { ...s.seats[e.seat], ready: false } } };
		}
		case 'SeatReady':
			return { ...s, version: v, seats: { ...s.seats, [e.seat]: { ...s.seats[e.seat], ready: e.ready } } };
		case 'GameStarted':
			return { ...s, version: v, phase: 'draft', order: e.order, orderCursor: 0, seed: e.seed };
		case 'TurnStarted': {
			const cursor = s.order.indexOf(e.seat);
			return { ...s, version: v, turn: e.turn, actor: e.seat, deadline: e.deadline, orderCursor: cursor < 0 ? s.orderCursor : cursor };
		}
		case 'GiftOpened':
			return {
				...s,
				version: v,
				gifts: { ...s.gifts, [e.gift]: { ...s.gifts[e.gift], opened: true } },
				seats: { ...s.seats, [e.seat]: { ...s.seats[e.seat], holding: e.gift, deniedReclaim: null } }
			};
		case 'GiftStolen':
			return {
				...s,
				version: v,
				gifts: { ...s.gifts, [e.gift]: { ...s.gifts[e.gift], steals: e.steals } },
				seats: {
					...s.seats,
					[e.seat]: { ...s.seats[e.seat], holding: e.gift, deniedReclaim: null },
					[e.from]: { ...s.seats[e.from], holding: null, deniedReclaim: e.gift }
				}
			};
		case 'GiftLocked':
			return { ...s, version: v, gifts: { ...s.gifts, [e.gift]: { ...s.gifts[e.gift], locked: true } } };
		case 'TurnTimedOut':
			return { ...s, version: v };
		case 'SeatDisconnected':
			return { ...s, version: v, seats: { ...s.seats, [e.seat]: { ...s.seats[e.seat], connected: false } } };
		case 'SeatReconnected':
			return { ...s, version: v, seats: { ...s.seats, [e.seat]: { ...s.seats[e.seat], connected: true } } };
		case 'DraftCompleted':
			return { ...s, version: v, phase: 'negotiation', actor: null, deadline: null };
		case 'PassStarted':
			return { ...s, version: v, negotiationPass: e.pass, deadline: e.deadline, swapsThisPass: {} };
		case 'OfferProposed':
			return {
				...s,
				version: v,
				offers: {
					...s.offers,
					[e.offer]: { id: e.offer, proposer: e.seat, parties: e.parties, terms: e.terms, approvals: [e.seat], considering: [], expiresAt: e.expiresAt, status: 'open' }
				}
			};
		case 'OfferSuperseded':
			return offer(s, v, e.offer, { status: 'superseded', approvals: [] });
		case 'OfferConsidered':
			return offer(s, v, e.offer, { considering: [...s.offers[e.offer].considering, e.seat] });
		case 'OfferAccepted':
			return offer(s, v, e.offer, { approvals: [...s.offers[e.offer].approvals, e.seat] });
		case 'OfferRejected':
			return offer(s, v, e.offer, { status: 'rejected' });
		case 'OfferExpired':
			return offer(s, v, e.offer, { status: 'expired' });
		case 'OfferFailed':
			return offer(s, v, e.offer, { status: 'failed', failReason: e.reason });
		case 'SwapCommitted': {
			const seats = { ...s.seats };
			const swaps = { ...s.swapsThisPass };
			for (const [seat, gift] of Object.entries(e.terms)) {
				seats[seat] = { ...seats[seat], holding: gift, deniedReclaim: null };
				swaps[seat] = (swaps[seat] ?? 0) + 1;
			}
			const next = offer(s, v, e.offer, { status: 'committed' });
			return { ...next, seats, swapsThisPass: swaps };
		}
		case 'Rated':
			return { ...s, version: v, ratings: { ...s.ratings, [e.seat]: e.rating } };
		case 'Finalized':
			return { ...s, version: v, phase: 'finale', deadline: null };
		case 'GameCancelled':
			return { ...s, version: v, phase: 'cancelled', cancelReason: e.reason, actor: null, deadline: null };
	}
}

const offer = (s: GameState, version: number, id: string, patch: Partial<GameState['offers'][string]>): GameState => ({
	...s,
	version,
	offers: { ...s.offers, [id]: { ...s.offers[id], ...patch } }
});

export const replay = (events: readonly Event[], limits?: Partial<Limits>) => events.reduce(apply, createGame(limits));

export { LIMITS, type GiftId, type SeatId };
