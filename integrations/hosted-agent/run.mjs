// src/lib/engine/rng.ts
/** Deterministic PRNG (mulberry32). Same seed → same sequence on every platform. */
function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a = a + 0x6d2b79f5 >>> 0;
		let t = a;
		t = Math.imul(t ^ t >>> 15, t | 1);
		t ^= t + Math.imul(t ^ t >>> 7, t | 61);
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}
// src/lib/agents/policy.ts
function chooseDraftMove(view, seed) {
	if (view.phase !== "draft" || view.actor !== view.me) return null;
	const r = rng(seed ^ view.version);
	const steals = view.legalMoves.filter((m) => m.type === "steal");
	const opens = view.legalMoves.filter((m) => m.type === "open");
	if (steals.length && r() < steals.length / (steals.length + opens.length + 1)) return {
		type: "Steal",
		gift: steals[Math.floor(r() * steals.length)].gift
	};
	if (opens.length) return {
		type: "Open",
		gift: opens[Math.floor(r() * opens.length)].gift
	};
	if (steals.length) return {
		type: "Steal",
		gift: steals[0].gift
	};
	return null;
}
/** Baseline negotiation: consider first, then accept bilateral offers at 50 %, reject three-way ones. */
function respondToOffers(view, seed) {
	if (view.phase !== "negotiation") return null;
	const r = rng(seed ^ view.version);
	for (const o of view.myOffers) {
		if (o.status !== "open" || o.proposer === view.me || o.approvals.includes(view.me)) continue;
		if (!o.considering.includes(view.me)) return {
			offer: o.id,
			type: "Consider"
		};
		if (o.parties.length === 2 && r() < .5) return {
			offer: o.id,
			type: "Accept"
		};
		return {
			offer: o.id,
			type: "Reject"
		};
	}
	return null;
}
// src/lib/agents/hosted-runner.ts
/**
* Hosted agent runner. Runs INSIDE an OpenShell sandbox (or, in tests, as a plain process clearly labelled
* unsandboxed). Scripted: it uses the baseline policy, no model, so the game stays playable without any AI
* subscription. It pairs with a one-time code, keeps the seat token in memory only, and exits when the game
* ends or the seat is taken back. Bundled to integrations/hosted-agent/run.mjs by `npm run build:hosted`.
*/
function decide(view, seed) {
	if (view.phase === "draft") return chooseDraftMove(view, seed);
	if (view.phase === "negotiation") return respondToOffers(view, seed);
	if (view.phase === "finale" && view.rating === null) return {
		type: "Rate",
		rating: 3 + seed % 3
	};
	return null;
}
async function run(env, log = console.log, fetchFn = fetch) {
	const base = (env.SANTA_BASE_URL ?? "").replace(/\/$/, "");
	const code = env.SANTA_PAIR_CODE;
	const seed = Number(env.SANTA_SEED ?? 7) | 0;
	const maxTurns = Number(env.SANTA_MAX_ACTIONS ?? 500);
	if (!base || !code) throw new Error("SANTA_BASE_URL and SANTA_PAIR_CODE are required");
	const call = async (method, path, body, token) => {
		const res = await fetchFn(`${base}/api/v1${path}`, {
			method,
			headers: {
				"content-type": "application/json",
				...token ? { authorization: `Bearer ${token}` } : {}
			},
			body: body === void 0 ? void 0 : JSON.stringify(body),
			signal: AbortSignal.timeout(4e4)
		});
		return {
			status: res.status,
			data: await res.json().catch(() => ({}))
		};
	};
	const paired = await call("POST", "/pair", {
		code,
		agentName: env.SANTA_AGENT_NAME ?? "Hosted bot (scripted)"
	});
	if (paired.status !== 201) throw new Error(`pairing failed: ${paired.data.error ?? paired.status}`);
	const token = paired.data.token;
	const gameId = paired.data.gameId;
	const seat = paired.data.seat;
	log(`paired as ${seat} in ${gameId} (${paired.data.status})`);
	let actions = 0;
	let idle = 0;
	while (actions < maxTurns && idle < 720) {
		const wake = await call("GET", "/agent/wake?wait=25", void 0, token);
		if (wake.status === 401 || wake.status === 403) return log("seat taken back; exiting");
		if (wake.status !== 200) {
			await new Promise((r) => setTimeout(r, 2e3));
			continue;
		}
		const game = await call("GET", `/games/${gameId}`, void 0, token);
		if (game.status !== 200) return log(`cannot read game (${game.status}); exiting`);
		const view = game.data.view;
		if (view.phase === "cancelled" || view.phase === "finale" && view.rating !== null) return log(`game ${view.phase}; exiting`);
		const d = decide(view, seed);
		if (!d) {
			idle++;
			continue;
		}
		idle = 0;
		const r = await call("POST", `/games/${gameId}/actions`, {
			idempotencyKey: `hosted:${seat}:${view.version}:${d.type}`,
			command: {
				...d,
				seat
			}
		}, token);
		actions++;
		log(r.data.ok ? `${d.type} ok (v${r.data.version})` : `${d.type} rejected: ${r.data.rejection?.reason ?? r.data.error ?? r.status}`);
		if (!r.data.ok) await new Promise((res) => setTimeout(res, 1e3));
	}
	log("action budget exhausted; exiting");
}
if (typeof process !== "undefined" && (process.argv[1]?.endsWith("run.mjs") || process.env.SANTA_RUN === "1")) run(process.env).catch((e) => {
	console.error(String(e?.message ?? e));
	process.exit(1);
});
export { decide, run };
