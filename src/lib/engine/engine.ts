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
		case 'Start': {
			if (s.phase !== 'lobby') return reject(cmd.type, 'wrong_phase');
			const ids = Object.keys(s.seats).sort();
			if (ids.length < LIMITS.minSeats || ids.length > LIMITS.maxSeats) return reject(cmd.type, 'seat_count');
			const missing = ids.filter((id) => !Object.values(s.gifts).some((g) => g.contributor === id));
			if (missing.length) return reject(cmd.type, 'missing_gift', missing.join(','));
			const order = shuffle(ids, rng(cmd.seed));
			return [
				{ type: 'GameStarted', order },
				{ type: 'TurnStarted', turn: 1, seat: order[0], deadline: now + s.limits.turnMs }
			].map((e) => (e.type === 'GameStarted' ? { ...e, seed: cmd.seed } : e)) as Event[];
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
			if (s.negotiationPass >= s.limits.negotiationPasses) return [{ type: 'Finalized' }];
			return [{ type: 'PassStarted', pass: s.negotiationPass + 1, deadline: now + s.limits.offerMs }];
		}
	}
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
				seats: { ...s.seats, [e.seat]: { id: e.seat, connected: true, holding: null, deniedReclaim: null } }
			};
		case 'SeatRemoved': {
			const { [e.seat]: _, ...seats } = s.seats;
			const gifts = Object.fromEntries(Object.entries(s.gifts).filter(([, g]) => g.contributor !== e.seat));
			return { ...s, version: v, seats, gifts };
		}
		case 'GiftSubmitted': {
			const gifts = Object.fromEntries(Object.entries(s.gifts).filter(([, g]) => g.contributor !== e.seat));
			gifts[e.gift] = { id: e.gift, contributor: e.seat, value: e.value, opened: false, steals: 0, locked: false };
			return { ...s, version: v, gifts };
		}
		case 'GameStarted':
			return { ...s, version: v, phase: 'draft', order: e.order, orderCursor: 0, seed: (e as { seed?: number }).seed ?? 0 };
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
			return { ...s, version: v, negotiationPass: e.pass, deadline: e.deadline };
		case 'Finalized':
			return { ...s, version: v, phase: 'finale', deadline: null };
		case 'GameCancelled':
			return { ...s, version: v, phase: 'cancelled', cancelReason: e.reason, actor: null, deadline: null };
	}
}

export const replay = (events: readonly Event[], limits?: Partial<Limits>) => events.reduce(apply, createGame(limits));

export { LIMITS, type GiftId, type SeatId };
