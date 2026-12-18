import { describe, expect, it } from 'vitest';
import { narrate, nextChoice } from './narrate.js';
import type { SeatView } from '#lib/engine/projection.js';

const names = { 'seat-1': 'Ana', 'seat-2': 'Ben', 'seat-3': 'Cy' };
const revealed = { g1: { title: 'Robot kit' } };

describe('narration is one public sentence per event', () => {
	it('names people and revealed gifts, keeps mystery gifts mysterious', () => {
		expect(narrate({ type: 'GiftOpened', seat: 'seat-1', gift: 'g1', auto: false }, names, revealed)).toBe('Ana opened “Robot kit”.');
		expect(narrate({ type: 'GiftOpened', seat: 'seat-2', gift: 'g9', auto: true }, names, revealed)).toBe('Ben opened a mystery gift (time ran out, so a random gift was opened).');
		expect(narrate({ type: 'GiftStolen', seat: 'seat-2', from: 'seat-1', gift: 'g1', steals: 1 }, names, revealed)).toBe('Ben stole “Robot kit” from Ana. Ana picks next.');
		expect(narrate({ type: 'SwapCommitted', offer: 'o', terms: { 'seat-1': 'g2', 'seat-3': 'g1' } }, names, revealed)).toBe('Ana and Cy swapped gifts.');
		expect(narrate({ type: 'OfferProposed', offer: 'o', seat: 'seat-1', parties: ['seat-1', 'seat-2', 'seat-3'], expiresAt: 0 }, names, revealed)).toBe('Ana proposed a swap with Ben and Cy.');
		expect(narrate({ type: 'TurnStarted', turn: 1, seat: 'seat-1', deadline: 0 }, names, revealed)).toBeNull();
		expect(narrate({ type: 'GameCancelled', reason: 'host left' }, names, revealed)).toBe('The game was cancelled: host left.');
	});
	it('never includes gift values, offer terms, seeds or preferences', () => {
		const text = JSON.stringify([
			narrate({ type: 'GameStarted', order: ['seat-1', 'seat-2'], seed: 123456 }, names, revealed),
			narrate({ type: 'SwapCommitted', offer: 'o', terms: { 'seat-1': 'g2', 'seat-3': 'g1' } }, names, revealed)
		]);
		expect(text).not.toMatch(/123456|g2|terms|seed/);
	});
	it('explains the next choice for the actor, others and spectators', () => {
		const base = { phase: 'draft', actor: 'seat-1', negotiationPass: 0, limits: { negotiationPasses: 2 }, cancelReason: null } as unknown as SeatView;
		expect(nextChoice({ ...base, me: 'seat-1', legalMoves: [{ type: 'open', gift: 'g2' }, { type: 'steal', gift: 'g1', from: 'seat-2' }] } as SeatView, names, 'seat-1')).toBe('Your move: open a mystery gift, or steal one of the 1 revealed gift you may take.');
		expect(nextChoice(base, names, null)).toBe('Ana is choosing: open a mystery gift or steal a revealed one.');
		expect(nextChoice({ ...base, phase: 'negotiation', negotiationPass: 1 }, names, null)).toMatch(/^Swap round 1 of 2: players may propose swaps/);
	});
});
