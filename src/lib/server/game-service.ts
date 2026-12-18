/**
 * Authoritative game service. Every entry point derives the actor from the session, checks the permission
 * matrix, runs the engine inside a transaction and returns only audience-safe data.
 */
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { LIMITS } from '#lib/engine/limits.js';
import { lobbyCard, publicEvent, publicView, seatEvent, seatView } from '#lib/engine/projection.js';
import type { Command, GameState, SeatId } from '#lib/engine/types.js';
import { ServiceError } from './api.js';
import { can, controlledSeats, type GameFacts, type Membership } from './auth/authorize.js';
import { redeemGrant } from './auth/grants.js';
import type { Session } from './auth/session.js';
import type { Sql, Tx } from './db/client.js';
import { commitIn, createGameRow, loadEvents, type CommitResult } from './db/store.js';
import { syncTimer } from './timers.js';

export type Published = { gameId: string; result: CommitResult };
/** Phase 10 subscribes here. Only committed results are ever passed. */
export const listeners = new Set<(p: Published) => void>();
const publish = (gameId: string, result: CommitResult) => listeners.forEach((l) => l({ gameId, result }));

const money = z.object({ amountMinor: z.number().int().min(0).max(1_000_000), currency: z.string().length(3) });
const seat = z.string().min(1).max(16);
const gift = z.string().min(1).max(32);
const offerId = z.string().min(1).max(64);

export const createGameSchema = z.object({
	name: z.string().trim().min(1).max(60),
	visibility: z.enum(['public', 'unlisted']).default('public'),
	spectatorsAllowed: z.boolean().default(true),
	limits: z
		.object({
			stealsPerGift: z.number().int().min(1).max(5).optional(),
			negotiationPasses: z.number().int().min(0).max(5).optional(),
			turnMs: z.number().int().min(10_000).max(300_000).optional(),
			offerMs: z.number().int().min(10_000).max(300_000).optional(),
			budget: money.optional(),
			revealContributors: z.boolean().optional()
		})
		.optional()
});

export const joinSchema = z.object({ role: z.enum(['player', 'spectator']).default('player'), invite: z.string().max(200).optional() });

/** Commands a client may send. Seat is always re-derived from the session; a mismatching seat is rejected. */
export const clientCommandSchema = z.discriminatedUnion('type', [
	z.object({ type: z.literal('Open'), seat, gift }),
	z.object({ type: z.literal('Steal'), seat, gift }),
	z.object({ type: z.literal('Propose'), seat, offer: offerId, terms: z.record(seat, gift) }),
	z.object({ type: z.literal('Counter'), seat, offer: offerId, newOffer: offerId, terms: z.record(seat, gift) }),
	z.object({ type: z.literal('Consider'), seat, offer: offerId }),
	z.object({ type: z.literal('Accept'), seat, offer: offerId }),
	z.object({ type: z.literal('Reject'), seat, offer: offerId }),
	z.object({ type: z.literal('Rate'), seat, rating: z.number().int().min(1).max(5) }),
	z.object({ type: z.literal('Ready'), seat, ready: z.boolean() }),
	z.object({
		type: z.literal('SubmitGift'),
		seat,
		value: money,
		title: z.string().trim().min(1).max(80),
		description: z.string().trim().max(500).default(''),
		sourceUrl: z.string().url().max(500).optional(),
		privateNote: z.string().trim().max(500).optional()
	}),
	z.object({ type: z.literal('Cancel'), reason: z.string().trim().max(120).default('cancelled by host') })
]);
export type ClientCommand = z.infer<typeof clientCommandSchema>;

export const actionSchema = z.object({
	idempotencyKey: z.string().min(1).max(64),
	expectedVersion: z.number().int().min(0).optional(),
	command: clientCommandSchema
});

type GameRow = {
	id: string;
	name: string;
	visibility: 'public' | 'unlisted';
	spectators_allowed: boolean;
	host_principal_id: string;
	version: string;
	state: GameState;
	created_at: Date;
};

async function facts(tx: Tx | Sql, gameId: string, lock = false) {
	const [g] = lock
		? await tx<GameRow[]>`select id, name, visibility, spectators_allowed, host_principal_id, version, state, created_at from games where id = ${gameId} for update`
		: await tx<GameRow[]>`select id, name, visibility, spectators_allowed, host_principal_id, version, state, created_at from games where id = ${gameId}`;
	if (!g) throw new ServiceError(404, 'not_found');
	const rows = await tx<{ principal_id: string; role: Membership['role']; seat_id: string | null; controller_principal_id: string | null; left_at: Date | null }[]>`
		select principal_id, role, seat_id, controller_principal_id, left_at from memberships where game_id = ${gameId}`;
	const f: GameFacts = {
		hostPrincipalId: g.host_principal_id,
		visibility: g.visibility,
		spectatorsAllowed: g.spectators_allowed,
		phase: g.state.phase,
		memberships: rows.map((r) => ({ principalId: r.principal_id, role: r.role, seatId: r.seat_id, controllerPrincipalId: r.controller_principal_id, left: r.left_at !== null }))
	};
	return { game: g, facts: f };
}

