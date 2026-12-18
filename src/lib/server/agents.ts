/**
 * External agent gateway: pairing, confirmation, revocation, handoff, wake. Separate from game rules; it only
 * decides who controls a seat and how an agent learns it is their move. Game moves still go through act().
 */
import { z } from 'zod';
import { ServiceError } from './api.js';
import { can, type GameFacts, type Membership } from './auth/authorize.js';
import { createGrant, redeemGrant } from './auth/grants.js';
import { AGENT_SESSION_TTL_MS, createPrincipal, createSession, revokeSession, type Session } from './auth/session.js';
import type { Sql } from './db/client.js';
import { listeners, type Published } from './game-service.js';
import { recordRecovery } from './db/store.js';
import { deleteSandbox } from './openshell.js';

export const PAIR_TTL_MS = 10 * 60_000;
export const AGENT_TOKEN_TTL_MS = 7 * 24 * 3600_000;

export const pairSchema = z.strictObject({
	code: z.string().min(20).max(200),
	agentName: z.string().trim().min(1).max(40),
	/** Owner's own OpenClaw gateway hook endpoint, e.g. https://gw.example.net/hooks/agent. Optional. */
	wakeUrl: z.string().url().max(500).optional(),
	wakeToken: z.string().min(8).max(200).optional()
});

async function factsOf(sql: Sql, gameId: string) {
	const [g] = await sql<{ host_principal_id: string; visibility: 'public' | 'unlisted'; spectators_allowed: boolean; phase: string }[]>`
		select host_principal_id, visibility, spectators_allowed, state->>'phase' as phase from games where id = ${gameId}`;
	if (!g) throw new ServiceError(404, 'not_found');
	const rows = await sql<{ principal_id: string; role: Membership['role']; seat_id: string | null; controller_principal_id: string | null; left_at: Date | null }[]>`
		select principal_id, role, seat_id, controller_principal_id, left_at from memberships where game_id = ${gameId}`;
	const facts: GameFacts = {
		hostPrincipalId: g.host_principal_id,
		visibility: g.visibility,
		spectatorsAllowed: g.spectators_allowed,
		phase: g.phase,
		memberships: rows.map((r) => ({ principalId: r.principal_id, role: r.role, seatId: r.seat_id, controllerPrincipalId: r.controller_principal_id, left: r.left_at !== null }))
	};
	return facts;
}

/** Step 1 (owner or host): a short-lived pairing code for one seat. Shown once; never put in a URL. */
export async function createPairingCode(sql: Sql, session: Session, gameId: string, seat: string, opts: { hosted?: boolean; sandbox?: string } = {}) {
	const f = await factsOf(sql, gameId);
	const v = can(session.principal, f, { type: 'delegate', seat });
	if (!v.allow) throw new ServiceError(403, 'forbidden', v.reason);
	const [live] = await sql`select 1 from delegations where game_id = ${gameId} and seat_id = ${seat} and status in ('pending','active')`;
	if (live) throw new ServiceError(409, 'already_delegated');
	const g = await createGrant(sql, { gameId, kind: 'pair', role: 'player', seatId: seat, createdBy: session.principal.id, ttlMs: PAIR_TTL_MS, ...opts });
	return { id: g.id, code: g.token, expiresAt: g.expiresAt.toISOString(), seat };
}

/** Step 2 (agent, unauthenticated): redeem the code → agent principal + bearer token, delegation pending. */
export async function pair(sql: Sql, input: z.infer<typeof pairSchema>) {
	return sql.begin(async (tx) => {
		const agent = await createPrincipal(tx as unknown as Sql, 'agent', input.agentName);
		const grant = await redeemGrant(tx as unknown as Sql, input.code, agent.id, 'pair');
		if (!grant || !grant.seatId) throw new ServiceError(403, 'invalid_code');
		const [live] = await tx`select 1 from delegations where game_id = ${grant.gameId} and seat_id = ${grant.seatId} and status in ('pending','active')`;
		if (live) throw new ServiceError(409, 'already_delegated');
		const [owner] = await tx<{ principal_id: string }[]>`select principal_id from memberships where game_id = ${grant.gameId} and seat_id = ${grant.seatId} and left_at is null`;
		if (!owner) throw new ServiceError(409, 'seat_vacant');
		const s = await createSession(tx as unknown as Sql, agent.id, AGENT_TOKEN_TTL_MS);
		// A hosted grant was minted by the owner's own "hand to a hosted agent" action, so it is pre-confirmed.
		const status = grant.hosted ? 'active' : 'pending';
		await tx`insert into delegations (game_id, seat_id, owner_principal_id, agent_principal_id, agent_session_id, wake_url, wake_token, kind, sandbox, status, confirmed_at)
			values (${grant.gameId}, ${grant.seatId}, ${owner.principal_id}, ${agent.id}, ${s.sessionId}, ${grant.hosted ? null : (input.wakeUrl ?? null)}, ${grant.hosted ? null : (input.wakeToken ?? null)},
				${grant.hosted ? 'hosted' : 'external'}, ${grant.sandbox}, ${status}, ${grant.hosted ? new Date() : null})`;
		if (grant.hosted)
			await tx`update memberships set controller_principal_id = ${agent.id}, controller_kind = 'hosted' where game_id = ${grant.gameId} and seat_id = ${grant.seatId} and left_at is null`;
		return { token: s.token, gameId: grant.gameId, seat: grant.seatId, agentId: agent.id, status, expiresAt: s.expiresAt.toISOString() };
	});
}

