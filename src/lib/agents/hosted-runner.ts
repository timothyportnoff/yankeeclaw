/**
 * Hosted agent runner. Runs INSIDE an OpenShell sandbox (or, in tests, as a plain process clearly labelled
 * unsandboxed). Scripted: it uses the baseline policy, no model, so the game stays playable without any AI
 * subscription. It pairs with a one-time code, keeps the seat token in memory only, and exits when the game
 * ends or the seat is taken back. Bundled to integrations/hosted-agent/run.mjs by `npm run build:hosted`.
 */
import { choose, type Choice, type Revealed } from './policy.js';
import { personaFromPreferences, type Persona } from './persona.js';
import type { SeatView } from '#lib/engine/projection.js';

/** The owner's private preferences (if any) shape the persona; they never appear in output. */
export function decide(view: SeatView, seed: number, revealed: Revealed = {}, persona?: Persona): Choice {
	return choose(view, seed, persona ?? personaFromPreferences(null, seed), revealed);
}

type Env = Record<string, string | undefined>;

export async function run(env: Env, log: (s: string) => void = console.log, fetchFn: typeof fetch = fetch) {
	const base = (env.YANKEECLAW_BASE_URL ?? '').replace(/\/$/, '');
	const code = env.YANKEECLAW_PAIR_CODE;
	const seed = Number(env.YANKEECLAW_SEED ?? 7) | 0;
	const maxTurns = Number(env.YANKEECLAW_MAX_ACTIONS ?? 500);
	if (!base || !code) throw new Error('YANKEECLAW_BASE_URL and YANKEECLAW_PAIR_CODE are required');
	const call = async (method: string, path: string, body?: unknown, token?: string) => {
		const res = await fetchFn(`${base}/api/v1${path}`, {
			method,
			headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(40_000)
		});
		return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
	};
	const paired = await call('POST', '/pair', { code, agentName: env.YANKEECLAW_AGENT_NAME ?? 'Hosted bot (scripted)' });
	if (paired.status !== 201) throw new Error(`pairing failed: ${paired.data.error ?? paired.status}`);
	const token = paired.data.token as string;
	const gameId = paired.data.gameId as string;
	const seat = paired.data.seat as string;
	log(`paired as ${seat} in ${gameId} (${paired.data.status})`);
	let actions = 0;
	let idle = 0;
	let persona: Persona | undefined;
	while (actions < maxTurns && idle < 720) {
		const wake = await call('GET', '/agent/wake?wait=25', undefined, token);
		if (wake.status === 401 || wake.status === 403) return log('seat taken back; exiting');
		if (wake.status !== 200) {
			await new Promise((r) => setTimeout(r, 2000));
			continue;
		}
		const game = await call('GET', `/games/${gameId}`, undefined, token);
		if (game.status !== 200) return log(`cannot read game (${game.status}); exiting`);
		const view = game.data.view as SeatView;
		if (view.phase === 'cancelled' || (view.phase === 'finale' && view.rating !== null)) return log(`game ${view.phase}; exiting`);
		persona ??= personaFromPreferences((game.data.me as { preferences?: string | null } | null)?.preferences, seed);
		const c = decide(view, seed, (game.data.revealed as Revealed) ?? {}, persona);
		if (!c) {
			idle++;
			continue;
		}
		idle = 0;
		const r = await call('POST', `/games/${gameId}/actions`, { idempotencyKey: `hosted:${seat}:${view.version}:${c.command.type}`, command: { ...c.command, seat } }, token);
		actions++;
		// Public summary only; `c.why` stays private to this process.
		log(r.data.ok ? `${c.command.type} ok (v${r.data.version}): ${c.summary}` : `${c.command.type} rejected: ${(r.data.rejection as { reason?: string } | undefined)?.reason ?? r.data.error ?? r.status}`);
		if (!r.data.ok) await new Promise((res) => setTimeout(res, 1000));
	}
	log('action budget exhausted; exiting');
}

// Entry point when executed directly (bundled file or `node -e`).
const isMain = typeof process !== 'undefined' && (process.argv[1]?.endsWith('run.mjs') || process.env.YANKEECLAW_RUN === '1');
if (isMain) {
	run(process.env).catch((e) => {
		console.error(String(e?.message ?? e));
		process.exit(1);
	});
}