const actorOf = (s: Session) => ({ principalId: s.principal.id, sessionId: s.id });

function must(v: ReturnType<typeof can>, status = 403) {
	if (!v.allow) throw new ServiceError(status, 'forbidden', v.reason);
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function gameIdOf(raw: string) {
	if (!isUuid(raw)) throw new ServiceError(404, 'not_found');
	return raw;
}

export async function createGame(sql: Sql, session: Session, input: z.infer<typeof createGameSchema>) {
	if (session.principal.kind !== 'human') throw new ServiceError(403, 'forbidden', 'only humans host games');
	return sql.begin(async (tx) => {
		const id = await createGameRow(tx as unknown as Sql, { name: input.name, hostPrincipalId: session.principal.id, visibility: input.visibility, spectatorsAllowed: input.spectatorsAllowed, limits: input.limits });
		const seatId = 'seat-1';
		await tx`insert into memberships (game_id, principal_id, role, seat_id) values (${id}, ${session.principal.id}, 'host', ${seatId})`;
		const r = await commitIn(tx, id, actorOf(session), 'create', { type: 'AddSeat', seat: seatId }, Date.now());
		if (!r.ok) throw new ServiceError(500, 'internal');
		return { id, seat: seatId };
	});
}

export async function discover(sql: Sql, cursor: string | null, limit: number) {
	const n = Math.min(Math.max(limit || 20, 1), 50);
	const before = cursor && !Number.isNaN(Date.parse(cursor)) ? new Date(cursor) : new Date('2999-01-01');
	const rows = await sql<GameRow[]>`
		select id, name, visibility, spectators_allowed, host_principal_id, version, state, created_at from games
		where visibility = 'public' and status = 'lobby' and created_at < ${before}
		order by created_at desc limit ${n + 1}`;
	const page = rows.slice(0, n);
	return {
		games: page.map((g) => lobbyCard(g.state, { id: g.id, name: g.name, spectatorsAllowed: g.spectators_allowed, createdAt: g.created_at.toISOString() })),
		nextCursor: rows.length > n ? page.at(-1)!.created_at.toISOString() : null
	};
}

export async function readGame(sql: Sql, session: Session | null, rawId: string) {
	const gameId = gameIdOf(rawId);
	const { game, facts: f } = await facts(sql, gameId);
	must(can(session?.principal ?? null, f, { type: 'read_public' }), session ? 403 : 401);
	const mine = controlledSeats(f, session?.principal ?? null);
	const me = session ? f.memberships.find((m) => m.principalId === session.principal.id && !m.left) : null;
	const view = (mine.length === 1 && seatView(game.state, mine[0])) || publicView(game.state);
	return {
		id: game.id,
		name: game.name,
		visibility: game.visibility,
		spectatorsAllowed: game.spectators_allowed,
		role: me?.role ?? (session ? 'visitor' : 'anonymous'),
		isHost: !!session && game.host_principal_id === session.principal.id,
		mySeats: mine,
		view
	};
}

export async function join(sql: Sql, session: Session, rawId: string, input: z.infer<typeof joinSchema>) {
	const gameId = gameIdOf(rawId);
	return sql.begin(async (tx) => {
		// Lock the game row first: final-seat admission is decided under this lock.
		const { game, facts: f } = await facts(tx, gameId, true);
		let viaInvite = false;
		let role = input.role;
		if (input.invite) {
			const g = await redeemGrant(tx as unknown as Sql, input.invite, session.principal.id, 'invite');
			if (!g || g.gameId !== gameId) throw new ServiceError(403, 'invalid_invite');
			viaInvite = true;
			role = g.role;
		}
		must(can(session.principal, f, { type: 'join', role, viaInvite }));
		if (role === 'spectator') {
			await tx`insert into memberships (game_id, principal_id, role) values (${gameId}, ${session.principal.id}, 'spectator')`;
			return { seat: null, role };
		}
		const taken = new Set(f.memberships.filter((m) => !m.left && m.seatId).map((m) => m.seatId!));
		if (taken.size >= LIMITS.maxSeats) throw new ServiceError(409, 'full');
		let seatId = '';
		for (let i = 1; i <= LIMITS.maxSeats; i++) if (!taken.has(`seat-${i}`)) { seatId = `seat-${i}`; break; }
		await tx`insert into memberships (game_id, principal_id, role, seat_id) values (${gameId}, ${session.principal.id}, 'player', ${seatId})`;
		const r = await commitIn(tx, gameId, actorOf(session), `join:${session.principal.id}`, { type: 'AddSeat', seat: seatId }, Date.now());
		if (!r.ok) throw new ServiceError(409, r.rejection.reason === 'seat_count' ? 'full' : r.rejection.reason);
		void game;
		return { seat: seatId, role };
	});
}

export async function leave(sql: Sql, session: Session, rawId: string) {
	const gameId = gameIdOf(rawId);
	return sql.begin(async (tx) => {
		const { game, facts: f } = await facts(tx, gameId, true);
		must(can(session.principal, f, { type: 'leave' }));
		const me = f.memberships.find((m) => m.principalId === session.principal.id && !m.left)!;
		await tx`update memberships set left_at = now() where game_id = ${gameId} and principal_id = ${session.principal.id}`;
		if (!me.seatId) return { ok: true };
		// Lobby: the seat disappears. In play: the seat stays and times out until someone reconnects or takes over.
		const cmd: Command = game.state.phase === 'lobby' ? { type: 'RemoveSeat', seat: me.seatId } : { type: 'Disconnect', seat: me.seatId };
		const r = await commitIn(tx, gameId, actorOf(session), `leave:${Date.now()}`, cmd, Date.now());
		if (r.ok) await syncTimer(tx, gameId, r.state);
		return { ok: true };
	});
}

export async function start(sql: Sql, session: Session, rawId: string) {
	const gameId = gameIdOf(rawId);
	const result = await sql.begin(async (tx) => {
		const { facts: f } = await facts(tx, gameId, true);
		must(can(session.principal, f, { type: 'host' }));
		const r = await commitIn(tx, gameId, actorOf(session), `start:${randomInt(1e9)}`, { type: 'Start', seed: randomInt(2 ** 31) }, Date.now());
		if (!r.ok) throw new ServiceError(409, r.rejection.reason, r.rejection.detail);
		await syncTimer(tx, gameId, r.state);
		return r;
	});
	publish(gameId, result);
	return { version: result.ok ? result.version : null };
}

export async function act(sql: Sql, session: Session, rawId: string, input: z.infer<typeof actionSchema>) {
	const gameId = gameIdOf(rawId);
	const now = Date.now();
	const result = await sql.begin(async (tx) => {
		const { facts: f } = await facts(tx, gameId, true);
		const c = input.command;
		if (c.type === 'Cancel') must(can(session.principal, f, { type: 'host' }));
		else must(can(session.principal, f, { type: 'act', seat: c.seat }));
		let cmd: Command;
		if (c.type === 'SubmitGift') {
			const giftId = await upsertGiftPrivate(tx, gameId, c);
			cmd = { type: 'SubmitGift', seat: c.seat, gift: giftId, value: c.value };
		} else cmd = c as Command;
		const r = await commitIn(tx, gameId, actorOf(session), input.idempotencyKey, cmd, now, input.expectedVersion);
		if (r.ok) await syncTimer(tx, gameId, r.state);
		return r;
	});
	if (result.ok && !result.replayed) publish(gameId, result);
	const mine = input.command.type === 'Cancel' ? null : input.command.seat;
	if (!result.ok) return { ok: false as const, rejection: result.rejection, version: result.version, replayed: result.replayed };
	return { ok: true as const, version: result.version, replayed: result.replayed, events: result.events.map((e) => (mine ? seatEvent(e, mine) : publicEvent(e))) };
}

/** Sensitive gift fields go to gift_private; the engine only ever sees the id and value. */
async function upsertGiftPrivate(tx: Tx, gameId: string, c: Extract<ClientCommand, { type: 'SubmitGift' }>) {
	const [existing] = await tx<{ gift_id: string }[]>`select gift_id from gift_private where game_id = ${gameId} and seat_id = ${c.seat}`;
	const giftId = existing?.gift_id ?? `gift-${randomInt(1e9).toString(36)}`;
	await tx`
		insert into gift_private (game_id, seat_id, gift_id, title, description, source_url, private_note)
		values (${gameId}, ${c.seat}, ${giftId}, ${c.title}, ${c.description}, ${c.sourceUrl ?? null}, ${c.privateNote ?? null})
		on conflict (game_id, seat_id) do update set title = excluded.title, description = excluded.description,
			source_url = excluded.source_url, private_note = excluded.private_note, updated_at = now()`;
	return giftId;
}

export async function events(sql: Sql, session: Session | null, rawId: string, after: number) {
	const gameId = gameIdOf(rawId);
	const { facts: f } = await facts(sql, gameId);
	must(can(session?.principal ?? null, f, { type: 'read_public' }), session ? 403 : 401);
	const mine = controlledSeats(f, session?.principal ?? null);
	const rows = await loadEvents(sql, gameId, Math.max(0, after));
	const seatId: SeatId | null = mine.length === 1 ? mine[0] : null;
	return rows.slice(0, 500).map((r) => ({ version: r.version, event: seatId ? seatEvent(r.event, seatId) : publicEvent(r.event) }));
}

/** My own gift details (title etc.) — only for the seat's owner or controller. */
export async function myGift(sql: Sql, session: Session, rawId: string, seatId: string) {
	const gameId = gameIdOf(rawId);
	const { facts: f } = await facts(sql, gameId);
	must(can(session.principal, f, { type: 'read_seat', seat: seatId }));
	const [row] = await sql<{ gift_id: string; title: string; description: string; source_url: string | null; private_note: string | null }[]>`
		select gift_id, title, description, source_url, private_note from gift_private where game_id = ${gameId} and seat_id = ${seatId}`;
	return row ? { giftId: row.gift_id, title: row.title, description: row.description, sourceUrl: row.source_url, privateNote: row.private_note } : null;
}
