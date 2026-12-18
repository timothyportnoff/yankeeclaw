import { describe, expect, it } from 'vitest';
import { createGame, decide, replay, results } from './engine.js';
import type { Command, Event, GameState, SeatId } from './types.js';

const T0 = 5_000_000;

/** Drive a 4-seat game to negotiation with a scripted draft: everyone opens their own-numbered gift. */
function toNegotiation(n = 4, limits?: Parameters<typeof createGame>[0]) {
	let s = createGame(limits);
	const events: Event[] = [];
	const run = (c: Command, now = T0) => {
		const d = decide(s, c, now);
		if (!d.ok) throw new Error(`${c.type} rejected: ${d.rejection.reason} ${d.rejection.detail ?? ''}`);
		s = d.state;
		events.push(...d.events);
		return d;
	};
	const tryRun = (c: Command, now = T0) => decide(s, c, now);
	for (let i = 0; i < n; i++) {
		run({ type: 'AddSeat', seat: `s${i}` });
		run({ type: 'SubmitGift', seat: `s${i}`, gift: `g${i}`, value: { amountMinor: 1000, currency: 'USD' } });
		run({ type: 'Ready', seat: `s${i}`, ready: true });
	}
	run({ type: 'Start', seed: 11 });
	let i = 0;
	while (s.phase === 'draft') run({ type: 'Open', seat: s.actor!, gift: `g${i++}` });
	const held = (seat: SeatId) => s.seats[seat].holding!;
	return { get state() { return s; }, run, tryRun, events, held };
}

