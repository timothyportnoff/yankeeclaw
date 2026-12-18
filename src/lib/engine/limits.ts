/** Single source of game limits. Values other than hard bounds are editable proposed defaults. */
export const LIMITS = {
	minSeats: 4,
	maxSeats: 64,
	defaultSeats: 8,
	stealsPerGift: 2,
	negotiationPasses: 2,
	turnMs: 30_000,
	/** Reaction window for negotiation offers (phase 04). */
	offerMs: 20_000,
	budget: { amountMinor: 2500, currency: 'USD' },
	swapsPerPass: 1,
	revealContributors: true,
	/** Hard ceiling on draft moves: every gift is opened once and stolen at most stealsPerGift times. */
	maxDraftMoves: (seats: number, stealsPerGift: number) => seats * (1 + stealsPerGift)
} as const;

export type Limits = {
	stealsPerGift: number;
	negotiationPasses: number;
	turnMs: number;
	offerMs: number;
	budget: Money;
	swapsPerPass: number;
	revealContributors: boolean;
};

export type Money = { amountMinor: number; currency: string };

export const defaultLimits = (): Limits => ({
	stealsPerGift: LIMITS.stealsPerGift,
	negotiationPasses: LIMITS.negotiationPasses,
	turnMs: LIMITS.turnMs,
	offerMs: LIMITS.offerMs,
	budget: { ...LIMITS.budget },
	swapsPerPass: LIMITS.swapsPerPass,
	revealContributors: LIMITS.revealContributors
});
