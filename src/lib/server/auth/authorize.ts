/**
 * Pure permission matrix. Inputs are facts already loaded by the caller; nothing here touches the database.
 * Seat identity (membership.seatId) is separate from who controls it (membership.controllerPrincipalId).
 */
import type { Principal } from './session.js';

export type Role = 'host' | 'player' | 'spectator';

export type Membership = {
	principalId: string;
	role: Role;
	seatId: string | null;
	controllerPrincipalId: string | null;
	left: boolean;
};

export type GameFacts = {
	hostPrincipalId: string;
	visibility: 'public' | 'unlisted';
	spectatorsAllowed: boolean;
	phase: string;
	memberships: readonly Membership[];
};

export type Action =
	| { type: 'discover' }
	| { type: 'read_public' }
	| { type: 'read_seat'; seat: string }
	| { type: 'act'; seat: string }
	| { type: 'join'; role: Role; viaInvite: boolean }
	| { type: 'leave' }
	| { type: 'host' } // start, cancel, settings, kick, spectator policy
	| { type: 'delegate'; seat: string } // hand a seat to an agent or take it back
	| { type: 'operate' }; // operator-only maintenance

export type Verdict = { allow: true } | { allow: false; reason: string };

const deny = (reason: string): Verdict => ({ allow: false, reason });
const ALLOW: Verdict = { allow: true };

export function membershipOf(game: GameFacts, principal: Principal | null) {
	return principal ? (game.memberships.find((m) => m.principalId === principal.id && !m.left) ?? null) : null;
}

export function controlledSeats(game: GameFacts, principal: Principal | null): string[] {
	if (!principal) return [];
	return game.memberships
		.filter((m) => !m.left && m.seatId && (m.controllerPrincipalId ?? m.principalId) === principal.id)
		.map((m) => m.seatId!);
}

export function can(principal: Principal | null, game: GameFacts, action: Action): Verdict {
	if (principal?.kind === 'operator') return action.type === 'act' || action.type === 'read_seat' ? deny('operators do not play') : ALLOW;
	const me = membershipOf(game, principal);
	const isHost = !!principal && game.hostPrincipalId === principal.id && me?.role === 'host';
	switch (action.type) {
		case 'discover':
			return ALLOW; // safe lobby metadata only; the projection decides what that is
		case 'read_public':
			if (me) return ALLOW;
			if (!principal) return deny('sign in to watch');
			return game.spectatorsAllowed && game.visibility === 'public' ? ALLOW : deny('not a member');
		case 'read_seat': {
			if (!principal) return deny('not signed in');
			return controlledSeats(game, principal).includes(action.seat) || (me?.seatId === action.seat) ? ALLOW : deny('not your seat');
		}
		case 'act': {
			if (!principal) return deny('not signed in');
			if (!me && principal.kind !== 'agent') return deny('not a member');
			if (me?.role === 'spectator') return deny('spectators cannot act');
			// Only the current controller acts. A seat owner who delegated the seat must take it back first.
			return controlledSeats(game, principal).includes(action.seat) ? ALLOW : deny('not the controller of this seat');
		}
		case 'join': {
			if (!principal) return deny('not signed in');
			if (principal.kind === 'agent') return deny('agents join only by pairing to a seat');
			if (me) return deny('already a member');
			if (action.role === 'spectator') return game.spectatorsAllowed ? ALLOW : deny('host disabled spectators');
			if (game.phase !== 'lobby') return deny('game already started');
			return action.viaInvite || game.visibility === 'public' ? ALLOW : deny('invitation required');
		}
		case 'leave':
			return me ? ALLOW : deny('not a member');
		case 'host':
			return isHost ? ALLOW : deny('host only');
		case 'delegate': {
			if (!me) return deny('not a member');
			return me.seatId === action.seat || isHost ? ALLOW : deny('only the seat owner or host can delegate');
		}
		case 'operate':
			return deny('operator only');
	}
}
