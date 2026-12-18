import { describe, expect, it } from 'vitest';
import { createGame, decide } from './engine.js';
import { forbiddenKeys, publicView, seatView } from './projection.js';
import type { Command, GameState } from './types.js';

const T0 = 1;
function game(n = 4) {
	let s: GameState = createGame();
	const run = (c: Command, now = T0) => {
		const d = decide(s, c, now);
		if (!d.ok) throw new Error(d.rejection.reason);
		s = d.state;
	};
	for (let i = 0; i < n; i++) {
		run({ type: 'AddSeat', seat: `s${i}` });
		run({ type: 'SubmitGift', seat: `s${i}`, gift: `g${i}`, value: { amountMinor: 100, currency: 'USD' } });
		run({ type: 'Ready', seat: `s${i}`, ready: true });
	}
	run({ type: 'Start', seed: 5 });
	let i = 0;
	while (s.phase === 'draft') run({ type: 'Open', seat: s.actor!, gift: `g${i++}` });
	const [a, b, c] = s.order;
	run({ type: 'Propose', offer: 'o', seat: a, terms: { [a]: s.seats[b].holding!, [b]: s.seats[a].holding! } });
	return { s, a, b, c };
}

const HIDDEN = ['contributor', 'seed', 'terms', 'approvals', 'source_url', 'private_note', 'buyer_principal_id'];

describe('projections omit hidden data recursively', () => {
	it('public view has no contributors, seed, or offer terms', () => {
		const { s } = game();
		expect(forbiddenKeys(publicView(s), HIDDEN)).toEqual([]);
		expect(JSON.stringify(publicView(s))).not.toMatch(/"contributor"/);
	});
	it('seat view shows terms only for offers I am party to', () => {
		const { s, a, c } = game();
		const mine = seatView(s, a)!;
		expect(mine.myOffers).toHaveLength(1);
		expect(mine.myOffers[0].terms).toBeDefined();
		const outsider = seatView(s, c)!;
		expect(outsider.myOffers).toEqual([]);
		expect(forbiddenKeys(outsider, ['contributor', 'seed', 'terms'])).toEqual([]);
		expect(outsider.offers[0]).toMatchObject({ id: 'o', approvedCount: 1 });
		expect(seatView(s, 'nobody')).toBeNull();
	});
	it('reveals contributors only in the finale and only under policy', () => {
		const { s } = game();
		expect(publicView(s).results).toBeNull();
		let t = s;
		for (const c of [{ type: 'AdvancePass' }, { type: 'AdvancePass' }] as Command[]) {
			const d = decide(t, c, 10_000_000);
			if (d.ok) t = d.state;
		}
		expect(t.phase).toBe('finale');
		expect(publicView(t).results!.every((r) => r.contributor)).toBe(true);
	});
});
