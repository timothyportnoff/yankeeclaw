import type { GameState, SeatId } from './types.js';

/**
 * Virtual fulfillment: one buyer per recipient, one purchase per buyer, nobody buys their own gift.
 * Deterministic rotation over the sorted seat list: seat i buys for seat i+1. With ≥ 2 seats this is a
 * derangement, so self-purchase is impossible and every recipient has exactly one buyer.
 */
export function assignBuyers(s: GameState): { recipient: SeatId; gift: string; buyer: SeatId }[] {
	const seats = Object.values(s.seats)
		.filter((x) => x.holding)
		.map((x) => x.id)
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	if (seats.length < 2) return [];
	return seats.map((recipient, i) => ({ recipient, gift: s.seats[recipient].holding!, buyer: seats[(i + seats.length - 1) % seats.length] }));
}
