import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createPrincipal, createSession, resolveSession, type Session } from './auth/session.js';
import { act, confirmPurchase, createGame, createGameSchema, join, readGame, start } from './game-service.js';
import { clientCommandSchema } from './game-service.js';
import { runDueTimers, systemActor } from './timers.js';
import { forbiddenKeys, type SeatView } from '#lib/engine/projection.js';

const URL = process.env.DATABASE_URL_TEST;

describe.skipIf(!URL)('contributions and fulfillment (disposable database)', () => {
	let sql: Sql;
	const schema = `ful_${Date.now().toString(36)}`;
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		await migrate(sql);
	});
	afterAll(() => sql?.end());

	let n = 0;
	const key = () => `k${++n}`;
	async function human(name: string): Promise<Session> {
		const p = await createPrincipal(sql, 'human', name);
		const { token } = await createSession(sql, p.id);
		return (await resolveSession(sql, token))!;
	}
	const gift = (seat: string, over: Partial<{ amountMinor: number; currency: string; title: string }> = {}) => ({
		type: 'SubmitGift' as const,
		seat,
		value: { amountMinor: over.amountMinor ?? 2500, currency: over.currency ?? 'USD' },
		title: over.title ?? `Gift of ${seat}`,
		description: 'desc',
		sourceUrl: 'https://shop.example.test/item',
		privateNote: 'do not tell'
	});

	async function room(mode: 'physical' | 'virtual', seats = 4) {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name: mode, mode }));
		const players = [{ s: host, seat: g.seat }];
		for (let i = 1; i < seats; i++) {
			const s = await human(`p${i}`);
			players.push({ s, seat: (await join(sql, s, g.id, { role: 'player' })).seat! });
		}
		return { id: g.id, host, players };
	}

	it('duplicate submissions replace the seat\'s single contribution and reset readiness', async () => {
		const { id, players } = await room('physical');
		const [a] = players;
		expect((await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { title: 'First' }) })).ok).toBe(true);
		await act(sql, a.s, id, { idempotencyKey: key(), command: { type: 'Ready', seat: a.seat, ready: true } });
		const r = await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { title: 'Second' }) });
		expect(r.ok).toBe(true);
		const rows = await sql`select title from gift_private where game_id = ${id} and seat_id = ${a.seat}`;
		expect(rows).toEqual([{ title: 'Second' }]);
		const view = (await readGame(sql, a.s, id)).view;
		expect(Object.values(view.gifts)).toHaveLength(1);
		expect(view.seats.find((s) => s.id === a.seat)!.ready).toBe(false);
	});

	it('budget and currency boundaries', async () => {
		const { id, players } = await room('physical');
		const [a] = players;
		expect((await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { amountMinor: 2500 }) })).ok).toBe(true);
		expect(await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { amountMinor: 2501 }) })).toMatchObject({ ok: false, rejection: { reason: 'over_budget' } });
		expect(await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { amountMinor: 0 }) })).toMatchObject({ ok: true });
		expect(await act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { currency: 'EUR' }) })).toMatchObject({ ok: false, rejection: { reason: 'wrong_currency' } });
		expect(clientCommandSchema.safeParse({ ...gift(a.seat), value: { amountMinor: -1, currency: 'USD' } }).success).toBe(false);
		expect(clientCommandSchema.safeParse({ ...gift(a.seat), value: { amountMinor: 10.5, currency: 'USD' } }).success).toBe(false);
	});

	it('conflicting edits: concurrent submissions leave exactly one contribution per seat', async () => {
		const { id, players } = await room('physical');
		const [a] = players;
		const results = await Promise.all(['A', 'B', 'C', 'D'].map((t) => act(sql, a.s, id, { idempotencyKey: key(), command: gift(a.seat, { title: t }) })));
		expect(results.every((r) => r.ok)).toBe(true);
		const [{ count }] = await sql<{ count: string }[]>`select count(*) from gift_private where game_id = ${id} and seat_id = ${a.seat}`;
		expect(Number(count)).toBe(1);
		expect(Object.keys((await readGame(sql, a.s, id)).view.gifts)).toHaveLength(1);
	});

	it('rejected exclusions: rules are not editable through a gift submission', async () => {
		expect(clientCommandSchema.safeParse({ ...gift('seat-1'), excludeRecipients: ['seat-2'] }).success).toBe(false);
		expect(clientCommandSchema.safeParse({ ...gift('seat-1'), stealsPerGift: 0 }).success).toBe(false);
	});

	it('manual participants reach a real draft; reveal only exposes title and description once opened', async () => {
		const { id, host, players } = await room('physical');
		for (const p of players) {
			await act(sql, p.s, id, { idempotencyKey: key(), command: gift(p.seat) });
			await act(sql, p.s, id, { idempotencyKey: key(), command: { type: 'Ready', seat: p.seat, ready: true } });
		}
		await start(sql, host, id);
		let g = await readGame(sql, players[1].s, id);
		expect(g.view.phase).toBe('draft');
		// before reveal: no titles at all for other seats' gifts
		expect(g.revealed).toEqual({});
		expect(forbiddenKeys(g, ['source_url', 'sourceUrl', 'private_note', 'privateNote', 'buyer_seat_id', 'contributor'])).toEqual([]);
		const actor = players.find((p) => p.seat === g.view.actor)!;
		const mine = (await readGame(sql, actor.s, id)).view as SeatView;
		const opened = mine.legalMoves[0].gift;
		await act(sql, actor.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: actor.seat, gift: opened } });
		g = await readGame(sql, players[1].s, id);
		expect(Object.keys(g.revealed)).toEqual([opened]);
		expect(g.revealed[opened]).toMatchObject({ title: expect.stringMatching(/^Gift of /), description: 'desc' });
		expect(JSON.stringify(g)).not.toMatch(/shop\.example\.test|do not tell/);
	});

	it('virtual mode: after the finale every recipient has one buyer, nobody buys their own, links reach only the buyer', async () => {
		const { id, host, players } = await room('virtual', 5);
		for (const p of players) {
			await act(sql, p.s, id, { idempotencyKey: key(), command: gift(p.seat) });
			await act(sql, p.s, id, { idempotencyKey: key(), command: { type: 'Ready', seat: p.seat, ready: true } });
		}
		await start(sql, host, id);
		let v = (await readGame(sql, host, id)).view;
		while (v.phase === 'draft') {
			const actor = players.find((p) => p.seat === v.actor)!;
			const mine = (await readGame(sql, actor.s, id)).view as SeatView;
			await act(sql, actor.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: actor.seat, gift: mine.legalMoves.find((m) => m.type === 'open')!.gift } });
			v = (await readGame(sql, host, id)).view;
		}
		const system = await systemActor(sql);
		await sql`update timers set due_at = now() - interval '1 second' where game_id = ${id}`;
		await runDueTimers(sql, system);
		await sql`update timers set due_at = now() - interval '1 second' where game_id = ${id}`;
		await runDueTimers(sql, system);
		const g = await readGame(sql, host, id);
		expect(g.view.phase).toBe('finale');
		const rows = await sql<{ seat_id: string; gift_id: string; buyer_seat_id: string }[]>`select seat_id, gift_id, buyer_seat_id from gift_private where game_id = ${id}`;
		expect(rows.every((r) => r.buyer_seat_id)).toBe(true);
		expect(new Set(rows.map((r) => r.buyer_seat_id)).size).toBe(5);
		const holders = new Map((await sql<{ seat_id: string; gift_id: string }[]>`select seat_id, gift_id from holdings where game_id = ${id}`).map((h) => [h.gift_id, h.seat_id]));
		for (const r of rows) expect(r.buyer_seat_id).not.toBe(holders.get(r.gift_id));
		// each buyer sees exactly one purchase with its link; others see none of it
		for (const p of players) {
			const me = await readGame(sql, p.s, id);
			expect(me.fulfillment!.toBuy).toHaveLength(1);
			expect(me.fulfillment!.toBuy[0].sourceUrl).toBe('https://shop.example.test/item');
			expect(me.fulfillment!.toBuy[0].recipient).not.toBe(p.seat);
			if (!me.isHost) expect(me.fulfillment!.overview).toBeNull();
		}
		const spectatorless = JSON.stringify((await readGame(sql, players[1].s, id)).fulfillment!.toBuy);
		expect(spectatorless).not.toMatch(/do not tell/);
		// confirmation is manual, buyer-only, once
		const buyer = players[1];
		const giftId = (await readGame(sql, buyer.s, id)).fulfillment!.toBuy[0].gift;
		await expect(confirmPurchase(sql, players[2].s, id, giftId)).rejects.toMatchObject({ status: 403 });
		await expect(confirmPurchase(sql, buyer.s, id, giftId)).resolves.toEqual({ ok: true });
		await expect(confirmPurchase(sql, buyer.s, id, giftId)).rejects.toMatchObject({ status: 403 });
		expect((await readGame(sql, host, id)).fulfillment!.overview!.filter((o) => o.confirmed)).toHaveLength(1);
	});
});
