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
// src/lib/agents/persona.ts
/**
* An agent's opt-in taste and temperament. Private to the agent (and the owner it plays for): never projected,
* never mentioned in public summaries. `likes` are plain lowercase keywords matched against revealed gift text.
*/
const BASELINE = {
	name: "baseline",
	greed: .5,
	curiosity: .5,
	patience: .5,
	likes: []
};
const NAMES = [
	"Pip",
	"Fenn",
	"Bud",
	"Echo",
	"Rivet",
	"Frost",
	"Mochi",
	"Dash",
	"Maple"
];
const THEMES = [
	[
		"board",
		"game",
		"puzzle"
	],
	[
		"coffee",
		"tea",
		"mug"
	],
	["book", "novel"],
	[
		"lego",
		"robot",
		"kit"
	],
	[
		"candle",
		"cozy",
		"blanket"
	],
	["plant", "garden"],
	[
		"chocolate",
		"snack",
		"candy"
	],
	[
		"socks",
		"scarf",
		"wool"
	]
];
/** Deterministic variety for hosted and simulated agents. */
function personaFromSeed(seed) {
	const r = rng(seed);
	return {
		name: NAMES[Math.floor(r() * NAMES.length)],
		greed: Math.round(r() * 100) / 100,
		curiosity: Math.round(r() * 100) / 100,
		patience: Math.round(r() * 100) / 100,
		likes: THEMES[Math.floor(r() * THEMES.length)]
	};
}
/** Opt-in: the owner's private preference text becomes keyword likes. Untrusted text, tokenised only. */
function personaFromPreferences(text, seed) {
	const base = personaFromSeed(seed);
	const words = (text ?? "").toLowerCase().match(/[a-z]{3,}/g) ?? [];
	const stop = /* @__PURE__ */ new Set([
		"the",
		"and",
		"for",
		"with",
		"like",
		"love",
		"want",
		"something",
		"anything",
		"please",
		"not",
		"but"
	]);
	const likes = [...new Set(words.filter((w) => !stop.has(w)))].slice(0, 12);
	return likes.length ? {
		...base,
		likes
	} : base;
}
// src/lib/agents/policy.ts
const tokens = (s) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const label = (id, revealed) => revealed[id] ? `"${revealed[id].title.slice(0, 40)}"` : "a gift";
/** 0..~1.3. Unopened gifts are worth the persona's curiosity prior. */
function scoreGift(id, view, revealed, persona) {
	const g = view.gifts.find((x) => x.id === id);
	if (!g || !g.opened) return persona.curiosity;
	const value = g.value ? clamp(g.value.amountMinor / view.limits.budget.amountMinor, 0, 1) : .5;
	const text = revealed[id] ? tokens(`${revealed[id].title} ${revealed[id].description}`) : /* @__PURE__ */ new Set();
	const liked = persona.likes.filter((l) => text.has(l)).length;
	return value * (.5 + persona.greed) + .3 * Math.min(liked, 2);
}
function chooseDraftMove(view, seed, persona = BASELINE, revealed = {}) {
	if (view.phase !== "draft" || view.actor !== view.me) return null;
	const r = rng(seed ^ view.version);
	const steals = view.legalMoves.filter((m) => m.type === "steal").map((m) => ({
		...m,
		score: scoreGift(m.gift, view, revealed, persona)
	})).sort((a, b) => b.score - a.score);
	const opens = view.legalMoves.filter((m) => m.type === "open");
	const mystery = persona.curiosity + (r() - .5) * .2;
	const best = steals[0];
	if (best && (best.score > mystery || !opens.length)) return {
		command: {
			type: "Steal",
			gift: best.gift
		},
		summary: `stole ${label(best.gift, revealed)} from ${best.from}`,
		why: `score ${best.score.toFixed(2)} > mystery ${mystery.toFixed(2)}`
	};
	if (opens.length) return {
		command: {
			type: "Open",
			gift: opens[Math.floor(r() * opens.length)].gift
		},
		summary: "opened a mystery gift",
		why: `mystery ${mystery.toFixed(2)} >= best steal ${best?.score.toFixed(2) ?? "none"}`
	};
	return null;
}
/** Negotiation: answer offers first (consider → accept / counter / decline), then maybe propose one bounded swap. */
function decideNegotiation(view, seed, persona = BASELINE, revealed = {}) {
	if (view.phase !== "negotiation") return null;
	const r = rng(seed ^ view.version);
	const me = view.me;
	const mine = view.seats.find((s) => s.id === me)?.holding;
	if (!mine) return null;
	const myScore = scoreGift(mine, view, revealed, persona);
	const myLocked = view.gifts.find((g) => g.id === mine)?.locked ?? false;
	const myOpen = view.myOffers.filter((o) => o.status === "open");
	for (const o of myOpen) {
		if (o.proposer === me || o.approvals.includes(me)) continue;
		if (!o.considering.includes(me)) return {
			command: {
				type: "Consider",
				offer: o.id
			},
			summary: "is looking at an offer",
			why: "first look"
		};
		const gain = scoreGift(o.terms[me], view, revealed, persona) - myScore;
		if (gain > 0) return {
			command: {
				type: "Accept",
				offer: o.id
			},
			summary: "accepted a swap",
			why: `gain ${gain.toFixed(2)}`
		};
		const alt = myLocked ? null : bestPartner(view, revealed, persona, myScore, o.parties);
		if (alt && gain > -.3 && myOpen.filter((x) => x.proposer === me).length === 0) return {
			command: {
				type: "Counter",
				offer: o.id,
				newOffer: `${me}-c${view.version}`,
				terms: {
					[me]: alt.gift,
					[alt.seat]: mine
				}
			},
			summary: `countered with a different swap involving ${alt.seat}`,
			why: `gain ${gain.toFixed(2)} ≤ 0; ${alt.seat} holds something better (${alt.score.toFixed(2)})`
		};
		return {
			command: {
				type: "Reject",
				offer: o.id
			},
			summary: "declined a swap",
			why: `gain ${gain.toFixed(2)}`
		};
	}
	const myProposals = view.myOffers.filter((o) => o.proposer === me);
	if (myLocked || myProposals.some((o) => o.status === "open") || myProposals.length >= 2 * (view.negotiationPass + 1)) return null;
	if (r() < persona.patience) return null;
	const alt = bestPartner(view, revealed, persona, myScore + .1, []);
	if (!alt) return null;
	return {
		command: {
			type: "Propose",
			offer: `${me}-p${view.version}`,
			terms: {
				[me]: alt.gift,
				[alt.seat]: mine
			}
		},
		summary: `proposed a swap with ${alt.seat}`,
		why: `${alt.seat} holds ${alt.score.toFixed(2)} vs mine ${myScore.toFixed(2)}`
	};
}
function bestPartner(view, revealed, persona, threshold, exclude) {
	let best = null;
	for (const s of view.seats) {
		if (s.id === view.me || !s.holding || exclude.includes(s.id)) continue;
		if (view.gifts.find((x) => x.id === s.holding).locked) continue;
		const score = scoreGift(s.holding, view, revealed, persona);
		if (score > threshold && (!best || score > best.score)) best = {
			seat: s.id,
			gift: s.holding,
			score
		};
	}
	return best;
}
function rate(view, persona = BASELINE, revealed = {}) {
	if (view.phase !== "finale" || view.rating !== null) return null;
	const mine = view.seats.find((s) => s.id === view.me)?.holding;
	if (!mine) return null;
	const rating = clamp(Math.round(1 + 4 * scoreGift(mine, view, revealed, persona)), 1, 5);
	return {
		command: {
			type: "Rate",
			rating
		},
		summary: `rated the exchange ${rating}/5`,
		why: "score of final gift"
	};
}
/** One call for any phase. */
function choose(view, seed, persona = BASELINE, revealed = {}) {
	return chooseDraftMove(view, seed, persona, revealed) ?? decideNegotiation(view, seed, persona, revealed) ?? rate(view, persona, revealed);
}
// src/lib/agents/hosted-runner.ts
/**
* Hosted agent runner. Runs INSIDE an OpenShell sandbox (or, in tests, as a plain process clearly labelled
* unsandboxed). Scripted: it uses the baseline policy, no model, so the game stays playable without any AI
* subscription. It pairs with a one-time code, keeps the seat token in memory only, and exits when the game
* ends or the seat is taken back. Bundled to integrations/hosted-agent/run.mjs by `npm run build:hosted`.
*/
/** The owner's private preferences (if any) shape the persona; they never appear in output. */
function decide(view, seed, revealed = {}, persona) {
	return choose(view, seed, persona ?? personaFromPreferences(null, seed), revealed);
}
async function run(env, log = console.log, fetchFn = fetch) {
	const base = (env.YANKEECLAW_BASE_URL ?? "").replace(/\/$/, "");
	const code = env.YANKEECLAW_PAIR_CODE;
	const seed = Number(env.YANKEECLAW_SEED ?? 7) | 0;
	const maxTurns = Number(env.YANKEECLAW_MAX_ACTIONS ?? 500);
	if (!base || !code) throw new Error("YANKEECLAW_BASE_URL and YANKEECLAW_PAIR_CODE are required");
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
		agentName: env.YANKEECLAW_AGENT_NAME ?? "Hosted bot (scripted)"
	});
	if (paired.status !== 201) throw new Error(`pairing failed: ${paired.data.error ?? paired.status}`);
	const token = paired.data.token;
	const gameId = paired.data.gameId;
	const seat = paired.data.seat;
	log(`paired as ${seat} in ${gameId} (${paired.data.status})`);
	let actions = 0;
	let idle = 0;
	let persona;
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
		persona ??= personaFromPreferences(game.data.me?.preferences, seed);
		const c = decide(view, seed, game.data.revealed ?? {}, persona);
		if (!c) {
			idle++;
			continue;
		}
		idle = 0;
		const r = await call("POST", `/games/${gameId}/actions`, {
			idempotencyKey: `hosted:${seat}:${view.version}:${c.command.type}`,
			command: {
				...c.command,
				seat
			}
		}, token);
		actions++;
		log(r.data.ok ? `${c.command.type} ok (v${r.data.version}): ${c.summary}` : `${c.command.type} rejected: ${r.data.rejection?.reason ?? r.data.error ?? r.status}`);
		if (!r.data.ok) await new Promise((res) => setTimeout(res, 1e3));
	}
	log("action budget exhausted; exiting");
}
if (typeof process !== "undefined" && (process.argv[1]?.endsWith("run.mjs") || process.env.YANKEECLAW_RUN === "1")) run(process.env).catch((e) => {
	console.error(String(e?.message ?? e));
	process.exit(1);
});
export { decide, run };
