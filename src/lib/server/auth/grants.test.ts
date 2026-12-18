import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { createGameRow } from '../db/store.js';
import { createGrant, redeemGrant, revokeGrant } from './grants.js';
import { createPrincipal, createSession, resolveSession, revokePrincipalSessions } from './session.js';

const URL = process.env.DATABASE_URL_TEST;

describe.skipIf(!URL)('sessions and grants (disposable database)', () => {
	let sql: Sql;
	const schema = `a_${Date.now().toString(36)}`;
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		await migrate(sql);
	});
	afterAll(() => sql?.end());

	it('session tokens resolve once issued, never after revocation, never when malformed', async () => {
		const p = await createPrincipal(sql, 'human', '  Pip  ');
		expect(p.displayName).toBe('Pip');
		const { token } = await createSession(sql, p.id);
		expect((await resolveSession(sql, token))?.principal.id).toBe(p.id);
		expect(await resolveSession(sql, token + 'x')).toBeNull();
		expect(await resolveSession(sql, 'short')).toBeNull();
		const [{ token_hash }] = await sql<{ token_hash: string }[]>`select token_hash from sessions where principal_id = ${p.id}`;
		expect(token_hash).not.toContain(token);
		await revokePrincipalSessions(sql, p.id);
		expect(await resolveSession(sql, token)).toBeNull();
	});

	it('grants are single-use, expiring and revocable', async () => {
		const host = await createPrincipal(sql, 'human', 'host');
		const guest = await createPrincipal(sql, 'human', 'guest');
		const game = await createGameRow(sql, { name: 'g', hostPrincipalId: host.id });
		const g = await createGrant(sql, { gameId: game, kind: 'invite', role: 'player', createdBy: host.id, ttlMs: 60_000 });
		expect(await redeemGrant(sql, g.token, guest.id, 'pair')).toBeNull(); // wrong kind
		expect(await redeemGrant(sql, g.token, guest.id, 'invite')).toMatchObject({ gameId: game, role: 'player' });
		expect(await redeemGrant(sql, g.token, guest.id)).toBeNull(); // replay
		const expired = await createGrant(sql, { gameId: game, kind: 'invite', role: 'player', createdBy: host.id, ttlMs: -1 });
		expect(await redeemGrant(sql, expired.token, guest.id)).toBeNull();
		const r = await createGrant(sql, { gameId: game, kind: 'pair', role: 'player', seatId: 'A', createdBy: host.id, ttlMs: 60_000 });
		expect(await revokeGrant(sql, r.id, '00000000-0000-0000-0000-000000000000')).toBe(false);
		expect(await revokeGrant(sql, r.id, game)).toBe(true);
		expect(await redeemGrant(sql, r.token, guest.id)).toBeNull();
	});
});