describe('negotiation', () => {
	it('bilateral swap commits only on unanimous acceptance of identical terms', () => {
		const g = toNegotiation();
		const [a, b] = g.state.order;
		const terms = { [a]: g.held(b), [b]: g.held(a) };
		g.run({ type: 'Propose', offer: 'o1', seat: a, terms });
		expect(g.state.seats[a].holding).toBe(terms[b]); // unchanged yet
		g.run({ type: 'Consider', offer: 'o1', seat: b });
		expect(g.state.offers.o1.considering).toEqual([b]);
		g.run({ type: 'Accept', offer: 'o1', seat: b });
		expect(g.state.offers.o1.status).toBe('committed');
		expect(g.state.seats[a].holding).toBe(terms[a]);
		expect(g.state.seats[b].holding).toBe(terms[b]);
		expect(replay(g.events)).toEqual(g.state);
	});

	it('a counteroffer replaces the prior offer and invalidates approvals', () => {
		const g = toNegotiation();
		const [a, b, c] = g.state.order;
		g.run({ type: 'Propose', offer: 'o1', seat: a, terms: { [a]: g.held(b), [b]: g.held(a) } });
		g.run({ type: 'Counter', offer: 'o1', newOffer: 'o2', seat: b, terms: { [a]: g.held(b), [b]: g.held(a) } });
		expect(g.state.offers.o1.status).toBe('superseded');
		expect(g.state.offers.o1.approvals).toEqual([]);
		expect(g.state.offers.o2.approvals).toEqual([b]);
		expect(g.tryRun({ type: 'Accept', offer: 'o1', seat: b })).toMatchObject({ ok: false, rejection: { reason: 'offer_closed' } });
		expect(g.tryRun({ type: 'Counter', offer: 'o2', newOffer: 'o3', seat: c, terms: { [a]: g.held(b), [b]: g.held(a) } })).toMatchObject({ ok: false, rejection: { reason: 'not_party' } });
		g.run({ type: 'Accept', offer: 'o2', seat: a });
		expect(g.state.offers.o2.status).toBe('committed');
	});

	it('competing offers for one item: the second fails at commit, nothing partial moves', () => {
		const g = toNegotiation();
		const [a, b, c] = g.state.order;
		const ga = g.held(a), gb = g.held(b), gc = g.held(c);
		g.run({ type: 'Propose', offer: 'ab', seat: a, terms: { [a]: gb, [b]: ga } });
		g.run({ type: 'Propose', offer: 'cb', seat: c, terms: { [c]: gb, [b]: gc } });
		g.run({ type: 'Accept', offer: 'ab', seat: b });
		const before = structuredClone(g.state.seats);
		g.run({ type: 'Accept', offer: 'cb', seat: b });
		expect(g.state.offers.cb.status).toBe('failed');
		expect(g.state.seats).toEqual(before);
		expect(g.state.seats[a].holding).toBe(gb);
		expect(g.state.seats[c].holding).toBe(gc);
	});

	it('late acceptance and duplicate delivery are rejected', () => {
		const g = toNegotiation();
		const [a, b] = g.state.order;
		g.run({ type: 'Propose', offer: 'o1', seat: a, terms: { [a]: g.held(b), [b]: g.held(a) } });
		expect(g.tryRun({ type: 'Accept', offer: 'o1', seat: b }, T0 + 20_000)).toMatchObject({ ok: false, rejection: { reason: 'expired' } });
		expect(g.tryRun({ type: 'ExpireOffer', offer: 'o1' }, T0 + 1)).toMatchObject({ ok: false, rejection: { reason: 'not_due' } });
		g.run({ type: 'Accept', offer: 'o1', seat: b }, T0 + 1);
		expect(g.tryRun({ type: 'Accept', offer: 'o1', seat: b }, T0 + 2)).toMatchObject({ ok: false, rejection: { reason: 'offer_closed' } });
		const h = toNegotiation();
		const [x, y, z] = h.state.order;
		h.run({ type: 'Propose', offer: 't', seat: x, terms: { [x]: h.held(y), [y]: h.held(z), [z]: h.held(x) } });
		h.run({ type: 'Accept', offer: 't', seat: y });
		expect(h.tryRun({ type: 'Accept', offer: 't', seat: y })).toMatchObject({ ok: false, rejection: { reason: 'duplicate' } });
		expect(h.tryRun({ type: 'Accept', offer: 't', seat: 'stranger' })).toMatchObject({ ok: false, rejection: { reason: 'not_party' } });
	});

	it('a declined three-way exchange moves nothing; a unanimous one moves all three', () => {
		const g = toNegotiation();
		const [a, b, c] = g.state.order;
		const terms = { [a]: g.held(b), [b]: g.held(c), [c]: g.held(a) };
		g.run({ type: 'Propose', offer: 't1', seat: a, terms });
		g.run({ type: 'Accept', offer: 't1', seat: b });
		const before = structuredClone(g.state.seats);
		g.run({ type: 'Reject', offer: 't1', seat: c });
		expect(g.state.offers.t1.status).toBe('rejected');
		expect(g.state.seats).toEqual(before);
		g.run({ type: 'Propose', offer: 't2', seat: a, terms });
		g.run({ type: 'Accept', offer: 't2', seat: b });
		g.run({ type: 'Accept', offer: 't2', seat: c });
		expect(g.state.offers.t2.status).toBe('committed');
		for (const p of [a, b, c]) expect(g.state.seats[p].holding).toBe(terms[p]);
	});

	it('rejects bad terms: non-permutation, keeping own gift, locked gift, 4 parties, non-party proposer', () => {
		const g = toNegotiation();
		const [a, b, c, d] = g.state.order;
		const bad = (terms: Record<string, string>, seat = a) => g.tryRun({ type: 'Propose', offer: Math.random().toString(), seat, terms });
		expect(bad({ [a]: 'g0', [b]: 'g0' })).toMatchObject({ ok: false, rejection: { reason: 'bad_terms' } });
		expect(bad({ [a]: g.held(a), [b]: g.held(b) })).toMatchObject({ ok: false, rejection: { reason: 'bad_terms' } });
		expect(bad({ [a]: g.held(b), [b]: g.held(c), [c]: g.held(d), [d]: g.held(a) })).toMatchObject({ ok: false, rejection: { reason: 'bad_terms' } });
		expect(bad({ [b]: g.held(c), [c]: g.held(b) }, a)).toMatchObject({ ok: false, rejection: { reason: 'bad_terms' } });
		// locked gift: build a game where g0 is stolen twice
		const h = toNegotiationWithLock();
		const lockedGift = Object.values(h.state.gifts).find((x) => x.locked)!;
		const holder = Object.values(h.state.seats).find((x) => x.holding === lockedGift.id)!;
		const other = Object.values(h.state.seats).find((x) => x.id !== holder.id)!;
		expect(h.tryRun({ type: 'Propose', offer: 'L', seat: holder.id, terms: { [holder.id]: other.holding!, [other.id]: lockedGift.id } })).toMatchObject({ ok: false, rejection: { reason: 'bad_terms' } });
	});

	it('one completed swap per participant per pass; the cap resets next pass', () => {
		const g = toNegotiation();
		const [a, b, c] = g.state.order;
		g.run({ type: 'Propose', offer: '1', seat: a, terms: { [a]: g.held(b), [b]: g.held(a) } });
		g.run({ type: 'Accept', offer: '1', seat: b });
		g.run({ type: 'Propose', offer: '2', seat: a, terms: { [a]: g.held(c), [c]: g.held(a) } });
		g.run({ type: 'Accept', offer: '2', seat: c });
		expect(g.state.offers['2'].status).toBe('failed');
		expect(g.state.offers['2'].failReason).toMatch(/already swapped/);
		g.run({ type: 'AdvancePass' }, T0 + 20_000);
		expect(g.state.negotiationPass).toBe(2);
		g.run({ type: 'Propose', offer: '3', seat: a, terms: { [a]: g.held(c), [c]: g.held(a) } }, T0 + 20_000);
		g.run({ type: 'Accept', offer: '3', seat: c }, T0 + 20_001);
		expect(g.state.offers['3'].status).toBe('committed');
	});

	it('complete mixed game: finale freezes ownership, reveals under policy, ratings voluntary, nothing mutates', () => {
		const g = toNegotiation(5);
		const [a, b, c] = g.state.order;
		g.run({ type: 'Propose', offer: 'x', seat: a, terms: { [a]: g.held(b), [b]: g.held(c), [c]: g.held(a) } });
		g.run({ type: 'Propose', offer: 'dangling', seat: a, terms: { [a]: g.held(b), [b]: g.held(a) } });
		g.run({ type: 'Accept', offer: 'x', seat: b });
		g.run({ type: 'Accept', offer: 'x', seat: c });
		g.run({ type: 'AdvancePass' }, T0 + 20_000);
		expect(g.state.offers.dangling.status).toBe('expired');
		g.run({ type: 'AdvancePass' }, T0 + 40_000);
		expect(g.state.phase).toBe('finale');
		const frozen = structuredClone(g.state.seats);
		const res = results(g.state)!;
		expect(res).toHaveLength(5);
		expect(new Set(res.map((r) => r.gift)).size).toBe(5);
		expect(res.every((r) => r.contributor !== null)).toBe(true);
		g.run({ type: 'Rate', seat: a, rating: 4 });
		expect(g.tryRun({ type: 'Rate', seat: a, rating: 9 })).toMatchObject({ ok: false, rejection: { reason: 'bad_rating' } });
		expect(results(g.state)!.find((r) => r.seat === a)!.rating).toBe(4);
		for (const cmd of [
			{ type: 'Propose', offer: 'late', seat: a, terms: { [a]: g.held(b), [b]: g.held(a) } },
			{ type: 'Accept', offer: 'x', seat: a },
			{ type: 'Open', seat: a, gift: 'g0' },
			{ type: 'Steal', seat: a, gift: 'g1' },
			{ type: 'AdvancePass' }
		] as Command[]) {
			expect(g.tryRun(cmd)).toMatchObject({ ok: false, rejection: { reason: 'wrong_phase' } });
		}
		expect(g.state.seats).toEqual(frozen);
		expect(replay(g.events)).toEqual(g.state);
		const hidden = toNegotiation(4, { revealContributors: false });
		hidden.run({ type: 'AdvancePass' }, T0 + 20_000);
		hidden.run({ type: 'AdvancePass' }, T0 + 40_000);
		expect(results(hidden.state)!.every((r) => r.contributor === null)).toBe(true);
	});
});

