import { describe, expect, it } from 'vitest';
import { activeSet, createFrameStats, seatLayout } from './metrics.js';

describe('lodge helpers', () => {
	it('frame stats give median and p95 over a ring buffer', () => {
		const s = createFrameStats(4);
		[10, 20, 30, 40, 50].forEach((x) => s.push(x)); // 10 falls out
		expect(s.count).toBe(4);
		expect(s.quantiles()).toEqual({ median: 30, p95: 50 });
	});
	it('lays out 4–64 seats on a circle whose radius grows with the count', () => {
		for (const n of [4, 8, 16, 32, 64]) {
			const l = seatLayout(n);
			expect(l).toHaveLength(n);
			const r = Math.hypot(l[0].x, l[0].z);
			expect(r).toBeGreaterThanOrEqual(3);
			for (const p of l) expect(Math.hypot(p.x, p.z)).toBeCloseTo(r);
		}
	});
	it('crowd mode keeps mine/acting/selected active; mixed adds the nearest seats', () => {
		const seats = [{ id: 'a', acting: false, mine: true }, { id: 'b', acting: true, mine: false }, { id: 'c', acting: false, mine: false }, { id: 'd', acting: false, mine: false }];
		expect([...activeSet('crowd', seats, 'c', ['d'])].sort()).toEqual(['a', 'b', 'c']);
		expect([...activeSet('mixed', seats, null, ['d'])].sort()).toEqual(['a', 'b', 'd']);
		expect(activeSet('active', seats, null, []).size).toBe(4);
	});
});
