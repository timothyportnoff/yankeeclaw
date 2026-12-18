import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { apiUser, post } from './helpers.js';

/**
 * Runs the bundled hosted-agent runner as a PLAIN PROCESS (unsandboxed; labelled so) against the real server
 * to prove the pairing + wake + act loop over HTTP. Sandbox isolation itself is verified separately by
 * scripts/openshell-verify.sh on a host with the OpenShell CLI.
 */
test('the bundled runner pairs over HTTP, plays its draft turns, and stops when the seat is taken back', async ({ browser }) => {
	test.setTimeout(120_000);
	const host = await apiUser(browser, 'Host');
	const g = await (await post(host.request, '/games', { name: `Runner ${Date.now().toString(36)}` })).json();
	const seats: { ctx: Awaited<ReturnType<typeof apiUser>>; seat: string }[] = [{ ctx: host, seat: g.seat }];
	for (const name of ['Owner', 'Ben', 'Cy']) {
		const ctx = await apiUser(browser, name);
		seats.push({ ctx, seat: (await (await post(ctx.request, `/games/${g.id}/join`, { role: 'player' })).json()).seat });
	}
	for (const s of seats) {
		await post(s.ctx.request, `/games/${g.id}/actions`, { idempotencyKey: 'g', command: { type: 'SubmitGift', seat: s.seat, value: { amountMinor: 500, currency: 'USD' }, title: `${s.seat} gift` } });
		await post(s.ctx.request, `/games/${g.id}/actions`, { idempotencyKey: 'r', command: { type: 'Ready', seat: s.seat, ready: true } });
	}
	const owner = seats[1];
	const { code } = await (await post(owner.ctx.request, `/games/${g.id}/pairing`, { seat: owner.seat })).json();
	expect(code).toBeTruthy();

	const lines: string[] = [];
	const child = spawn(process.execPath, ['integrations/hosted-agent/run.mjs'], {
		env: { ...process.env, YANKEECLAW_BASE_URL: 'http://localhost:4195', YANKEECLAW_PAIR_CODE: code, YANKEECLAW_AGENT_NAME: 'Runner (unsandboxed test)', YANKEECLAW_SEED: '11' },
		stdio: ['ignore', 'pipe', 'pipe']
	});
	child.stdout.on('data', (d) => lines.push(...String(d).trim().split('\n')));
	child.stderr.on('data', (d) => lines.push('ERR ' + String(d).trim()));
	const exited = new Promise<number | null>((r) => child.on('exit', r));
	try {
		await expect.poll(() => lines.some((l) => l.startsWith('paired as')), { timeout: 15_000 }).toBe(true);
		// external pairing is pending until the owner confirms
		expect((await (await post(owner.ctx.request, `/games/${g.id}/delegation`, { seat: owner.seat, action: 'confirm' })).json()).status).toBe('active');
		expect((await post(host.request, `/games/${g.id}/start`, {})).status()).toBe(200);

		// humans open whenever it is their turn; the runner handles the owner's seat
		const deadline = Date.now() + 60_000;
		let view = (await (await host.request.get(`/api/v1/games/${g.id}`)).json()).view;
		while (view.phase === 'draft' && Date.now() < deadline) {
			const s = seats.find((x) => x.seat === view.actor);
			if (s && s !== owner) {
				const mine = (await (await s.ctx.request.get(`/api/v1/games/${g.id}`)).json()).view;
				const open = mine.legalMoves.find((m: { type: string }) => m.type === 'open');
				if (open) await post(s.ctx.request, `/games/${g.id}/actions`, { idempotencyKey: `o${view.version}`, command: { type: 'Open', seat: s.seat, gift: open.gift } });
			} else await new Promise((r) => setTimeout(r, 300));
			view = (await (await host.request.get(`/api/v1/games/${g.id}`)).json()).view;
		}
		expect(view.phase).toBe('negotiation');
		expect(lines.filter((l) => /^(Open|Steal) ok/.test(l)).length).toBeGreaterThan(0);
		expect(lines.join('\n')).not.toMatch(/rejected/);

		// taking the seat back stops the runner
		await post(owner.ctx.request, `/games/${g.id}/delegation`, { seat: owner.seat, action: 'revoke' });
		expect(await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r('timeout'), 40_000))])).toBe(0);
		expect(lines.at(-1)).toMatch(/seat taken back|cannot read game \(40[13]\)/);
	} finally {
		if (child.exitCode === null) child.kill();
		for (const s of seats) await s.ctx.close();
	}
});