/** Step 3 (owner or host): confirm → control moves to the agent. Or revoke at any time → control returns. */
export async function setDelegation(sql: Sql, session: Session, gameId: string, seat: string, action: 'confirm' | 'revoke') {
	const f = await factsOf(sql, gameId);
	const v = can(session.principal, f, { type: 'delegate', seat });
	if (!v.allow) throw new ServiceError(403, 'forbidden', v.reason);
	const [d] = await sql<{ id: string; status: string; agent_principal_id: string; agent_session_id: string }[]>`
		select id, status, agent_principal_id, agent_session_id from delegations where game_id = ${gameId} and seat_id = ${seat} and status in ('pending','active')`;
	if (!d) throw new ServiceError(404, 'no_delegation');
	if (action === 'confirm') {
		if (d.status !== 'pending') throw new ServiceError(409, 'already_active');
		await sql.begin(async (tx) => {
			await tx`update delegations set status = 'active', confirmed_at = now() where id = ${d.id}`;
			await tx`update memberships set controller_principal_id = ${d.agent_principal_id}, controller_kind = 'external' where game_id = ${gameId} and seat_id = ${seat} and left_at is null`;
		});
		return { status: 'active' as const };
	}
	await endDelegation(sql, gameId, seat, d, 'revoked');
	return { status: 'revoked' as const };
}

/** Agent returns control explicitly. */
export async function handoff(sql: Sql, session: Session, gameId: string) {
	if (session.principal.kind !== 'agent') throw new ServiceError(403, 'forbidden', 'agents only');
	const [d] = await sql<{ id: string; status: string; agent_principal_id: string; agent_session_id: string; seat_id: string }[]>`
		select id, status, agent_principal_id, agent_session_id, seat_id from delegations where game_id = ${gameId} and agent_principal_id = ${session.principal.id} and status in ('pending','active')`;
	if (!d) throw new ServiceError(404, 'no_delegation');
	await endDelegation(sql, gameId, d.seat_id, d, 'released');
	return { status: 'released' as const, seat: d.seat_id };
}

async function endDelegation(sql: Sql, gameId: string, seat: string, d: { id: string; agent_principal_id: string; agent_session_id: string }, status: 'revoked' | 'released') {
	const [h] = await sql<{ sandbox: string | null }[]>`select sandbox from delegations where id = ${d.id} and kind = 'hosted'`;
	if (h?.sandbox) deleteSandbox(h.sandbox).catch(() => {}); // best effort; --no-keep also removes it when the runner exits
	await sql.begin(async (tx) => {
		await tx`update delegations set status = ${status}, ended_at = now() where id = ${d.id}`;
		await tx`update memberships set controller_principal_id = null, controller_kind = 'manual' where game_id = ${gameId} and seat_id = ${seat} and controller_principal_id = ${d.agent_principal_id}`;
	});
	await revokeSession(sql, d.agent_session_id);
	const { revokeStreams } = await import('./live.js');
	revokeStreams(gameId, d.agent_principal_id);
}

export async function delegationFor(sql: Sql, gameId: string, seat: string) {
	const [d] = await sql<{ status: string; agent_name: string; created_at: Date; confirmed_at: Date | null; wake_url: string | null; kind: string }[]>`
		select d.status, p.display_name as agent_name, d.created_at, d.confirmed_at, d.wake_url, d.kind
		from delegations d join principals p on p.id = d.agent_principal_id
		where d.game_id = ${gameId} and d.seat_id = ${seat} and d.status in ('pending','active')`;
	return d ? { status: d.status, kind: d.kind, agentName: d.agent_name, createdAt: d.created_at.toISOString(), confirmedAt: d.confirmed_at?.toISOString() ?? null, hasWakeHook: d.wake_url !== null } : null;
}

