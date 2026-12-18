import type { Sql, Tx } from './db/client.js';
import { commitCommand, recordRecovery } from './db/store.js';
import type { Command, GameState } from '#lib/engine/types.js';

export type Actor = { principalId: string; sessionId: string };

/** Keep the single pending timer row in step with the state. Call inside the commit transaction. */
export async function syncTimer(tx: Tx | Sql, gameId: string, s: GameState) {
	if (s.deadline === null || s.phase === 'finale' || s.phase === 'cancelled') {
		await tx`delete from timers where game_id = ${gameId}`;
		return;
	}
	const kind = s.phase === 'draft' ? 'turn' : 'pass';
	const turn = s.phase === 'draft' ? s.turn : s.negotiationPass;
	await tx`
		insert into timers (game_id, kind, turn, due_at, fired_at) values (${gameId}, ${kind}, ${turn}, ${new Date(s.deadline)}, null)
		on conflict (game_id) do update set kind = excluded.kind, turn = excluded.turn, due_at = excluded.due_at, fired_at = null`;
}

/** Claim and fire every due timer exactly once. Returns the games whose timer fired. */
export async function runDueTimers(sql: Sql, system: Actor, now = Date.now(), publish?: (gameId: string, r: Awaited<ReturnType<typeof commitCommand>>) => void) {
	const due = await sql<{ game_id: string; kind: string; turn: string }[]>`
		update timers set fired_at = now()
		where fired_at is null and due_at <= ${new Date(now)}
		returning game_id, kind, turn`;
	const fired: string[] = [];
	for (const t of due) {
		fired.push(t.game_id);
		const cmd: Command = t.kind === 'turn' ? { type: 'Timeout', turn: Number(t.turn) } : { type: 'AdvancePass' };
		const key = `timer:${t.kind}:${t.turn}`;
		const r = await commitCommand(sql, t.game_id, system, key, cmd, now);
		if (r.ok) {
			await syncTimer(sql, t.game_id, r.state);
			if (r.state.phase === 'finale') await (await import('./game-service.js')).assignVirtualBuyers(sql, t.game_id);
			void (await import('./agents.js')).deliverWakes(sql, t.game_id).catch(() => 0);
		} else await sql`delete from timers where game_id = ${t.game_id} and fired_at is not null`;
		publish?.(t.game_id, r);
	}
	return fired;
}

/** On boot: count pending timers (they are durable, nothing to rebuild) and record the restart. */
export async function recoverTimers(sql: Sql) {
	const [{ count }] = await sql<{ count: string }[]>`select count(*) from timers where fired_at is null`;
	await recordRecovery(sql, 'restart', { pendingTimers: Number(count) });
	return Number(count);
}

export async function systemActor(sql: Sql): Promise<Actor> {
	const [p] = await sql<{ id: string }[]>`select id from principals where kind = 'operator' and display_name = 'system' limit 1`;
	const principalId = p?.id ?? (await sql<{ id: string }[]>`insert into principals (kind, display_name) values ('operator', 'system') returning id`)[0].id;
	const [s] = await sql<{ id: string }[]>`select id from sessions where principal_id = ${principalId} and revoked_at is null and expires_at > now() limit 1`;
	const sessionId = s?.id ?? (await sql<{ id: string }[]>`insert into sessions (principal_id, token_hash, expires_at) values (${principalId}, ${'system:' + principalId}, now() + interval '100 years') returning id`)[0].id;
	return { principalId, sessionId };
}

let running: ReturnType<typeof setInterval> | null = null;
/** Single-process poller. shortcut: one node only; use SKIP LOCKED claims across processes when scaling out. */
export function startScheduler(sql: Sql, publish?: Parameters<typeof runDueTimers>[3], intervalMs = 1000) {
	if (running) return () => {};
	let system: Actor | null = null;
	let busy = false;
	running = setInterval(async () => {
		if (busy) return;
		busy = true;
		try {
			system ??= await systemActor(sql);
			await runDueTimers(sql, system, Date.now(), publish);
		} catch (e) {
			console.error('scheduler', e instanceof Error ? e.message : e);
		} finally {
			busy = false;
		}
	}, intervalMs);
	return () => {
		if (running) clearInterval(running);
		running = null;
	};
}
