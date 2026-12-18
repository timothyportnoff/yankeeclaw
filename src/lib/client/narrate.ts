/**
 * Turns public game events into one short sentence each, so a human can follow why an exchange happened.
 * Pure. Uses only public data: names, revealed titles, and the event as the audience was allowed to see it.
 */
import type { PublicView, SeatView } from '#lib/engine/projection.js';
import type { Event } from '#lib/engine/types.js';

export type Names = Record<string, string>;
export type Revealed = Record<string, { title: string }>;

const who = (names: Names, seat: string) => names[seat] ?? seat.replace('seat-', 'Seat #');
const gift = (revealed: Revealed, id: string) => (revealed[id] ? `“${revealed[id].title}”` : 'a mystery gift');
const list = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export function narrate(e: Event | Record<string, unknown>, names: Names, revealed: Revealed, passes = 2): string | null {
	const ev = e as Event;
	switch (ev.type) {
		case 'SeatAdded':
			return `${who(names, ev.seat)} took a seat.`;
		case 'SeatRemoved':
			return `${who(names, ev.seat)} left the room.`;
		case 'GiftSubmitted':
			return `${who(names, ev.seat)} wrapped a gift.`;
		case 'SeatReady':
			return ev.ready ? `${who(names, ev.seat)} is ready.` : `${who(names, ev.seat)} is not ready anymore.`;
		case 'GameStarted': {
			const order = ev.order.map((s) => who(names, s));
			return `The draft begins. Order: ${order.slice(0, 8).join(', ')}${order.length > 8 ? ` and ${order.length - 8} more` : ''}.`;
		}
		case 'TurnStarted':
			return null; // shown live in the status line
		case 'GiftOpened':
			return `${who(names, ev.seat)} opened ${gift(revealed, ev.gift)}${ev.auto ? ' (time ran out, so a random gift was opened).' : '.'}`;
		case 'GiftStolen':
			return `${who(names, ev.seat)} stole ${gift(revealed, ev.gift)} from ${who(names, ev.from)}. ${who(names, ev.from)} picks next.`;
		case 'GiftLocked':
			return `${gift(revealed, ev.gift)} has been stolen twice and is now safe.`;
		case 'TurnTimedOut':
			return null; // merged into the automatic open
		case 'SeatDisconnected':
			return `${who(names, ev.seat)} disconnected. Their turns resolve by timeout.`;
		case 'SeatReconnected':
			return `${who(names, ev.seat)} is back.`;
		case 'DraftCompleted':
			return 'Everyone holds a gift. Swap talks begin.';
		case 'PassStarted':
			return `Swap round ${ev.pass} of ${passes} started.`;
		case 'OfferProposed': {
			const others = ev.parties.filter((p) => p !== ev.seat).map((p) => who(names, p));
			return `${who(names, ev.seat)} proposed a swap with ${list(others)}.`;
		}
		case 'OfferConsidered':
			return `${who(names, ev.seat)} is looking at an offer.`;
		case 'OfferAccepted':
			return `${who(names, ev.seat)} agreed to a swap.`;
		case 'OfferRejected':
			return `${who(names, ev.seat)} declined a swap.`;
		case 'OfferSuperseded':
			return 'An offer was answered with a counteroffer.';
		case 'OfferExpired':
			return 'An offer expired unanswered.';
		case 'OfferFailed':
			return `A swap fell through: ${ev.reason}.`;
		case 'SwapCommitted':
			return `${list(Object.keys(ev.terms).map((s) => who(names, s)))} swapped gifts.`;
		case 'Rated':
			return null;
		case 'Finalized':
			return 'The exchange is settled. Everyone keeps what they hold.';
		case 'GameCancelled':
			return `The game was cancelled: ${ev.reason}.`;
		default:
			return null;
	}
}

/** What happens next, in one sentence, for this viewer. */
export function nextChoice(view: PublicView | SeatView, names: Names, mySeat: string | null): string {
	const me = mySeat && 'legalMoves' in view ? (view as SeatView) : null;
	switch (view.phase) {
		case 'lobby':
			return 'Waiting in the lobby. The host starts the draft when every seat is ready.';
		case 'draft': {
			if (me && view.actor === mySeat) {
				const steals = me.legalMoves.filter((m) => m.type === 'steal').length;
				return steals ? `Your move: open a mystery gift, or steal one of the ${steals} revealed gift${steals > 1 ? 's' : ''} you may take.` : 'Your move: open a mystery gift.';
			}
			return `${who(names, view.actor ?? '')} is choosing: open a mystery gift or steal a revealed one.`;
		}
		case 'negotiation':
			return me
				? `Swap round ${view.negotiationPass} of ${view.limits.negotiationPasses}: propose a swap or answer offers sent to you. Unanswered offers expire; nobody has to trade.`
				: `Swap round ${view.negotiationPass} of ${view.limits.negotiationPasses}: players may propose swaps. Nobody has to trade.`;
		case 'finale':
			return me ? 'The exchange is settled. Rate it if you like.' : 'The exchange is settled.';
		case 'cancelled':
			return `Cancelled: ${view.cancelReason ?? 'by the host'}.`;
	}
}