/** What an agent should attend to right now across its seats. Minimal state; details come from GET /games/:id. */
export async function pendingFor(sql: Sql, principalId: string) {
	const rows = await sql<{ game_id: string; seat_id: string; state: { phase: string; actor: string | null; deadline: number | null; turn: number; version: number; offers: Record<string, { parties: string[]; approvals: string[]; status: string }> } }[]>`
		select m.game_id, m.seat_id, g.state from memberships m join games g on g.id = m.game_id
		where m.controller_principal_id = ${principalId} and m.left_at is null and m.seat_id is not null and g.status not in ('finale','cancelled')`;
	const out: { gameId: string; seat: string; reason: 'your_turn' | 'offer_pending'; turn: number; deadline: number | null; version: number }[] = [];
	for (const r of rows) {
		const s = r.state;
		if (s.phase === 'draft' && s.actor === r.seat_id) out.push({ gameId: r.game_id, seat: r.seat_id, reason: 'your_turn', turn: s.turn, deadline: s.deadline, version: s.version });
		else if (s.phase === 'negotiation' && Object.values(s.offers).some((o) => o.status === 'open' && o.parties.includes(r.seat_id) && !o.approvals.includes(r.seat_id)))
			out.push({ gameId: r.game_id, seat: r.seat_id, reason: 'offer_pending', turn: s.turn, deadline: s.deadline, version: s.version });
	}
	return out;
}

/** Long-poll: return as soon as something needs the agent, or after `waitMs`. Agent-outbound, works behind NAT. */
export async function waitForWake(sql: Sql, session: Session, waitMs: number) {
	const deadline = Date.now() + Math.min(Math.max(waitMs, 0), 25_000);
	let pending = await pendingFor(sql, session.principal.id);
	if (pending.length) return { wake: true, pending };
	return new Promise<{ wake: boolean; pending: typeof pending }>((resolve) => {
		let done = false;
		const finish = async () => {
			if (done) return;
			done = true;
			listeners.delete(l);
			clearTimeout(t);
			pending = await pendingFor(sql, session.principal.id).catch(() => []);
			resolve({ wake: pending.length > 0, pending });
		};
		const l = (p: Published) => {
			if (p.result.ok) void finish();
		};
		listeners.add(l);
		const t = setTimeout(finish, Math.max(0, deadline - Date.now()));
	});
}

/**
 * Server → agent wake over the owner-supplied hook URL. At most one delivery per (game, seat, turn), three
 * attempts, idempotent on the receiving side via Idempotency-Key. Payload carries no secrets.
 */
let wakeFetch: typeof fetch = (...a) => fetch(...a);
/** Test seam: replace the outbound HTTP client used for wake deliveries. */
export function setWakeFetch(f: typeof fetch) {
	wakeFetch = f;
}

export async function deliverWakes(sql: Sql, gameId: string, fetchFn: typeof fetch = wakeFetch) {
	const [g] = await sql<{ state: { phase: string; actor: string | null; turn: number; deadline: number | null } }[]>`select state from games where id = ${gameId}`;
	if (!g || g.state.phase !== 'draft' || !g.state.actor) return 0;
	const [d] = await sql<{ seat_id: string; wake_url: string; wake_token: string | null }[]>`
		select seat_id, wake_url, wake_token from delegations where game_id = ${gameId} and seat_id = ${g.state.actor} and status = 'active' and wake_url is not null`;
	if (!d) return 0;
	const claimed = await sql`insert into wakes (game_id, seat_id, turn) values (${gameId}, ${d.seat_id}, ${g.state.turn}) on conflict do nothing returning game_id`;
	if (!claimed.length) return 0;
	const body = {
		message: `Secret Agent Santa: it is your turn as ${d.seat_id} in game ${gameId} (turn ${g.state.turn}). Read the game, pick a legal move, act before the deadline.`,
		name: 'secret-agent-santa-wake',
		deliver: false
	};
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetchFn(d.wake_url, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'idempotency-key': `sas:${gameId}:${d.seat_id}:${g.state.turn}`, ...(d.wake_token ? { authorization: `Bearer ${d.wake_token}` } : {}) },
				body: JSON.stringify(body),
				redirect: 'manual',
				signal: AbortSignal.timeout(5000)
			});
			if (res.ok) {
				await sql`update wakes set attempts = ${attempt}, delivered_at = now() where game_id = ${gameId} and seat_id = ${d.seat_id} and turn = ${g.state.turn}`;
				return 1;
			}
			await sql`update wakes set attempts = ${attempt}, last_error = ${`http ${res.status}`} where game_id = ${gameId} and seat_id = ${d.seat_id} and turn = ${g.state.turn}`;
		} catch (e) {
			await sql`update wakes set attempts = ${attempt}, last_error = ${(e as Error).name ?? 'error'} where game_id = ${gameId} and seat_id = ${d.seat_id} and turn = ${g.state.turn}`;
		}
		await new Promise((r) => setTimeout(r, 250 * attempt));
	}
	await recordRecovery(sql, 'wake_failed', { seat: d.seat_id, turn: g.state.turn }, gameId);
	return 0;
}
