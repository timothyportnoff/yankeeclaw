import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createPrincipal, createSession, resolveSession, type Session } from './auth/session.js';
import { act, createGame, createGameSchema, join, readGame } from './game-service.js';
import { pair, setDelegation } from './agents.js';
import { admitHosted } from './hosted.js';
import { isolationStatus, setOpenShellExec, type Exec } from './openshell.js';
import { decide } from '#lib/agents/hosted-runner.js';
import type { SeatView } from '#lib/engine/projection.js';

const URL = process.env.DATABASE_URL_TEST;

describe('hosted runner decisions (pure)', () => {
	const base = { phase: 'draft', me: 'seat-1', actor: 'seat-1', version: 3, legalMoves: [{ type: 'open', gift: 'g1' }], myOffers: [], rating: null } as unknown as SeatView;
	it('opens when that is the only legal move, rates once at the finale, idles otherwise', () => {
		expect(decide(base, 1)!.command).toEqual({ type: 'Open', gift: 'g1' });
		expect(decide({ ...base, actor: 'seat-2' }, 1)).toBeNull();
		const finale = { ...base, phase: 'finale', seats: [{ id: 'seat-1', holding: 'g1', connected: true, ready: true }], gifts: [{ id: 'g1', opened: true, steals: 0, locked: false, holder: 'seat-1', value: { amountMinor: 2500, currency: 'USD' } }], limits: { budget: { amountMinor: 2500, currency: 'USD' } } } as unknown as SeatView;
		expect(decide(finale, 4)!.command.type).toBe('Rate');
		expect(decide({ ...finale, rating: 5 } as SeatView, 4)).toBeNull();
	});
});

describe.skipIf(!URL)('hosted agents (disposable database, fake openshell CLI)', () => {
	let sql: Sql;
	const schema = `ho_${Date.now().toString(36)}`;
	let n = 0;
	const key = () => `k${++n}`;
	const env = { HOSTED_AGENTS_ENABLED: 'true', OPENSHELL_POLICY: 'integrations/openshell/hosted-agent.policy.template.yaml', PUBLIC_BASE_URL: 'https://yankeeclaw.example.test' };
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		await migrate(sql);
		Object.assign(process.env, env);
	});
	afterAll(() => sql?.end());
	afterEach(() => setOpenShellExec(null));

	async function human(name: string): Promise<Session> {
		const p = await createPrincipal(sql, 'human', name);
		const { token } = await createSession(sql, p.id);
		return (await resolveSession(sql, token))!;
	}
	async function room() {
		const host = await human('host');
		const g = await createGame(sql, host, createGameSchema.parse({ name: 'hosted' }));
		const owner = await human('owner');
		const seat = (await join(sql, owner, g.id, { role: 'player' })).seat!;
		return { id: g.id, host, owner, seat };
	}

	it('refuses admission when the openshell CLI is missing, and leaves no grant or delegation behind', async () => {
		setOpenShellExec(async () => ({ code: 127, stdout: '', stderr: 'spawn openshell ENOENT' }));
		expect(await isolationStatus()).toMatchObject({ available: false, reason: 'openshell_missing' });
		const { id, owner, seat } = await room();
		await expect(admitHosted(sql, owner, id, seat)).rejects.toMatchObject({ status: 503, code: 'isolation_unavailable' });
		expect((await sql`select 1 from grants where game_id = ${id}`).length).toBe(0);
		expect((await sql`select 1 from delegations where game_id = ${id}`).length).toBe(0);
	});

	it('launches a sandbox with the policy, limits and a single-use code (never a token); the runner pairs pre-confirmed; revoke deletes the sandbox', async () => {
		const calls: string[][] = [];
		const fake: Exec = async (_cmd, args) => {
			calls.push(args);
			return { code: 0, stdout: args[0] === '--version' ? 'openshell 0.1.13\n' : '', stderr: '' };
		};
		setOpenShellExec(fake);
		expect(await isolationStatus()).toMatchObject({ available: true, version: 'openshell 0.1.13' });
		const { id, host, owner, seat } = await room();
		// a stranger cannot do this
		await expect(admitHosted(sql, await human('x'), id, seat)).rejects.toMatchObject({ status: 403 });
		const r = await admitHosted(sql, owner, id, seat);
		expect(r).toMatchObject({ status: 'starting', seat });
		const create = calls.find((a) => a[0] === 'sandbox' && a[1] === 'create')!;
		expect(create).toEqual(expect.arrayContaining(['--name', r.sandbox, '--policy', env.OPENSHELL_POLICY, '--cpu', '500m', '--memory', '256Mi', '--detach', '--no-keep']));
		const envs = Object.fromEntries(create.flatMap((a, i) => (a === '--env' ? [create[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
		expect(envs.YANKEECLAW_BASE_URL).toBe(env.PUBLIC_BASE_URL);
		expect(envs.YANKEECLAW_PAIR_CODE).toMatch(/^.{20,}$/);
		expect(create.at(-1)).toContain('decide'); // bundled runner source is the command
		expect((await sql`select 1 from sessions s join principals p on p.id = s.principal_id where p.kind = 'agent'`).length).toBe(0); // no agent token minted yet
		// the runner (simulated here) redeems the code → active immediately, controller hosted
		const paired = await pair(sql, { code: envs.YANKEECLAW_PAIR_CODE, agentName: 'Hosted bot (scripted)' });
		expect(paired.status).toBe('active');
		const g = await readGame(sql, host, id);
		expect(g.roster.find((x) => x.seat === seat)).toMatchObject({ delegated: true, controllerKind: 'hosted' });
		expect(g.delegation).toBeNull(); // host has no seat of their own in this room
		expect((await readGame(sql, owner, id)).delegation).toMatchObject({ status: 'active', kind: 'hosted', hasWakeHook: false });
		await expect(admitHosted(sql, owner, id, seat)).rejects.toMatchObject({ status: 409, code: 'already_delegated' });
		// the owner cannot act while delegated; the agent can
		await expect(act(sql, owner, id, { idempotencyKey: key(), command: { type: 'Ready', seat, ready: true } })).rejects.toMatchObject({ status: 403 });
		const agent = (await resolveSession(sql, paired.token))!;
		await act(sql, agent, id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat, value: { amountMinor: 1, currency: 'USD' }, title: 'T', description: '' } });
		// revoke → control back, token dead, sandbox delete issued
		await setDelegation(sql, owner, id, seat, 'revoke');
		await new Promise((r) => setTimeout(r, 20));
		expect(calls.some((a) => a[0] === 'sandbox' && a[1] === 'delete' && a[2] === r.sandbox)).toBe(true);
		expect(await resolveSession(sql, paired.token)).toBeNull();
		expect((await readGame(sql, host, id)).roster.find((x) => x.seat === seat)).toMatchObject({ delegated: false, controllerKind: 'manual' });
	});

	it('a failed sandbox launch revokes the code and reports isolation_unavailable', async () => {
		setOpenShellExec(async (_c, args) => (args[0] === 'sandbox' ? { code: 1, stdout: '', stderr: 'policy rejected' } : { code: 0, stdout: 'openshell 0.1.13', stderr: '' }));
		const { id, owner, seat } = await room();
		await expect(admitHosted(sql, owner, id, seat)).rejects.toMatchObject({ status: 503, code: 'isolation_unavailable', message: expect.stringContaining('policy rejected') });
		const [g] = await sql<{ revoked_at: Date | null }[]>`select revoked_at from grants where game_id = ${id}`;
		expect(g.revoked_at).not.toBeNull();
	});
});
