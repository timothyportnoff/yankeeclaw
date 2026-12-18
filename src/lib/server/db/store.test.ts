import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './client.js';
import { migrate } from './migrate.js';
import { commitCommand, createGameRow, loadEvents, loadGame, recordRecovery } from './store.js';
import { replay } from '#lib/engine/engine.js';

const URL = process.env.DATABASE_URL_TEST;
const T0 = 9_000_000;

describe.skipIf(!URL)('persistence (disposable database)', () => {
	let sql: Sql;
	let host: string;
	let session: string;
	const schema = `t_${Date.now().toString(36)}`;

	beforeAll(async () => {
		sql = connect(URL);
		// isolate each run in a fresh schema of the disposable database; never reset anything
		await sql.unsafe(`create schema ${schema}; set search_path to ${schema}`);
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		const ran = await migrate(sql);
		expect(ran).toEqual(['0001_init.sql', '0002_invitations.sql', '0003_membership_profile.sql']);
		expect(await migrate(sql)).toEqual([]); // idempotent
		[{ id: host }] = await sql<{ id: string }[]>`insert into principals (kind, display_name) values ('human','host') returning id`;
		[{ id: session }] = await sql<{ id: string }[]>`insert into sessions (principal_id, token_hash, expires_at) values (${host}, 'hash', now() + interval '1 day') returning id`;
	});
	afterAll(async () => {
		await sql?.end();
	});

	const actor = () => ({ principalId: host, sessionId: session });

	async function seated(n: number) {
		const id = await createGameRow(sql, { name: 'test', hostPrincipalId: host });
		for (let i = 0; i < n; i++) {
			await commitCommand(sql, id, actor(), `add${i}`, { type: 'AddSeat', seat: `s${i}` }, T0);
			await commitCommand(sql, id, actor(), `gift${i}`, { type: 'SubmitGift', seat: `s${i}`, gift: `g${i}`, value: { amountMinor: 500, currency: 'USD' } }, T0);
			await commitCommand(sql, id, actor(), `ready${i}`, { type: 'Ready', seat: `s${i}`, ready: true }, T0);
		}
		return id;
	}

	it('commits events, snapshot and holdings together; replay agrees with live state', async () => {
		const id = await seated(4);
		const r = await commitCommand(sql, id, actor(), 'start', { type: 'Start', seed: 1 }, T0);
		expect(r.ok).toBe(true);
		const game = (await loadGame(sql, id))!;
		const events = await loadEvents(sql, id);
		expect(events.at(-1)!.version).toBe(game.version);
		expect(replay(events.map((e) => e.event))).toEqual(game.state);
		const open = await commitCommand(sql, id, actor(), 'open1', { type: 'Open', seat: game.state.actor!, gift: 'g0' }, T0 + 1);
		expect(open.ok).toBe(true);
		const holdings = await sql`select seat_id, gift_id from holdings where game_id = ${id}`;
		expect(holdings).toEqual([{ seat_id: game.state.actor, gift_id: 'g0' }]);
	});

	it('duplicate requests return the stored result without re-applying', async () => {
		const id = await seated(4);
		const a = await commitCommand(sql, id, actor(), 'k1', { type: 'Start', seed: 1 }, T0);
		const b = await commitCommand(sql, id, actor(), 'k1', { type: 'Start', seed: 1 }, T0 + 5000);
		expect(a.ok && b.ok).toBe(true);
		expect(b.replayed).toBe(true);
		expect(b.ok && a.ok && b.version).toBe(a.ok && a.version);
		expect((await loadGame(sql, id))!.version).toBe(a.ok ? a.version : -1);
		// same key from a different session is a different request → rejected as wrong_phase, not replayed
		const [{ id: other }] = await sql<{ id: string }[]>`insert into sessions (principal_id, token_hash, expires_at) values (${host}, 'hash2', now() + interval '1 day') returning id`;
		const c = await commitCommand(sql, id, { principalId: host, sessionId: other }, 'k1', { type: 'Start', seed: 1 }, T0);
		expect(c).toMatchObject({ ok: false, replayed: false, rejection: { reason: 'wrong_phase' } });
		// rejected results are stable on retry too
		const c2 = await commitCommand(sql, id, { principalId: host, sessionId: other }, 'k1', { type: 'Start', seed: 1 }, T0);
		expect(c2).toMatchObject({ ok: false, replayed: true, rejection: { reason: 'wrong_phase' } });
	});

	it('simultaneous moves: exactly one wins, the loser sees a rejection, versions stay contiguous', async () => {
		const id = await seated(4);
		await commitCommand(sql, id, actor(), 'start', { type: 'Start', seed: 2 }, T0);
		const g = (await loadGame(sql, id))!;
		const seat = g.state.actor!;
		const results = await Promise.all(
			['g0', 'g1', 'g2', 'g3'].map((gift, i) => commitCommand(sql, id, actor(), `race${i}`, { type: 'Open', seat, gift }, T0 + 1))
		);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok && r.rejection.reason === 'not_your_turn')).toHaveLength(3);
		const events = await loadEvents(sql, id);
		events.forEach((e, i) => expect(e.version).toBe(i + 1));
	});

	it('a stale write cannot win: expected version mismatch and event pk collision both lose', async () => {
		const id = await seated(4);
		await commitCommand(sql, id, actor(), 'start', { type: 'Start', seed: 3 }, T0);
		const g = (await loadGame(sql, id))!;
		const stale = await commitCommand(sql, id, actor(), 'stale', { type: 'Open', seat: g.state.actor!, gift: 'g0' }, T0, g.version - 1);
		expect(stale).toMatchObject({ ok: false, rejection: { reason: 'stale' } });
		await expect(
			sql`insert into game_events (game_id, version, type, payload) values (${id}, ${g.version}, 'Forged', '{}'::jsonb)`
		).rejects.toThrow(/duplicate key/);
		await expect(sql`insert into holdings (game_id, seat_id, gift_id) values (${id}, 'x', 'g0'), (${id}, 'y', 'g0')`).rejects.toThrow(/duplicate key/);
	});

	it('rollback: a failing step inside the transaction leaves no partial rows', async () => {
		const id = await seated(4);
		const before = await loadGame(sql, id);
		await expect(
			sql.begin(async (tx) => {
				await tx`insert into game_events (game_id, version, type, payload) values (${id}, 999, 'X', '{}'::jsonb)`;
				await tx`insert into holdings (game_id, seat_id, gift_id) values (${id}, 'a', 'g'), (${id}, 'b', 'g')`;
			})
		).rejects.toThrow();
		expect(await loadEvents(sql, id, 998)).toEqual([]);
		expect(await loadGame(sql, id)).toEqual(before);
	});

	it('restart recovery: state rebuilt from the log matches the snapshot and the pending deadline is recoverable', async () => {
		const id = await seated(5);
		await commitCommand(sql, id, actor(), 'start', { type: 'Start', seed: 4 }, T0);
		const g1 = (await loadGame(sql, id))!;
		await commitCommand(sql, id, actor(), 'o', { type: 'Open', seat: g1.state.actor!, gift: 'g4' }, T0 + 10);
		// "restart": a fresh connection reads only the log
		const fresh = connect(URL + `?options=-c%20search_path%3D${schema}`);
		const log = await loadEvents(fresh, id);
		const rebuilt = replay(log.map((e) => e.event));
		const snap = (await loadGame(fresh, id))!;
		expect(rebuilt).toEqual(snap.state);
		expect(rebuilt.deadline).toBe(T0 + 10 + rebuilt.limits.turnMs);
		await recordRecovery(fresh, 'restart', { games: 1 }, id);
		const rows = await fresh`select kind from recovery_events where game_id = ${id}`;
		expect(rows).toEqual([{ kind: 'restart' }]);
		await fresh.end();
	});
});
