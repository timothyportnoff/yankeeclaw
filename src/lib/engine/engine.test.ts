import { describe, expect, it } from 'vitest';
import { createGame, decide, legalMoves, replay, LIMITS } from './engine.js';
import { rng } from './rng.js';
import type { Command, Event, GameState } from './types.js';

const T0 = 1_000_000;

function lobby(n: number, limits?: Parameters<typeof createGame>[0]) {
	let s = createGame(limits);
	const events: Event[] = [];
	const run = (c: Command, now = T0) => {
		const d = decide(s, c, now);
		if (!d.ok) throw new Error(`${c.type} rejected: ${d.rejection.reason} ${d.rejection.detail ?? ''}`);
		s = d.state;
		events.push(...d.events);
		return d;
	};
	for (let i = 0; i < n; i++) {
		run({ type: 'AddSeat', seat: `s${i}` });
		run({ type: 'SubmitGift', seat: `s${i}`, gift: `g${i}`, value: { amountMinor: 2500, currency: 'USD' } });
		run({ type: 'Ready', seat: `s${i}`, ready: true });
	}
	return { get state() { return s; }, run, events };
}

/** Random legal-move bot with occasional timeouts and disconnects. Returns the full event log. */
function simulate(n: number, seed: number) {
	const g = lobby(n);
	const r = rng(seed);
	g.run({ type: 'Start', seed });
	let now = T0;
	let moves = 0;
	const seenTurns = new Set<number>();
	while (g.state.phase === 'draft') {
		const s = g.state;
		expect(seenTurns.has(s.turn), 'duplicate turn number').toBe(false);
		seenTurns.add(s.turn);
		const actor = s.actor!;
		expect(s.seats[actor].holding, 'actor must be empty-handed').toBeNull();
		const moveList = legalMoves(s, actor);
		expect(moveList.length, 'always a legal move').toBeGreaterThan(0);
		const roll = r();
		if (roll < 0.1) {
			now = s.deadline! + 1;
			g.run({ type: 'Timeout', turn: s.turn }, now);
		} else {
			if (roll < 0.15) g.run({ type: 'Disconnect', seat: actor }, now);
			const m = moveList[Math.floor(r() * moveList.length)];
			const before = s;
			g.run(m.type === 'open' ? { type: 'Open', seat: actor, gift: m.gift } : { type: 'Steal', seat: actor, gift: m.gift }, now);
			if (m.type === 'steal') {
				// displaced seat acts next and may not immediately reclaim
				expect(g.state.actor).toBe(m.from);
				expect(g.state.seats[m.from].deniedReclaim).toBe(m.gift);
				expect(before.seats[m.from].holding).toBe(m.gift);
			}
			if (!g.state.seats[actor].connected) g.run({ type: 'Reconnect', seat: actor }, now);
		}
		moves++;
		expect(moves).toBeLessThanOrEqual(LIMITS.maxDraftMoves(n, LIMITS.stealsPerGift));
		now += 1000;
	}
	return Object.assign(g, { moves, elapsed: now - T0 });
}

function assertOwnership(s: GameState) {
	const held = Object.values(s.seats).map((x) => x.holding);
	expect(held.every((h) => h !== null), 'everyone holds a gift').toBe(true);
	expect(new Set(held).size, 'unique ownership').toBe(held.length);
	for (const gift of Object.values(s.gifts)) {
		expect(gift.opened).toBe(true);
		expect(gift.steals).toBeLessThanOrEqual(s.limits.stealsPerGift);
		if (gift.steals >= s.limits.stealsPerGift) expect(gift.locked).toBe(true);
	}
}

describe('draft simulation 4..64 seats', () => {
	const sizes = [4, 5, 7, 8, 13, 16, 31, 32, 63, 64];
	for (const n of sizes) {
		it(`completes with invariants at ${n} seats across seeds`, () => {
			for (const seed of [1, 2, 3, 42, 1234]) {
				const g = simulate(n, seed);
				expect(g.state.phase).toBe('negotiation');
				assertOwnership(g.state);
				const replayed = replay(g.events);
				expect(replayed).toEqual(g.state);
			}
		});
	}
	it('is reproducible: same seed → same draft order', () => {
		const a = lobby(16); a.run({ type: 'Start', seed: 7 });
		const b = lobby(16); b.run({ type: 'Start', seed: 7 });
		const c = lobby(16); c.run({ type: 'Start', seed: 8 });
		expect(a.state.order).toEqual(b.state.order);
		expect(a.state.order).not.toEqual(c.state.order);
	});
	it('reports worst-case draft duration under the proposed timer', () => {
		const worst = LIMITS.maxDraftMoves(64, LIMITS.stealsPerGift) * LIMITS.turnMs;
		expect(worst).toBe(192 * 30_000);
		console.log(`worst-case 64-seat draft: ${worst / 60_000} minutes (${LIMITS.maxDraftMoves(64, 2)} moves × 30 s)`);
	});
});

