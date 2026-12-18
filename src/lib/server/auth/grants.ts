import type { Sql } from '../db/client.js';
import { hashToken, newToken } from './tokens.js';

export type GrantKind = 'invite' | 'pair';

/** Create an expiring single-use grant. Returns the raw token once. */
export async function createGrant(
	sql: Sql,
	input: { gameId: string; kind: GrantKind; role: 'player' | 'spectator'; seatId?: string; createdBy: string; ttlMs: number; hosted?: boolean; sandbox?: string }
) {
	const token = newToken();
	const [row] = await sql<{ id: string; expires_at: Date }[]>`
		insert into grants (game_id, kind, role, seat_id, token_hash, created_by, expires_at, hosted, sandbox)
		values (${input.gameId}, ${input.kind}, ${input.role}, ${input.seatId ?? null}, ${hashToken(token)}, ${input.createdBy}, ${new Date(Date.now() + input.ttlMs)}, ${input.hosted ?? false}, ${input.sandbox ?? null})
		returning id, expires_at`;
	return { id: row.id, token, expiresAt: row.expires_at };
}

export type Redeemed = { gameId: string; kind: GrantKind; role: 'player' | 'spectator'; seatId: string | null; hosted: boolean; sandbox: string | null };

/** Atomically consume a grant. Second use, expiry and revocation all fail the same way. */
export async function redeemGrant(sql: Sql, token: string, principalId: string, expectKind?: GrantKind): Promise<Redeemed | null> {
	if (!token || token.length > 200) return null;
	const rows = await sql<{ game_id: string; kind: GrantKind; role: 'player' | 'spectator'; seat_id: string | null; hosted: boolean; sandbox: string | null }[]>`
		update grants set used_at = now(), used_by = ${principalId}
		where token_hash = ${hashToken(token)} and used_at is null and revoked_at is null and expires_at > now()
			${expectKind ? sql`and kind = ${expectKind}` : sql``}
		returning game_id, kind, role, seat_id, hosted, sandbox`;
	const r = rows[0];
	return r ? { gameId: r.game_id, kind: r.kind, role: r.role, seatId: r.seat_id, hosted: r.hosted, sandbox: r.sandbox } : null;
}

export async function revokeGrant(sql: Sql, id: string, gameId: string) {
	const rows = await sql`update grants set revoked_at = now() where id = ${id} and game_id = ${gameId} and revoked_at is null returning id`;
	return rows.length === 1;
}
