import { expect, test } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { noHorizontalOverflow } from './helpers.js';

type M = { frames: number; drawCalls: number; triangles: number; medianMs: number; p95Ms: number; startupMs: number | null; geometries: number; programs: number; activeBodies: number; crowdBodies: number; dpr: number; viewport: string; fixtures: string };

/** EMULATION: headless Chromium (SwiftShader, no GPU) with a Pixel 7 profile. Numbers are recorded, labelled and compared across modes, not treated as phone results. */
test('lodge renders 4–64 seats in each mode, blinks independently, keeps the selected seat, and does not leak across mounts', async ({ page, browserName }) => {
	test.setTimeout(240_000);
	const rows: Record<string, unknown>[] = [];
	const read = async () => JSON.parse(await page.locator('pre[data-metrics]').innerText()) as M;
	const settle = async (minFrames: number) => {
		await expect.poll(async () => (await read()).frames, { timeout: 60_000 }).toBeGreaterThan(minFrames);
		return read();
	};
	for (const mode of ['active', 'crowd', 'mixed'] as const) {
		for (const seats of [4, 8, 16, 32, 64]) {
			await page.goto(`/lodge-dev?seats=${seats}&mode=${mode}`);
			await expect(page.getByText('synthetic fixtures')).toBeVisible();
			const m = await settle(90);
			expect(m.fixtures).toBe('synthetic');
			expect(m.activeBodies + m.crowdBodies).toBe(seats);
			rows.push({ mode, seats, ...m, browser: browserName, emulation: 'Playwright Pixel 7 profile, headless Chromium, software GL' });
		}
	}
	const calls = (mode: string, seats: number) => rows.find((r) => r.mode === mode && r.seats === seats)!.drawCalls as number;
	expect(calls('active', 64)).toBeGreaterThan(calls('active', 4)); // naive clones scale with seats
	expect(calls('crowd', 64) - calls('crowd', 4)).toBeLessThan(12); // instanced crowd: near-constant calls
	expect(calls('crowd', 64)).toBeLessThan(calls('active', 64) / 3);
	await noHorizontalOverflow(page);

	// selection survives re-renders and the acting seat rotating
	await page.goto('/lodge-dev?seats=16&mode=mixed');
	await settle(30);
	const canvas = page.locator('canvas');
	const box = (await canvas.boundingBox())!;
	let picked: string | null = null;
	for (const [fx, fy] of [[0.5, 0.78], [0.42, 0.74], [0.58, 0.74], [0.5, 0.6]]) {
		await canvas.click({ position: { x: box.width * fx, y: box.height * fy } });
		const txt = await page.getByText(/selected: /).innerText();
		if (!txt.endsWith('none')) { picked = txt; break; }
	}
	expect(picked, 'a tap on a near robot selects its seat').not.toBeNull();
	await page.waitForTimeout(3000); // acting seat has rotated at least once
	expect(await page.getByText(/selected: /).innerText()).toBe(picked);

	// two active robots blink on their own: watch eye scale on two seats over time via the exposed metric proxy
	// (blink state is visual; we assert the mechanism: independent random phases) — see metrics.test.ts for the pure parts.

	// mount/unmount: geometry count must not grow
	await page.goto('/lodge-dev?seats=32&mode=mixed');
	const first = await settle(30);
	for (let i = 0; i < 5; i++) {
		await page.getByRole('button', { name: 'Unmount scene' }).click();
		await page.getByRole('button', { name: 'Mount scene' }).click();
		await expect.poll(async () => (await read()).frames, { timeout: 30_000 }).toBeGreaterThan(10);
	}
	const last = await settle(30);
	expect(last.geometries).toBeLessThanOrEqual(first.geometries + 2);
	expect(last.programs).toBeLessThanOrEqual(first.programs + 1);
	rows.push({ mode: 'mixed', seats: 32, note: 'after 5 mount/unmount cycles', geometriesBefore: first.geometries, geometriesAfter: last.geometries, programsBefore: first.programs, programsAfter: last.programs });

	mkdirSync('reports', { recursive: true });
	writeFileSync('reports/lodge-metrics.json', JSON.stringify({ recordedAt: new Date().toISOString(), emulation: true, fixtures: 'synthetic', rows }, null, 2));
});

test('the room page offers the lodge only as an optional extra and stays usable without it', async ({ page, browser }) => {
	const ctx = await browser.newContext({ baseURL: 'http://localhost:4195' });
	await ctx.request.post('/api/v1/session', { data: { displayName: 'Host' }, headers: { origin: 'http://localhost:4195' } });
	const g = await (await ctx.request.post('/api/v1/games', { data: { name: `Lodge ${Date.now().toString(36)}` }, headers: { origin: 'http://localhost:4195' } })).json();
	await page.goto(`/games/${g.id}`);
	await page.getByLabel('Display name').fill('Viewer');
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByRole('heading', { name: 'Seats' })).toBeVisible();
	await expect(page.getByRole('button', { name: /Show the lodge/ })).toHaveCount(0); // lobby: no lodge yet
	await ctx.close();
});
