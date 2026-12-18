import { describe, expect, it } from 'vitest';
import { can, controlledSeats, type GameFacts, type Membership } from './authorize.js';
import type { Principal } from './session.js';

const P = (id: string, kind: Principal['kind'] = 'human'): Principal => ({ id, kind, displayName: id });
const host = P('host'), player = P('player'), spectator = P('spec'), stranger = P('stranger'), agent = P('bot', 'agent'), op = P('op', 'operator'), revoked = P('gone');

const m = (p: Principal, role: Membership['role'], seatId: string | null, controller: string | null = null, left = false): Membership => ({
	principalId: p.id, role, seatId, controllerPrincipalId: controller, left
});

const game = (over: Partial<GameFacts> = {}): GameFacts => ({
	hostPrincipalId: 'host',
	visibility: 'public',
	spectatorsAllowed: true,
	phase: 'draft',
	memberships: [m(host, 'host', 'A'), m(player, 'player', 'B', 'bot'), m(spectator, 'spectator', null), m(revoked, 'player', 'C', null, true)],
	...over
});

describe('role-by-resource permission matrix', () => {
	const g = game();
	const rows: [Principal | null, Parameters<typeof can>[2], boolean][] = [
		[null, { type: 'discover' }, true],
		[null, { type: 'read_public' }, false],
		[stranger, { type: 'read_public' }, true],
		[stranger, { type: 'read_seat', seat: 'A' }, false],
		[host, { type: 'read_seat', seat: 'A' }, true],
		[host, { type: 'read_seat', seat: 'B' }, false],
		[host, { type: 'act', seat: 'A' }, true],
		[host, { type: 'act', seat: 'B' }, false],
		[player, { type: 'act', seat: 'B' }, false], // delegated to bot
		[player, { type: 'read_seat', seat: 'B' }, true], // owner still reads own seat
		[agent, { type: 'act', seat: 'B' }, true],
		[agent, { type: 'act', seat: 'A' }, false],
		[agent, { type: 'read_seat', seat: 'B' }, true],
		[agent, { type: 'join', role: 'player', viaInvite: true }, false],
		[spectator, { type: 'act', seat: 'A' }, false],
		[spectator, { type: 'act', seat: 'B' }, false],
		[spectator, { type: 'read_public' }, true],
		[spectator, { type: 'host' }, false],
		[player, { type: 'host' }, false],
		[host, { type: 'host' }, true],
		[revoked, { type: 'act', seat: 'C' }, false],
		[revoked, { type: 'read_seat', seat: 'C' }, false],
		[revoked, { type: 'leave' }, false],
		[player, { type: 'delegate', seat: 'B' }, true],
		[player, { type: 'delegate', seat: 'A' }, false],
		[host, { type: 'delegate', seat: 'B' }, true],
		[op, { type: 'operate' }, true],
		[op, { type: 'act', seat: 'A' }, false],
		[host, { type: 'operate' }, false]
	];
	for (const [p, action, allow] of rows) {
		it(`${p?.id ?? 'visitor'} ${JSON.stringify(action)} → ${allow}`, () => {
			expect(can(p, g, action).allow).toBe(allow);
		});
	}
	it('spectators have no write path at all', () => {
		const writes: Parameters<typeof can>[2][] = [{ type: 'act', seat: 'A' }, { type: 'host' }, { type: 'delegate', seat: 'A' }, { type: 'operate' }];
		for (const w of writes) expect(can(spectator, g, w).allow).toBe(false);
	});
	it('wrong session / other game: a member of one game is a stranger in another', () => {
		const other = game({ hostPrincipalId: 'someone', memberships: [], spectatorsAllowed: false });
		expect(can(host, other, { type: 'read_public' }).allow).toBe(false);
		expect(can(host, other, { type: 'host' }).allow).toBe(false);
		expect(can(host, other, { type: 'act', seat: 'A' }).allow).toBe(false);
	});
	it('join policy: invite-only when unlisted, spectators per host policy, lobby only', () => {
		const unlisted = game({ visibility: 'unlisted', phase: 'lobby' });
		expect(can(stranger, unlisted, { type: 'join', role: 'player', viaInvite: false }).allow).toBe(false);
		expect(can(stranger, unlisted, { type: 'join', role: 'player', viaInvite: true }).allow).toBe(true);
		expect(can(stranger, game({ spectatorsAllowed: false }), { type: 'join', role: 'spectator', viaInvite: true }).allow).toBe(false);
		expect(can(stranger, game({ phase: 'lobby' }), { type: 'join', role: 'player', viaInvite: false }).allow).toBe(true);
		expect(can(stranger, game({ phase: 'draft' }), { type: 'join', role: 'player', viaInvite: true }).allow).toBe(false);
		expect(can(player, game({ phase: 'lobby' }), { type: 'join', role: 'player', viaInvite: true }).allow).toBe(false);
	});
	it('controlled seats follow the controller, not the owner', () => {
		expect(controlledSeats(g, player)).toEqual([]);
		expect(controlledSeats(g, agent)).toEqual(['B']);
		expect(controlledSeats(g, host)).toEqual(['A']);
	});
});
