import { describe, expect, it } from 'vitest';
import { track } from './live.js';

describe('client event tracking', () => {
	it('applies in-order, ignores duplicates and older, flags gaps', () => {
		const t = { version: 3 };
		expect(track(t, 4)).toBe('applied');
		expect(track(t, 4)).toBe('duplicate');
		expect(track(t, 2)).toBe('duplicate');
		expect(track(t, 6)).toBe('gap');
		expect(t.version).toBe(4); // a gap does not advance; resync will
		expect(track(t, 5)).toBe('applied');
		expect(track(t, 6)).toBe('applied');
	});
	it('out-of-order delivery converges once the missing event arrives via resync', () => {
		const t = { version: 0 };
		const seen: number[] = [];
		for (const v of [1, 3, 2, 3, 4]) if (track(t, v) === 'applied') seen.push(v);
		// 3 was a gap (ignored), 2 applied, then 3 and 4 applied in order
		expect(seen).toEqual([1, 2, 3, 4]);
	});
});
