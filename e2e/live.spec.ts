import { expect, test } from '@playwright/test';
import { apiUser, post, signIn } from './helpers.js';

test('two browsers and a spectator see readiness changes without reloading', async ({ browser }) => {
	const host = await apiUser(browser, 'Host');
	const name = `Room ${Date.now().toString(36)}`;
	const game = await (await post(host.request, '/games', { name })).json();

	const p1 = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
	await p1.goto(`/games/${game.id}`);
	await signIn(p1, 'Player One');
	await p1.getByRole('button', { name: 'Take a seat' }).click();
	await expect(p1).toHaveURL(/onboarding/);
	await p1.goto(`/games/${game.id}`);
	await expect(p1.getByText('Live', { exact: true })).toBeVisible();

	const spec = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
	await spec.goto(`/games/${game.id}`);
	await signIn(spec, 'Watcher');
	await spec.getByRole('button', { name: 'Watch' }).click();
	await expect(spec.getByText('1 watching')).toBeVisible();

	// a third participant joins and readies up over the API; both open pages update live
	const api3 = await apiUser(browser, 'Api Three');
	const j = await (await post(api3.request, `/games/${game.id}/join`, { role: 'player' })).json();
	await expect(p1.getByText('3 of 64 seats')).toBeVisible();
	await expect(spec.getByText('3 of 64 seats')).toBeVisible();
	await post(api3.request, `/games/${game.id}/actions`, { idempotencyKey: 'g', command: { type: 'SubmitGift', seat: j.seat, value: { amountMinor: 100, currency: 'USD' }, title: 'Tea' } });
	await post(api3.request, `/games/${game.id}/actions`, { idempotencyKey: 'r', command: { type: 'Ready', seat: j.seat, ready: true } });
	await expect(p1.getByText('3 of 64 seats · 1 ready')).toBeVisible();
	await expect(spec.getByText('3 of 64 seats · 1 ready')).toBeVisible();

	// the spectator's page never received private data
	const body = await spec.content();
	expect(body).not.toContain('Tea');
	await p1.context().close();
	await spec.context().close();
	await api3.close();
	await host.close();
});
