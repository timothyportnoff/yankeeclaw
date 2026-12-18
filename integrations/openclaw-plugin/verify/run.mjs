// Orchestrates one REAL OpenClaw agent run against a running game server, with the scripted stand-in as the
// "model" (see scripted-model.mjs). Proves: plugin tools load, pairing + confirmation, wake, a legal move.
// usage: YANKEECLAW_BASE_URL=http://localhost:4195 OPENCLAW_DIR=<dir with node_modules/openclaw> OPENCLAW_STATE_DIR=<state> node verify/run.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const BASE = process.env.YANKEECLAW_BASE_URL ?? 'http://localhost:4195';
const OC_DIR = process.env.OPENCLAW_DIR ?? process.cwd();
const STATE = process.env.OPENCLAW_STATE_DIR ?? `${process.env.HOME}/.openclaw`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function session(name) {
	const r = await fetch(`${BASE}/api/v1/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ displayName: name }) });
	return r.headers.getSetCookie()[0].split(';')[0];
}
const call = (cookie, method, path, body) => fetch(`${BASE}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const host = await session('Host');
const game = (await call(host, 'POST', '/games', { name: `OpenClaw run ${Date.now().toString(36)}` })).data;
const players = [{ cookie: host, seat: game.seat, name: 'Host' }];
for (const n of ['Owner', 'Ben', 'Cy']) {
	const c = await session(n);
	players.push({ cookie: c, seat: (await call(c, 'POST', `/games/${game.id}/join`, { role: 'player' })).data.seat, name: n });
}
for (const p of players) {
	await call(p.cookie, 'POST', `/games/${game.id}/actions`, { idempotencyKey: 'g', command: { type: 'SubmitGift', seat: p.seat, value: { amountMinor: 1200, currency: 'USD' }, title: `${p.name}'s gift` } });
	await call(p.cookie, 'POST', `/games/${game.id}/actions`, { idempotencyKey: 'r', command: { type: 'Ready', seat: p.seat, ready: true } });
}
const owner = players[1];
const { code } = (await call(owner.cookie, 'POST', `/games/${game.id}/pairing`, { seat: owner.seat })).data;
log('room ready', game.id, 'agent seat', owner.seat, 'pairing code minted (not printed)');

const out = [];
const oc = spawn('node', ['node_modules/openclaw/openclaw.mjs', 'agent', 'exec', '--json', '--timeout', '240',
	`Pair with YankeeClaw using code ${code}. Then call yankeeclaw_status. If it is your turn, make one legal move with yankeeclaw_act. Otherwise call yankeeclaw_wait and check status again.`],
	{ cwd: OC_DIR, env: { ...process.env, OPENCLAW_STATE_DIR: STATE, OPENCLAW_HOME: STATE }, stdio: ['ignore', 'pipe', 'pipe'] });
oc.stdout.on('data', (d) => out.push(String(d)));
oc.stderr.on('data', (d) => out.push('ERR ' + String(d)));
const exited = new Promise((r) => oc.on('exit', r));

// wait for the agent to pair, confirm, start, and drive the other seats
let paired = false;
for (let i = 0; i < 90 && !paired; i++) {
	const d = (await call(owner.cookie, 'GET', `/games/${game.id}`)).data.delegation;
	if (d?.status === 'pending') { paired = true; log('agent paired:', d.agentName); }
	else await sleep(1000);
}
let agentMoved = null;
if (paired) {
	log('owner confirms →', (await call(owner.cookie, 'POST', `/games/${game.id}/delegation`, { seat: owner.seat, action: 'confirm' })).data);
	log('host starts →', (await call(host, 'POST', `/games/${game.id}/start`)).status);
	const t0 = Date.now();
	while (Date.now() - t0 < 150_000) {
		const g = (await call(host, 'GET', `/games/${game.id}`)).data;
		const v = g.view;
		if (v.phase !== 'draft') break;
		if (v.actor === owner.seat) { await sleep(1000); continue; } // the agent's turn: wait for OpenClaw
		const p = players.find((x) => x.seat === v.actor);
		const mine = (await call(p.cookie, 'GET', `/games/${game.id}`)).data.view;
		const open = mine.legalMoves.find((m) => m.type === 'open');
		if (open) await call(p.cookie, 'POST', `/games/${game.id}/actions`, { idempotencyKey: `o${v.version}`, command: { type: 'Open', seat: p.seat, gift: open.gift } });
		else await sleep(500);
		const ev = (await call(host, 'GET', `/games/${game.id}/events?after=0`)).data.events ?? [];
		agentMoved = ev.find((e) => (e.event.type === 'GiftOpened' || e.event.type === 'GiftStolen') && e.event.seat === owner.seat && !e.event.auto);
		if (agentMoved) break;
	}
	const ev = (await call(host, 'GET', `/games/${game.id}/events?after=0`)).data.events ?? [];
	agentMoved ??= ev.find((e) => (e.event.type === 'GiftOpened' || e.event.type === 'GiftStolen') && e.event.seat === owner.seat && !e.event.auto);
	log('agent move event:', JSON.stringify(agentMoved ?? null));
	log('timed-out turns for agent seat:', ev.filter((e) => e.event.type === 'TurnTimedOut' && e.event.seat === owner.seat).length);
}
const code2 = await Promise.race([exited, sleep(60_000).then(() => 'still running')]);
if (code2 === 'still running') oc.kill();
log('openclaw exit:', code2);
writeFileSync('openclaw-exec.out', out.join(''));
console.log(out.join('').split('\n').filter((l) => /tool|yankeeclaw|error|Error|result|status/i.test(l)).slice(-25).join('\n'));
process.exit(agentMoved ? 0 : 2);
