import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createPrincipal, createSession, resolveSession, type Session } from './auth/session.js';
import { act, createGame, createGameSchema, join, readGame, start } from './game-service.js';
import { createPairingCode, deliverWakes, handoff, pair, setDelegation, setWakeFetch, waitForWake } from './agents.js';
import { SimAgent, type AgentClient } from '#lib/agents/sim-agent.js';
import type { SeatView } from '#lib/engine/projection.js';

const URL = process.env.DATABASE_URL_TEST;

describe.skipIf(!URL)('external agent gateway (disposable database, simulated agent)', () => {
	let sql: Sql;
	const schema = `ag_${Date.now().toString(36)}`;
	let n = 0;
	const key = () => `k${++n}`;
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		await migrate(sql);
	});
	afterAll(() => sql?.end());

	async function human(name: string): Promise<Session> {
		const p = await createPrincipal(sql, 'human', name);
		const { token } = await createSession(sql, p.id);
		return (await resolveSession(sql, token))!;
	}
	const agentSession = async (token: string) => (await resolveSession(sql, token))!;
	const clientFor = (gameId: string, s: Session): AgentClient => ({
		read: () => readGame(sql, s, gameId),
		act: (command, idempotencyKey) => act(sql, s, gameId, { idempotencyKey, command: command as never }) as never
	});

	async function readyRoom(seats = 4) {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name: 'agents' }));
		const players = [{ s: host, seat: g.seat }];
		for (let i = 1; i < seats; i++) {
			const s = await human(`p${i}`);
			players.push({ s, seat: (await join(sql, s, g.id, { role: 'player' })).seat! });
		}
		for (const p of players) {
			await act(sql, p.s, g.id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat: p.seat, value: { amountMinor: 1, currency: 'USD' }, title: 'T', description: '' } });
			await act(sql, p.s, g.id, { idempotencyKey: key(), command: { type: 'Ready', seat: p.seat, ready: true } });
		}
		return { id: g.id, host, players };
	}

	it('pairing: code is single-use, wrong seat/game is refused, owner must confirm before the agent can act', async () => {
		const { id, host, players } = await readyRoom();
		const owner = players[1];
		// a stranger cannot mint a code for someone else's seat; the owner and host can
		await expect(createPairingCode(sql, players[2].s, id, owner.seat)).rejects.toMatchObject({ status: 403 });
		const { code } = await createPairingCode(sql, owner.s, id, owner.seat);
		await expect(createPairingCode(sql, host, id, owner.seat)).resolves.toMatchObject({ seat: owner.seat }); // host may too (second live code allowed until paired)
		const paired = await pair(sql, { code, agentName: 'SimBot' });
		expect(paired).toMatchObject({ gameId: id, seat: owner.seat, status: 'pending' });
		await expect(pair(sql, { code, agentName: 'Replay' })).rejects.toMatchObject({ code: 'invalid_code' }); // replay
		await expect(pair(sql, { code: 'x'.repeat(40), agentName: 'Guess' })).rejects.toMatchObject({ code: 'invalid_code' });
		const agent = await agentSession(paired.token);
		expect(agent.principal.kind).toBe('agent');
		// pending: owner still controls; agent cannot act on the seat, nor on any other seat
		await start(sql, host, id);
		const v = (await readGame(sql, host, id)).view;
		await expect(act(sql, agent, id, { idempotencyKey: key(), command: { type: 'Open', seat: owner.seat, gift: 'x' } })).rejects.toMatchObject({ status: 403 });
		await expect(act(sql, agent, id, { idempotencyKey: key(), command: { type: 'Open', seat: players[2].seat, gift: 'x' } })).rejects.toMatchObject({ status: 403 });
		// confirm → control moves; owner can no longer act, agent can
		await expect(setDelegation(sql, players[2].s, id, owner.seat, 'confirm')).rejects.toMatchObject({ status: 403 });
		await expect(setDelegation(sql, owner.s, id, owner.seat, 'confirm')).resolves.toEqual({ status: 'active' });
		const g = await readGame(sql, host, id);
		expect(g.roster.find((r) => r.seat === owner.seat)).toMatchObject({ delegated: true, controllerKind: 'external' });
		if (v.actor === owner.seat) {
			await expect(act(sql, owner.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: owner.seat, gift: 'x' } })).rejects.toMatchObject({ status: 403 });
		}
		// the agent still cannot act for a seat it is not paired to
		await expect(act(sql, agent, id, { idempotencyKey: key(), command: { type: 'Open', seat: players[2].seat, gift: 'x' } })).rejects.toMatchObject({ status: 403 });
	});

	it('a simulated agent completes its turns unattended; revocation returns control and kills its token', async () => {
		const { id, host, players } = await readyRoom();
		const owner = players[1];
		const { code } = await createPairingCode(sql, owner.s, id, owner.seat);
		const paired = await pair(sql, { code, agentName: 'SimBot' });
		await setDelegation(sql, owner.s, id, owner.seat, 'confirm');
		const agent = await agentSession(paired.token);
		const bot = new SimAgent(clientFor(id, agent), 42);
		expect(bot.label).toBe('simulated');
		await start(sql, host, id);
		let view = (await readGame(sql, host, id)).view;
		let guard = 0;
		while (view.phase === 'draft' && guard++ < 30) {
			if (view.actor === owner.seat) {
				const wake = await waitForWake(sql, agent, 0);
				expect(wake).toMatchObject({ wake: true, pending: [{ gameId: id, seat: owner.seat, reason: 'your_turn' }] });
				expect(await bot.step()).toMatch(/^(Open|Steal) /);
			} else {
				const p = players.find((x) => x.seat === view.actor)!;
				const mine = (await readGame(sql, p.s, id)).view as SeatView;
				await act(sql, p.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: p.seat, gift: mine.legalMoves.find((m) => m.type === 'open')!.gift } });
			}
			view = (await readGame(sql, host, id)).view;
		}
		expect(view.phase).toBe('negotiation');
		expect(bot.moves).toBeGreaterThan(0);
		expect(bot.rejected).toEqual([]);
		// idle wake returns quickly with nothing pending
		const idle = await waitForWake(sql, agent, 50);
		expect(idle.wake).toBe(false);
		// revoke
		await expect(setDelegation(sql, owner.s, id, owner.seat, 'revoke')).resolves.toEqual({ status: 'revoked' });
		expect(await resolveSession(sql, paired.token)).toBeNull();
		expect((await readGame(sql, host, id)).roster.find((r) => r.seat === owner.seat)).toMatchObject({ delegated: false, controllerKind: 'manual' });
		await expect(setDelegation(sql, owner.s, id, owner.seat, 'revoke')).rejects.toMatchObject({ code: 'no_delegation' });
	});

	it('reconnection: a new pairing after handoff works; duplicate wake deliveries are suppressed', async () => {
		const { id, host, players } = await readyRoom();
		const owner = players[1];
		const first = await pair(sql, { code: (await createPairingCode(sql, owner.s, id, owner.seat)).code, agentName: 'Bot1', wakeUrl: 'https://gateway.example.test/hooks/agent', wakeToken: 'hook-secret-1234' });
		await setDelegation(sql, owner.s, id, owner.seat, 'confirm');
		// agent hands the seat back
		await expect(handoff(sql, await agentSession(first.token), id)).resolves.toEqual({ status: 'released', seat: owner.seat });
		expect(await resolveSession(sql, first.token)).toBeNull();
		await expect(handoff(sql, owner.s, id)).rejects.toMatchObject({ status: 403 });
		// reconnect with a fresh code
		const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
		setWakeFetch((async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), headers: Object.fromEntries(Object.entries(init?.headers ?? {})), body: String(init?.body) });
			return new Response('{"ok":true}', { status: 200 });
		}) as typeof fetch);
		const second = await pair(sql, { code: (await createPairingCode(sql, owner.s, id, owner.seat)).code, agentName: 'Bot2', wakeUrl: 'https://gateway.example.test/hooks/agent', wakeToken: 'hook-secret-5678' });
		await setDelegation(sql, host, id, owner.seat, 'confirm');
		await start(sql, host, id);
		// drive until it is the delegated seat's turn
		let view = (await readGame(sql, host, id)).view;
		let guard = 0;
		while (view.actor !== owner.seat && view.phase === 'draft' && guard++ < 10) {
			const p = players.find((x) => x.seat === view.actor)!;
			const mine = (await readGame(sql, p.s, id)).view as SeatView;
			await act(sql, p.s, id, { idempotencyKey: key(), command: { type: 'Open', seat: p.seat, gift: mine.legalMoves.find((m) => m.type === 'open')!.gift } });
			view = (await readGame(sql, host, id)).view;
		}
		expect(view.actor).toBe(owner.seat);
		// outbound wake over the owner-supplied hook fired exactly once for this turn (start/open paths call it too)
		await new Promise((r) => setTimeout(r, 100));
		expect(await deliverWakes(sql, id)).toBe(0); // duplicate wake for the same turn is suppressed
		const mine = calls.filter((c) => c.headers['idempotency-key'] === `sas:${id}:${owner.seat}:${view.turn}`);
		expect(mine).toHaveLength(1);
		expect(mine[0].url).toBe('https://gateway.example.test/hooks/agent');
		expect(mine[0].headers.authorization).toBe('Bearer hook-secret-5678');
		expect(mine[0].body).not.toContain(second.token);
		expect(mine[0].body).not.toContain('hook-secret');
		const w = await sql`select attempts, delivered_at from wakes where game_id = ${id} and turn = ${view.turn}`;
		expect(w).toHaveLength(1);
		expect(w[0].delivered_at).not.toBeNull();
		// failing hook: three attempts, then recorded
		await sql`delete from wakes where game_id = ${id}`;
		const failing = (async () => new Response('nope', { status: 500 })) as typeof fetch;
		setWakeFetch(failing);
		expect(await deliverWakes(sql, id, failing)).toBe(0);
		expect((await sql<{ attempts: number }[]>`select attempts from wakes where game_id = ${id}`)[0].attempts).toBe(3);
		expect((await sql`select kind from recovery_events where game_id = ${id} and kind = 'wake_failed'`).length).toBe(1);
	});
});
