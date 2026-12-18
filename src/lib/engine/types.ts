import type { Limits, Money } from './limits.js';

export type SeatId = string;
export type GiftId = string;

export type Phase = 'lobby' | 'draft' | 'negotiation' | 'finale' | 'cancelled';

export type Seat = {
	id: SeatId;
	connected: boolean;
	ready: boolean;
	/** Gift currently held, if any. */
	holding: GiftId | null;
	/** Gift just stolen from this seat; may not be reclaimed immediately. */
	deniedReclaim: GiftId | null;
};

export type Gift = {
	id: GiftId;
	/** Server-only. Never project to other seats before reveal. */
	contributor: SeatId;
	value: Money;
	opened: boolean;
	steals: number;
	locked: boolean;
};

export type OfferId = string;
export type OfferStatus = 'open' | 'committed' | 'rejected' | 'expired' | 'superseded' | 'failed';

export type Offer = {
	id: OfferId;
	proposer: SeatId;
	/** 2 or 3 seats including the proposer. */
	parties: readonly SeatId[];
	/** Seat → gift that seat will hold after the swap. Private to the parties until committed. */
	terms: Readonly<Record<SeatId, GiftId>>;
	approvals: readonly SeatId[];
	/** Parties currently looking at the offer. Public, carries no terms. */
	considering: readonly SeatId[];
	expiresAt: number;
	status: OfferStatus;
	failReason?: string;
};

export type GameState = {
	version: number;
	phase: Phase;
	limits: Limits;
	seats: Readonly<Record<SeatId, Seat>>;
	gifts: Readonly<Record<GiftId, Gift>>;
	/** Shuffled draft order, fixed at start. */
	order: readonly SeatId[];
	/** Index into `order` of the next seat to act after the current chain resolves. */
	orderCursor: number;
	turn: number;
	actor: SeatId | null;
	deadline: number | null;
	negotiationPass: number;
	offers: Readonly<Record<OfferId, Offer>>;
	/** Completed swaps per seat in the current pass. */
	swapsThisPass: Readonly<Record<SeatId, number>>;
	/** Voluntary 1–5 ratings given in the finale. */
	ratings: Readonly<Record<SeatId, number>>;
	cancelReason: string | null;
	seed: number;
};

export type Command =
	| { type: 'AddSeat'; seat: SeatId }
	| { type: 'RemoveSeat'; seat: SeatId }
	| { type: 'SubmitGift'; seat: SeatId; gift: GiftId; value: Money }
	| { type: 'Ready'; seat: SeatId; ready: boolean }
	| { type: 'Start'; seed: number }
	| { type: 'Open'; seat: SeatId; gift: GiftId }
	| { type: 'Steal'; seat: SeatId; gift: GiftId }
	| { type: 'Timeout'; turn: number }
	| { type: 'Disconnect'; seat: SeatId }
	| { type: 'Reconnect'; seat: SeatId }
	| { type: 'Cancel'; reason: string }
	| { type: 'AdvancePass' }
	| { type: 'Propose'; offer: OfferId; seat: SeatId; terms: Record<SeatId, GiftId> }
	| { type: 'Counter'; offer: OfferId; newOffer: OfferId; seat: SeatId; terms: Record<SeatId, GiftId> }
	| { type: 'Consider'; offer: OfferId; seat: SeatId }
	| { type: 'Accept'; offer: OfferId; seat: SeatId }
	| { type: 'Reject'; offer: OfferId; seat: SeatId }
	| { type: 'ExpireOffer'; offer: OfferId }
	| { type: 'Rate'; seat: SeatId; rating: number };

export type Event =
	| { type: 'SeatAdded'; seat: SeatId }
	| { type: 'SeatRemoved'; seat: SeatId }
	| { type: 'GiftSubmitted'; seat: SeatId; gift: GiftId; value: Money }
	| { type: 'SeatReady'; seat: SeatId; ready: boolean }
	| { type: 'GameStarted'; order: readonly SeatId[]; seed: number }
	| { type: 'TurnStarted'; turn: number; seat: SeatId; deadline: number }
	| { type: 'GiftOpened'; seat: SeatId; gift: GiftId; auto: boolean }
	| { type: 'GiftStolen'; seat: SeatId; from: SeatId; gift: GiftId; steals: number }
	| { type: 'GiftLocked'; gift: GiftId }
	| { type: 'TurnTimedOut'; turn: number; seat: SeatId }
	| { type: 'SeatDisconnected'; seat: SeatId }
	| { type: 'SeatReconnected'; seat: SeatId }
	| { type: 'DraftCompleted' }
	| { type: 'PassStarted'; pass: number; deadline: number }
	| { type: 'OfferProposed'; offer: OfferId; seat: SeatId; parties: readonly SeatId[]; terms: Record<SeatId, GiftId>; expiresAt: number }
	| { type: 'OfferSuperseded'; offer: OfferId; by: OfferId }
	| { type: 'OfferConsidered'; offer: OfferId; seat: SeatId }
	| { type: 'OfferAccepted'; offer: OfferId; seat: SeatId }
	| { type: 'OfferRejected'; offer: OfferId; seat: SeatId }
	| { type: 'OfferExpired'; offer: OfferId }
	| { type: 'OfferFailed'; offer: OfferId; reason: string }
	| { type: 'SwapCommitted'; offer: OfferId; terms: Record<SeatId, GiftId> }
	| { type: 'Rated'; seat: SeatId; rating: number }
	| { type: 'Finalized' }
	| { type: 'GameCancelled'; reason: string };

export type Rejection = {
	type: 'Rejected';
	command: Command['type'];
	reason:
		| 'wrong_phase'
		| 'not_your_turn'
		| 'unknown_seat'
		| 'unknown_gift'
		| 'already_opened'
		| 'not_opened'
		| 'locked'
		| 'own_gift'
		| 'immediate_reclaim'
		| 'seat_count'
		| 'missing_gift'
		| 'not_ready'
		| 'over_budget'
		| 'wrong_currency'
		| 'duplicate'
		| 'stale'
		| 'not_due'
		| 'no_legal_move'
		| 'unknown_offer'
		| 'offer_closed'
		| 'not_party'
		| 'expired'
		| 'bad_terms'
		| 'swap_cap'
		| 'bad_rating';
	detail?: string;
};

export type LegalMove = { type: 'open'; gift: GiftId } | { type: 'steal'; gift: GiftId; from: SeatId };

export type Decision = { ok: true; events: Event[]; state: GameState } | { ok: false; rejection: Rejection };
