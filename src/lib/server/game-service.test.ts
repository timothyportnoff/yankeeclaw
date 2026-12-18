import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createPrincipal, createSession, resolveSession, type Session } from './auth/session.js';
import { createGrant } from './auth/grants.js';
import { act, createGame, discover, events, join, leave, listeners, myGift, readGame, start } from './game-service.js';
import { actionSchema, createGameSchema } from './game-service.js';
import { readJson, ServiceError } from './api.js';
import { runDueTimers, systemActor } from './timers.js';
import { forbiddenKeys } from '#lib/engine/projection.js';
import type { SeatView } from '#lib/engine/projection.js';

const URL = process.env.DATABASE_URL_TEST;
const HIDDEN = ['contributor', 'seed', 'terms', 'approvals', 'source_url', 'private_note', 'buyer_principal_id', 'token_hash', 'password'];

describe.skipIf(!URL)('game service (disposable database)', () => {
	let sql: Sql;
	const schema = `svc_${Date.now().toString(36)}`;
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`, );
		await migrate(sql);
	});
	afterAll(() => sql?.end());

	async function human(name: string): Promise<Session> {
		const p = await createPrincipal(sql, 'human', name);
		const { token } = await createSession(sql, p.id);
		return (await resolveSession(sql, token))!;
	}
	const key = (() => { let n = 0; return () => `k${++n}`; })();
	const gift = (seat: string, title = 'Mug') => ({ type: 'SubmitGift' as const, seat, value: { amountMinor: 1500, currency: 'USD' }, title, description: 'a mug', sourceUrl: 'https://example.test/mug', privateNote: 'secret note' });

	async function lobbyOf(n: number, name = 'room') {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name }));
		const players: { s: Session; seat: string }[] = [{ s: host, seat: g.seat }];
		for (let i = 1; i < n; i++) {
			const s = await human(`p${i}`);
			const j = await join(sql, s, g.id, { role: 'player' });
			players.push({ s, seat: j.seat! });
		}
		for (const p of players) {
			await act(sql, p.s, g.id, { idempotencyKey: key(), command: gift(p.seat) });
			await act(sql, p.s, g.id, { idempotencyKey: key(), command: { type: 'Ready', seat: p.seat, ready: true } });
		}
		return { id: g.id, host, players };
	}

	it('complete four-seat session through draft, negotiation and finale with audience-safe reads', async () => {
		const { id, host, players } = await lobbyOf(4);
		const spectator = await human('watcher');
		await join(sql, spectator, id, { role: 'spectator' });
		const published: string[] = [];
		const l = (p: { gameId: string }) => published.push(p.gameId);
		listeners.add(l);
		await start(sql, host, id);
		let view = (await readGame(sql, spectator, id)).view;
		expect(view.phase).toBe('draft');
		expect(forbiddenKeys(view, HIDDEN)).toEqual([]);
		// play: each actor opens the first legal gift
		let guard = 0;
		while (view.phase === 'draft' && guard++ < 20) {
			const actor = players.find((p) => p.seat === view.actor)!;
			const mine = (await readGame(sql, actor.s, id)).view as SeatView;
			expect(mine.legalMoves.length).toBeGreaterThan(0);
			expect(mine.deadline).toBeGreaterThan(Date.now() - 1000);
			const m = mine.legalMoves.find((x) => x.type === 'open')!;
			const r = await act(sql, actor.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: actor.seat, gift: m.gift } });
			expect(r.ok).toBe(true);
			view = (await readGame(sql, spectator, id)).view;
		}
		expect(view.phase).toBe('negotiation');
		// a spectator cannot act, a player cannot act for another seat
		await expect(act(sql, spectator, id, { idempotencyKey: key(), command: { type: 'Accept', seat: players[0].seat, offer: 'x' } })).rejects.toMatchObject({ status: 403 });
		await expect(act(sql, players[1].s, id, { idempotencyKey: key(), command: { type: 'Consider', seat: players[0].seat, offer: 'x' } })).rejects.toMatchObject({ status: 403 });
		// negotiation: bilateral swap, terms hidden from third parties
		const [a, b, c] = players;
		const va = (await readGame(sql, a.s, id)).view as SeatView;
		const terms = { [a.seat]: view.seats.find((s) => s.id === b.seat)!.holding!, [b.seat]: va.seats.find((s) => s.id === a.seat)!.holding! };
		await act(sql, a.s, id, { idempotencyKey: key(), command: { type: 'Propose', seat: a.seat, offer: 'o1', terms } });
		const vc = (await readGame(sql, c.s, id)).view as SeatView;
		expect(vc.offers[0]).toMatchObject({ id: 'o1', parties: [a.seat, b.seat].sort() });
		expect(forbiddenKeys(vc, ['terms'])).toEqual([]);
		const evC = await events(sql, c.s, id, 0);
		expect(forbiddenKeys(evC, ['terms', 'seed'])).toEqual([]);
		expect(forbiddenKeys(evC.filter((e) => (e.event as { seat?: string }).seat !== c.seat), ['value'])).toEqual([]);
		expect(evC.some((e) => (e.event as { type: string }).type === 'GiftSubmitted' && !('gift' in (e.event as object)))).toBe(true);
		const evB = await events(sql, b.s, id, 0);
		expect(evB.some((e) => (e.event as { type: string; terms?: unknown }).type === 'OfferProposed' && e.event && 'terms' in (e.event as object))).toBe(true);
		await act(sql, b.s, id, { idempotencyKey: key(), command: { type: 'Accept', seat: b.seat, offer: 'o1' } });
		view = (await readGame(sql, spectator, id)).view;
		expect(view.seats.find((s) => s.id === a.seat)!.holding).toBe(terms[a.seat]);
		// finale via timers (two passes)
		const system = await systemActor(sql);
		const far = Date.now() + 10 * 60_000;
		const mine = (ids: string[]) => ids.filter((x) => x === id).length;
		expect(mine(await runDueTimers(sql, system, far))).toBe(1);
		expect(mine(await runDueTimers(sql, system, far))).toBe(0); // fired at most once
		await sql`update timers set due_at = now() - interval '1 second' where game_id = ${id}`;
		expect(mine(await runDueTimers(sql, system, far))).toBe(1);
		view = (await readGame(sql, spectator, id)).view;
		expect(view.phase).toBe('finale');
		expect(view.results).toHaveLength(4);
		const myG = await myGift(sql, a.s, id, a.seat);
		expect(myG?.privateNote).toBe('secret note');
		await expect(myGift(sql, b.s, id, a.seat)).rejects.toMatchObject({ status: 403 });
		expect(published.length).toBeGreaterThan(4);
		listeners.delete(l);
	});

	it('two concurrent games do not interfere; discovery lists only public lobbies', async () => {
		const g1 = await lobbyOf(4, 'alpha');
		const g2 = await lobbyOf(4, 'beta');
		await start(sql, g1.host, g1.id);
		const v2 = (await readGame(sql, g2.host, g2.id)).view;
		expect(v2.phase).toBe('lobby');
		await expect(readGame(sql, g2.players[1].s, g1.id)).resolves.toMatchObject({ role: 'visitor', mySeats: [] });
		await expect(act(sql, g2.players[1].s, g1.id, { idempotencyKey: key(), command: { type: 'Open', seat: g1.players[0].seat, gift: 'x' } })).rejects.toMatchObject({ status: 403 });
		const list = await discover(sql, null, 50);
		expect(list.games.some((g) => g.id === g2.id)).toBe(true);
		expect(list.games.some((g) => g.id === g1.id)).toBe(false);
		expect(forbiddenKeys(list, HIDDEN)).toEqual([]);
		const unlisted = await createGame(sql, await human('h'), createGameSchema.parse({ name: 'hidden', visibility: 'unlisted' }));
		expect((await discover(sql, null, 50)).games.some((g) => g.id === unlisted.id)).toBe(false);
	});

	it('simultaneous joins at 63 seats admit exactly one; capacity never exceeds 64', async () => {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name: 'big' }));
		for (let i = 1; i < 63; i++) await join(sql, await human(`p${i}`), g.id, { role: 'player' });
		const racers = await Promise.all([1, 2, 3, 4, 5].map((i) => human(`racer${i}`)));
		const results = await Promise.allSettled(racers.map((s) => join(sql, s, g.id, { role: 'player' })));
		const ok = results.filter((r) => r.status === 'fulfilled');
		expect(ok).toHaveLength(1);
		for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409, code: 'full' });
		const view = (await readGame(sql, host, g.id)).view;
		expect(view.seats).toHaveLength(64);
		const [{ count }] = await sql<{ count: string }[]>`select count(*) from memberships where game_id = ${g.id} and seat_id is not null and left_at is null`;
		expect(Number(count)).toBe(64);
		// leaving a lobby frees the seat
		await leave(sql, racers.find((_, i) => results[i].status === 'fulfilled')!, g.id);
		expect((await readGame(sql, host, g.id)).view.seats).toHaveLength(63);
	});

	it('invitations: unlisted game needs a valid, unused invite', async () => {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name: 'private', visibility: 'unlisted' }));
		const guest = await human('guest');
		await expect(join(sql, guest, g.id, { role: 'player' })).rejects.toMatchObject({ status: 403 });
		const inv = await createGrant(sql, { gameId: g.id, kind: 'invite', role: 'player', createdBy: host.principal.id, ttlMs: 60_000 });
		await expect(join(sql, guest, g.id, { role: 'player', invite: inv.token })).resolves.toMatchObject({ seat: 'seat-2' });
		await expect(join(sql, await human('again'), g.id, { role: 'player', invite: inv.token })).rejects.toMatchObject({ code: 'invalid_invite' });
		await expect(join(sql, await human('wrong'), g.id, { role: 'player', invite: 'not-a-token' })).rejects.toMatchObject({ code: 'invalid_invite' });
	});

	it('invalid payloads are rejected with bounded, secret-free messages', async () => {
		const req = (body: unknown, len?: number) => new Request('http://x/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: len ? { 'content-length': String(len) } : {} });
		await expect(readJson(req('{nope'), actionSchema)).rejects.toMatchObject({ status: 400, code: 'invalid_json' });
		await expect(readJson(req({ idempotencyKey: '', command: { type: 'Open' } }), actionSchema)).rejects.toMatchObject({ status: 400, code: 'invalid_payload' });
		await expect(readJson(req({ idempotencyKey: 'k', command: { type: 'Hack', seat: 'a' } }), actionSchema)).rejects.toMatchObject({ code: 'invalid_payload' });
		await expect(readJson(req({ idempotencyKey: 'k', command: { type: 'Rate', seat: 'a', rating: 7 } }), actionSchema)).rejects.toMatchObject({ code: 'invalid_payload' });
		await expect(readJson(req('x'.repeat(20_000)), actionSchema)).rejects.toMatchObject({ status: 413 });
		await expect(readJson(req({}, 999_999), actionSchema)).rejects.toMatchObject({ status: 413 });
		const e = await readJson(req({ name: 'x'.repeat(61) }), createGameSchema).catch((x: ServiceError) => x);
		expect(e).toBeInstanceOf(ServiceError);
		expect((e as ServiceError).message.length).toBeLessThanOrEqual(300);
		expect((e as ServiceError).message).not.toMatch(/postgres|password|token/i);
	});

	it('replayed commands return the first result; expired turn timers fire once and auto-open', async () => {
		const { id, host, players } = await lobbyOf(4);
		await start(sql, host, id);
		const v = (await readGame(sql, host, id)).view as SeatView;
		const actor = players.find((p) => p.seat === v.actor)!;
		const mine = (await readGame(sql, actor.s, id)).view as SeatView;
		const cmd = { idempotencyKey: 'same', command: { type: 'Open' as const, seat: actor.seat, gift: mine.legalMoves[0].gift } };
		const a = await act(sql, actor.s, id, cmd);
		const b = await act(sql, actor.s, id, cmd);
		expect(a.ok && b.ok).toBe(true);
		expect(b.replayed).toBe(true);
		expect(a.ok && b.ok && a.version === b.version).toBe(true);
		const stale = await act(sql, actor.s, id, { idempotencyKey: 'other', expectedVersion: 1, command: cmd.command });
		expect(stale).toMatchObject({ ok: false, rejection: { reason: 'stale' } });
		// expire the current turn
		const system = await systemActor(sql);
		const before = (await readGame(sql, host, id)).view;
		const mine2 = (ids: string[]) => ids.filter((x) => x === id).length;
		expect(mine2(await runDueTimers(sql, system, Date.now()))).toBe(0);
		expect(mine2(await runDueTimers(sql, system, before.deadline! + 1))).toBe(1);
		const after = (await readGame(sql, host, id)).view;
		expect(after.turn).toBe(before.turn + 1);
		expect(after.seats.find((s) => s.id === before.actor)!.holding).not.toBeNull();
		const ev = await events(sql, host, id, 0);
		expect(ev.filter((e) => (e.event as { type: string }).type === 'TurnTimedOut')).toHaveLength(1);
	});

	it('leaving mid-game disconnects the seat but keeps the game running', async () => {
		const { id, host, players } = await lobbyOf(4);
		await start(sql, host, id);
		await leave(sql, players[1].s, id);
		const v = (await readGame(sql, host, id)).view;
		expect(v.phase).toBe('draft');
		expect(v.seats.find((s) => s.id === players[1].seat)!.connected).toBe(false);
		await expect(readGame(sql, players[1].s, id)).resolves.toMatchObject({ role: 'visitor' });
	});
});
