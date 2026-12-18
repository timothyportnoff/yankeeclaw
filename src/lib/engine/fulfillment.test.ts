import { describe, expect, it } from 'vitest';
import { assignBuyers } from './fulfillment.js';
import { createGame, decide } from './engine.js';
import type { Command, GameState } from './types.js';

function finished(n: number): GameState {
	let s = createGame();
	const run = (c: Command, now = 1) => {
		const d = decide(s, c, now);
		if (!d.ok) throw new Error(d.rejection.reason);
		s = d.state;
	};
	for (let i = 0; i < n; i++) {
		run({ type: 'AddSeat', seat: `seat-${i + 1}` });
		run({ type: 'SubmitGift', seat: `seat-${i + 1}`, gift: `g${i}`, value: { amountMinor: 1, currency: 'USD' } });
		run({ type: 'Ready', seat: `seat-${i + 1}`, ready: true });
	}
	run({ type: 'Start', seed: n });
	let i = 0;
	while (s.phase === 'draft') run({ type: 'Open', seat: s.actor!, gift: `g${i++}` });
	run({ type: 'AdvancePass' }, 1e9);
	run({ type: 'AdvancePass' }, 2e9);
	return s;
}

describe('virtual buyer assignment', () => {
	for (const n of [4, 5, 17, 64]) {
		it(`is one-to-one with no self-purchase at ${n} seats`, () => {
			const s = finished(n);
			const a = assignBuyers(s);
			expect(a).toHaveLength(n);
			expect(new Set(a.map((x) => x.recipient)).size).toBe(n);
			expect(new Set(a.map((x) => x.buyer)).size).toBe(n);
			expect(new Set(a.map((x) => x.gift)).size).toBe(n);
			for (const x of a) expect(x.buyer).not.toBe(x.recipient);
			expect(assignBuyers(s)).toEqual(a); // deterministic
		});
	}
});