describe('rejections', () => {
	it('rejects out-of-turn actions', () => {
		const g = lobby(4); g.run({ type: 'Start', seed: 1 });
		const other = g.state.order[1];
		const d = decide(g.state, { type: 'Open', seat: other, gift: 'g0' }, T0);
		expect(d.ok).toBe(false);
		if (!d.ok) expect(d.rejection.reason).toBe('not_your_turn');
	});
	it('rejects locked targets, own gift and immediate reclaim', () => {
		const g = lobby(4, { stealsPerGift: 1 }); g.run({ type: 'Start', seed: 1 });
		const [a, b] = g.state.order;
		g.run({ type: 'Open', seat: a, gift: 'g0' });
		expect(decide(g.state, { type: 'Steal', seat: b, gift: 'g1' }, T0)).toMatchObject({ ok: false, rejection: { reason: 'not_opened' } });
		g.run({ type: 'Steal', seat: b, gift: 'g0' });
		expect(g.state.actor).toBe(a);
		expect(g.state.gifts.g0.locked).toBe(true);
		expect(decide(g.state, { type: 'Steal', seat: a, gift: 'g0' }, T0)).toMatchObject({ ok: false, rejection: { reason: 'locked' } });
		// unlocked case for reclaim: new game with cap 2
		const h = lobby(4); h.run({ type: 'Start', seed: 1 });
		const [x, y] = h.state.order;
		h.run({ type: 'Open', seat: x, gift: 'g0' });
		h.run({ type: 'Steal', seat: y, gift: 'g0' });
		expect(decide(h.state, { type: 'Steal', seat: x, gift: 'g0' }, T0)).toMatchObject({ ok: false, rejection: { reason: 'immediate_reclaim' } });
		h.run({ type: 'Open', seat: x, gift: 'g1' });
		expect(decide(h.state, { type: 'Steal', seat: h.state.actor!, gift: h.state.seats[h.state.actor!].holding ?? 'none' }, T0).ok).toBe(false);
	});
	it('rejects invalid counts and missing gifts', () => {
		const g = lobby(3);
		expect(decide(g.state, { type: 'Start', seed: 1 }, T0)).toMatchObject({ ok: false, rejection: { reason: 'seat_count' } });
		g.run({ type: 'AddSeat', seat: 'late' });
		expect(decide(g.state, { type: 'Start', seed: 1 }, T0)).toMatchObject({ ok: false, rejection: { reason: 'missing_gift', detail: 'late' } });
		expect(decide(g.state, { type: 'Ready', seat: 'late', ready: true }, T0)).toMatchObject({ ok: false, rejection: { reason: 'missing_gift' } });
		g.run({ type: 'SubmitGift', seat: 'late', gift: 'glate', value: { amountMinor: 1, currency: 'USD' } });
		expect(decide(g.state, { type: 'Start', seed: 1 }, T0)).toMatchObject({ ok: false, rejection: { reason: 'not_ready', detail: 'late' } });
		const full = lobby(64);
		expect(decide(full.state, { type: 'AddSeat', seat: 'extra' }, T0)).toMatchObject({ ok: false, rejection: { reason: 'seat_count' } });
	});
	it('rejects over-budget, wrong-currency and non-integer gifts', () => {
		const g = lobby(1);
		expect(decide(g.state, { type: 'SubmitGift', seat: 's0', gift: 'x', value: { amountMinor: 2501, currency: 'USD' } }, T0)).toMatchObject({ ok: false, rejection: { reason: 'over_budget' } });
		expect(decide(g.state, { type: 'SubmitGift', seat: 's0', gift: 'x', value: { amountMinor: 100, currency: 'EUR' } }, T0)).toMatchObject({ ok: false, rejection: { reason: 'wrong_currency' } });
		expect(decide(g.state, { type: 'SubmitGift', seat: 's0', gift: 'x', value: { amountMinor: 10.5, currency: 'USD' } }, T0)).toMatchObject({ ok: false, rejection: { reason: 'over_budget' } });
	});
	it('rejects stale and premature timeouts, resolves due ones deterministically', () => {
		const g = lobby(4); g.run({ type: 'Start', seed: 3 });
		expect(decide(g.state, { type: 'Timeout', turn: 99 }, T0 + 60_000)).toMatchObject({ ok: false, rejection: { reason: 'stale' } });
		expect(decide(g.state, { type: 'Timeout', turn: 1 }, T0 + 1000)).toMatchObject({ ok: false, rejection: { reason: 'not_due' } });
		const a = decide(g.state, { type: 'Timeout', turn: 1 }, T0 + 30_000);
		const b = decide(g.state, { type: 'Timeout', turn: 1 }, T0 + 30_000);
		expect(a).toEqual(b);
		if (a.ok) expect(a.events[1]).toMatchObject({ type: 'GiftOpened', auto: true });
	});
	it('disconnect keeps the turn; timeout resolves it; reconnect restores', () => {
		const g = lobby(4); g.run({ type: 'Start', seed: 3 });
		const actor = g.state.actor!;
		g.run({ type: 'Disconnect', seat: actor });
		expect(g.state.actor).toBe(actor);
		expect(decide(g.state, { type: 'Disconnect', seat: actor }, T0)).toMatchObject({ ok: false, rejection: { reason: 'duplicate' } });
		g.run({ type: 'Timeout', turn: 1 }, T0 + 30_000);
		expect(g.state.seats[actor].holding).not.toBeNull();
		g.run({ type: 'Reconnect', seat: actor });
		expect(g.state.seats[actor].connected).toBe(true);
	});
	it('cancellation is terminal; negotiation boundary reaches finale', () => {
		const g = lobby(4); g.run({ type: 'Start', seed: 3 });
		g.run({ type: 'Cancel', reason: 'host left' });
		expect(g.state.phase).toBe('cancelled');
		expect(decide(g.state, { type: 'Cancel', reason: 'again' }, T0)).toMatchObject({ ok: false });
		expect(decide(g.state, { type: 'Open', seat: g.state.order[0], gift: 'g0' }, T0)).toMatchObject({ ok: false, rejection: { reason: 'wrong_phase' } });
		const h = simulate(4, 9);
		expect(h.state.negotiationPass).toBe(1);
		h.run({ type: 'AdvancePass' });
		expect(h.state.negotiationPass).toBe(2);
		h.run({ type: 'AdvancePass' });
		expect(h.state.phase).toBe('finale');
		expect(decide(h.state, { type: 'AdvancePass' }, T0)).toMatchObject({ ok: false });
	});
});
