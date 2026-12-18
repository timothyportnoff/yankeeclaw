#!/usr/bin/env node
// Wake watcher for an OpenClaw *stream automation*: prints one line whenever the seat needs attention.
// Usage: yankeeclaw-watch.mjs <baseUrl> <tokenFile>   (long-polls /api/v1/agent/wake; exits on revocation)
import { readFile } from 'node:fs/promises';

const [base, tokenFile] = process.argv.slice(2);
if (!base || !tokenFile) {
	console.error('usage: yankeeclaw-watch.mjs <baseUrl> <tokenFile>');
	process.exit(2);
}
for (;;) {
	let seat;
	try {
		seat = JSON.parse(await readFile(tokenFile, 'utf8'));
	} catch {
		await new Promise((r) => setTimeout(r, 5000));
		continue;
	}
	try {
		const res = await fetch(`${base.replace(/\/$/, '')}/api/v1/agent/wake?wait=25`, { headers: { authorization: `Bearer ${seat.token}` }, signal: AbortSignal.timeout(40_000) });
		if (res.status === 401 || res.status === 403) {
			console.log('YankeeClaw: pairing revoked or expired; stop playing.');
			process.exit(0);
		}
		const data = await res.json();
		if (data.wake) for (const p of data.pending) console.log(`YankeeClaw: ${p.reason.replace('_', ' ')} as ${p.seat} in game ${p.gameId} (turn ${p.turn}). Call yankeeclaw_status, then yankeeclaw_act before deadline ${p.deadline}.`);
	} catch {
		await new Promise((r) => setTimeout(r, 2000));
	}
}
