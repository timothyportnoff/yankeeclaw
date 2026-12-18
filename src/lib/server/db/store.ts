import { createGame, decide } from '#lib/engine/engine.js';
import type { Limits } from '#lib/engine/limits.js';
import type { Command, Event, GameState, Rejection } from '#lib/engine/types.js';
import type { Sql, Tx } from './client.js';

export type Actor = { principalId: string; sessionId: string };

export type CommitResult =
	| { ok: true; version: number; events: Event[]; state: GameState; replayed: boolean }
	| { ok: false; rejection: Rejection; version: number; replayed: boolean };

export const STALE: Rejection = { type: 'Rejected', command: 'Cancel', reason: 'stale', detail: 'state version changed' };

export async function createGameRow(
	sql: Sql,
	input: { name: string; hostPrincipalId: string; visibility?: 'public' | 'unlisted'; spectatorsAllowed?: boolean; limits?: Partial<Limits> }
) {
	const state = createGame(input.limits);
	const [row] = await sql<{ id: string }[]>`
		insert into games (name, visibility, spectators_allowed, host_principal_id, state)
		values (${input.name}, ${input.visibility ?? 'public'}, ${input.spectatorsAllowed ?? true}, ${input.hostPrincipalId}, ${sql.json(state as never)})
		returning id`;
	return row.id;
}

export async function loadGame(sql: Sql, gameId: string) {
	const [row] = await sql<{ version: string; state: GameState; status: string }[]>`
		select version, state, status from games where id = ${gameId}`;
	return row ? { version: Number(row.version), state: row.state, status: row.status } : null;
}

export async function loadEvents(sql: Sql, gameId: string, after = 0) {
	const rows = await sql<{ version: string; payload: Event }[]>`
		select version, payload from game_events where game_id = ${gameId} and version > ${after} order by version`;
	return rows.map((r) => ({ version: Number(r.version), event: r.payload }));
}

/**
 * Apply one command transactionally. The accepted events, the new state snapshot, the ownership
 * mirror and the idempotent decision record commit together or not at all. Returns the committed
 * events; callers publish only what this returns.
 */
export async function commitCommand(
	sql: Sql,
	gameId: string,
	actor: Actor,
	idempotencyKey: string,
	cmd: Command,
	now: number,
	expectedVersion?: number
): Promise<CommitResult> {
	return sql.begin((tx) => commitIn(tx, gameId, actor, idempotencyKey, cmd, now, expectedVersion));
}

/** Same as commitCommand but inside a caller-owned transaction (e.g. join = membership + AddSeat atomically). */
export async function commitIn(
	tx: Tx,
	gameId: string,
	actor: Actor,
	idempotencyKey: string,
	cmd: Command,
	now: number,
	expectedVersion?: number
): Promise<CommitResult> {
	{
		const [game] = await tx<{ version: string; state: GameState }[]>`
			select version, state from games where id = ${gameId} for update`;
		if (!game) throw new Error('game not found');
		const version = Number(game.version);

		const [prior] = await tx<{ accepted: boolean; result: CommitResult; version_after: string }[]>`
			select accepted, result, version_after from decisions
			where game_id = ${gameId} and principal_id = ${actor.principalId} and session_id = ${actor.sessionId} and idempotency_key = ${idempotencyKey}`;
		if (prior) return { ...prior.result, replayed: true } as CommitResult;

		let result: CommitResult;
		if (expectedVersion !== undefined && expectedVersion !== version) {
			result = { ok: false, rejection: { ...STALE, command: cmd.type }, version, replayed: false };
		} else {
			const d = decide(game.state, cmd, now);
			if (!d.ok) result = { ok: false, rejection: d.rejection, version, replayed: false };
			else {
				const next = d.state;
				const rows = d.events.map((e, i) => ({ game_id: gameId, version: version + i + 1, type: e.type, payload: e as never }));
				await tx`insert into game_events ${tx(rows)}`;
				const updated = await tx`
					update games set version = ${next.version}, state = ${tx.json(next as never)}, status = ${next.phase},
						updated_at = now(), finished_at = case when ${next.phase} in ('finale','cancelled') then now() else finished_at end
					where id = ${gameId} and version = ${version}`;
				if (updated.count !== 1) throw new Error('concurrent modification');
				await tx`delete from holdings where game_id = ${gameId}`;
				const holding = Object.values(next.seats).filter((s) => s.holding).map((s) => ({ game_id: gameId, seat_id: s.id, gift_id: s.holding! }));
				if (holding.length) await tx`insert into holdings ${tx(holding)}`;
				result = { ok: true, version: next.version, events: d.events, state: next, replayed: false };
			}
		}
		await tx`insert into decisions ${tx({
			game_id: gameId,
			principal_id: actor.principalId,
			session_id: actor.sessionId,
			idempotency_key: idempotencyKey,
			command_type: cmd.type,
			accepted: result.ok,
			result: result as never,
			version_before: version,
			version_after: result.ok ? result.version : version
		})}`;
		return result;
	}
}

export async function recordRecovery(sql: Sql, kind: string, detail: Record<string, unknown> = {}, gameId: string | null = null) {
	await sql`insert into recovery_events (game_id, kind, detail) values (${gameId}, ${kind}, ${sql.json(detail as never)})`;
}
