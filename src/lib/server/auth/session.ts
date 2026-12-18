import type { Sql } from '../db/client.js';
import { hashToken, newToken } from './tokens.js';

export type PrincipalKind = 'human' | 'agent' | 'operator';
export type Principal = { id: string; kind: PrincipalKind; displayName: string };
export type Session = { id: string; principal: Principal; expiresAt: Date };

export const SESSION_TTL_MS = 30 * 24 * 3600_000;
export const AGENT_SESSION_TTL_MS = 24 * 3600_000;

export async function createPrincipal(sql: Sql, kind: PrincipalKind, displayName: string): Promise<Principal> {
	const name = displayName.trim().slice(0, 40);
	if (!name) throw new Error('display name required');
	const [row] = await sql<{ id: string }[]>`insert into principals (kind, display_name) values (${kind}, ${name}) returning id`;
	return { id: row.id, kind, displayName: name };
}

/** Returns the raw token exactly once. */
export async function createSession(sql: Sql, principalId: string, ttlMs = SESSION_TTL_MS) {
	const token = newToken();
	const expiresAt = new Date(Date.now() + ttlMs);
	const [row] = await sql<{ id: string }[]>`
		insert into sessions (principal_id, token_hash, expires_at) values (${principalId}, ${hashToken(token)}, ${expiresAt}) returning id`;
	return { token, sessionId: row.id, expiresAt };
}

export async function resolveSession(sql: Sql, token: string | undefined | null): Promise<Session | null> {
	if (!token || token.length < 20 || token.length > 200) return null;
	const [row] = await sql<{ id: string; expires_at: Date; principal_id: string; kind: PrincipalKind; display_name: string }[]>`
		select s.id, s.expires_at, p.id as principal_id, p.kind, p.display_name
		from sessions s join principals p on p.id = s.principal_id
		where s.token_hash = ${hashToken(token)} and s.revoked_at is null and s.expires_at > now()`;
	if (!row) return null;
	return { id: row.id, expiresAt: row.expires_at, principal: { id: row.principal_id, kind: row.kind, displayName: row.display_name } };
}

export async function revokeSession(sql: Sql, sessionId: string) {
	await sql`update sessions set revoked_at = now() where id = ${sessionId} and revoked_at is null`;
}

export async function revokePrincipalSessions(sql: Sql, principalId: string) {
	await sql`update sessions set revoked_at = now() where principal_id = ${principalId} and revoked_at is null`;
}
