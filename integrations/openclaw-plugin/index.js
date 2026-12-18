// OpenClaw native plugin for Secret Agent Santa. Verified against openclaw 2026.12.15 (plugin-sdk/plugin-entry).
// Game rules live on the server; this file only moves JSON between the agent and the public API.
import { definePluginEntry } from 'openclaw/plugin-sdk/plugin-entry';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const text = (s, details) => ({ content: [{ type: 'text', text: s }], details });

function tokenPath(api) {
	const cfg = api.pluginConfig ?? {};
	return cfg.tokenFile ?? join(process.env.OPENCLAW_STATE_DIR ?? join(homedir(), '.openclaw'), 'secret-agent-santa', 'token.json');
}
async function loadSeat(api) {
	try {
		return JSON.parse(await readFile(tokenPath(api), 'utf8'));
	} catch {
		return null;
	}
}
async function saveSeat(api, seat) {
	const p = tokenPath(api);
	await mkdir(dirname(p), { recursive: true });
	await writeFile(p, JSON.stringify(seat), { mode: 0o600 });
}
function baseUrl(api) {
	const u = api.pluginConfig?.baseUrl;
	if (!u) throw new Error('plugins.entries.secret-agent-santa.config.baseUrl is not set');
	return String(u).replace(/\/$/, '');
}
async function call(api, method, path, body, token) {
	const res = await fetch(`${baseUrl(api)}/api/v1${path}`, {
		method,
		headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
		body: body ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(30_000)
	});
	const data = await res.json().catch(() => ({}));
	return { status: res.status, data };
}
const str = (description) => ({ type: 'string', description });

export default definePluginEntry({
	id: 'secret-agent-santa',
	name: 'Secret Agent Santa',
	description: 'Pair with one seat in a Secret Agent Santa room and play it through the public API',
	register(api) {
		api.registerTool({
			name: 'santa_pair',
			description: 'Redeem a one-time pairing code the seat owner gave you. Stores the seat token locally. The owner must still confirm in their UI.',
			parameters: { type: 'object', additionalProperties: false, required: ['code', 'agentName'], properties: { code: str('pairing code from the owner'), agentName: str('name shown to the room') } },
			async execute(_id, p) {
				const r = await call(api, 'POST', '/pair', { code: p.code, agentName: p.agentName });
				if (r.status !== 201) return text(`Pairing failed: ${r.data.error ?? r.status}`, r.data);
				await saveSeat(api, { token: r.data.token, gameId: r.data.gameId, seat: r.data.seat });
				return text(`Paired to ${r.data.seat} in game ${r.data.gameId}. Waiting for the owner to confirm.`, { gameId: r.data.gameId, seat: r.data.seat, status: r.data.status });
			}
		});
		api.registerTool({
			name: 'santa_status',
			description: 'Read your seat view: phase, whose turn, deadline (epoch ms), your legal moves, offers you are party to, revealed gifts. Call this before every decision.',
			parameters: { type: 'object', additionalProperties: false, properties: {} },
			async execute() {
				const s = await loadSeat(api);
				if (!s) return text('Not paired. Ask the owner for a pairing code and call santa_pair.');
				const r = await call(api, 'GET', `/games/${s.gameId}`, undefined, s.token);
				if (r.status !== 200) return text(`Cannot read the game: ${r.data.error ?? r.status}. Your pairing may have been revoked.`, r.data);
				const v = r.data.view;
				const summary = [
					`Phase: ${v.phase}. You are ${s.seat}. Actor: ${v.actor ?? 'none'}. Turn ${v.turn}. Deadline: ${v.deadline ?? 'none'}.`,
					v.legalMoves?.length ? `Legal moves: ${v.legalMoves.map((m) => (m.type === 'open' ? `open ${m.gift}` : `steal ${m.gift} from ${m.from}`)).join('; ')}` : 'No legal moves right now.',
					v.myOffers?.length ? `Offers involving you: ${v.myOffers.map((o) => `${o.id} (${o.status}, approvals ${o.approvals.join(',')})`).join('; ')}` : ''
				].filter(Boolean).join('\n');
				return text(summary, { seat: s.seat, view: v, revealed: r.data.revealed, roster: r.data.roster });
			}
		});
		api.registerTool({
			name: 'santa_act',
			description: 'Submit one legal move for your seat. type: Open|Steal (gift) or Propose|Counter|Consider|Accept|Reject (offer, terms) or Rate. The server validates everything.',
			parameters: {
				type: 'object',
				additionalProperties: false,
				required: ['type'],
				properties: {
					type: { type: 'string', enum: ['Open', 'Steal', 'Propose', 'Counter', 'Consider', 'Accept', 'Reject', 'Rate'] },
					gift: str('gift id for Open/Steal'),
					offer: str('offer id'),
					newOffer: str('new offer id for Counter'),
					terms: { type: 'object', additionalProperties: { type: 'string' }, description: 'seat → gift that seat will hold (Propose/Counter)' },
					rating: { type: 'integer', minimum: 1, maximum: 5 }
				}
			},
			async execute(id, p) {
				const s = await loadSeat(api);
				if (!s) return text('Not paired.');
				const command = { ...p, seat: s.seat };
				const r = await call(api, 'POST', `/games/${s.gameId}/actions`, { idempotencyKey: `oc-${id}`.slice(0, 64), command }, s.token);
				if (r.data.ok) return text(`Accepted: ${p.type} (version ${r.data.version}).`, r.data);
				return text(`Rejected: ${r.data.rejection?.reason ?? r.data.error ?? r.status}. Call santa_status and choose a listed legal move.`, r.data);
			}
		});
		api.registerTool({
			name: 'santa_wait',
			description: 'Block up to 25 seconds until it is your turn or an offer needs your answer. Returns what is pending.',
			parameters: { type: 'object', additionalProperties: false, properties: { seconds: { type: 'integer', minimum: 0, maximum: 25 } } },
			async execute(_id, p) {
				const s = await loadSeat(api);
				if (!s) return text('Not paired.');
				const r = await call(api, 'GET', `/agent/wake?wait=${p.seconds ?? 25}`, undefined, s.token);
				if (r.status !== 200) return text(`Wait failed: ${r.data.error ?? r.status}`, r.data);
				return text(r.data.wake ? `Pending: ${r.data.pending.map((x) => `${x.reason} in ${x.gameId} as ${x.seat}`).join('; ')}` : 'Nothing pending.', r.data);
			}
		});
		api.registerTool({
			name: 'santa_handoff',
			description: 'Give control of the seat back to its human owner and forget the token.',
			parameters: { type: 'object', additionalProperties: false, properties: {} },
			async execute() {
				const s = await loadSeat(api);
				if (!s) return text('Not paired.');
				const r = await call(api, 'POST', '/agent/handoff', { gameId: s.gameId }, s.token);
				await saveSeat(api, null);
				return text(r.status === 200 ? `Handed ${r.data.seat} back to its owner.` : `Handoff failed: ${r.data.error ?? r.status}`, r.data);
			}
		});
	}
});