/** 4 seats; g0 opened then stolen twice so it is locked when negotiation starts. */
function toNegotiationWithLock() {
	let s: GameState = createGame();
	const run = (c: Command, now = T0) => {
		const d = decide(s, c, now);
		if (!d.ok) throw new Error(`${c.type} rejected: ${d.rejection.reason}`);
		s = d.state;
	};
	const tryRun = (c: Command, now = T0) => decide(s, c, now);
	for (let i = 0; i < 4; i++) {
		run({ type: 'AddSeat', seat: `s${i}` });
		run({ type: 'SubmitGift', seat: `s${i}`, gift: `g${i}`, value: { amountMinor: 1000, currency: 'USD' } });
		run({ type: 'Ready', seat: `s${i}`, ready: true });
	}
	run({ type: 'Start', seed: 1 });
	const first = s.actor!;
	run({ type: 'Open', seat: first, gift: 'g0' });
	run({ type: 'Steal', seat: s.actor!, gift: 'g0' }); // first displaced
	run({ type: 'Open', seat: first, gift: 'g1' });
	run({ type: 'Steal', seat: s.actor!, gift: 'g0' }); // locked now
	let i = 2;
	while (s.phase === 'draft') run({ type: 'Open', seat: s.actor!, gift: `g${i++}` });
	return { get state() { return s; }, tryRun };
}
