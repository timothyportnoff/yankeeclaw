import { expect, test } from '@playwright/test';
import { apiUser, post, signIn } from './helpers.js';

test('manual participants reach a real draft from the host UI', async ({ page, browser }) => {
	await page.goto('/games/new');
	await signIn(page, 'Host Hal');
	await page.getByLabel('Room name').fill(`Real draft ${Date.now().toString(36)}`);
	await page.getByRole('button', { name: 'Create and continue' }).click();
	await expect(page).toHaveURL(/\/games\/([0-9a-f-]+)\/onboarding/);
	const gameId = /\/games\/([0-9a-f-]+)\//.exec(page.url())![1];

	// host goes straight to the gift step; three more players join and ready up over the API
	await page.goto(`/games/${gameId}/onboarding?step=5`);
	await page.getByLabel('Title').fill('Board game');
	await page.getByLabel(/^Value/).fill('25');
	await page.getByRole('button', { name: 'Save gift' }).click();
	await page.getByRole('button', { name: 'I am ready' }).click();
	await expect(page.getByText('You are ready')).toBeVisible();

	const others = [];
	for (const name of ['Ana', 'Ben', 'Cy']) {
		const c = await apiUser(browser, name);
		others.push(c);
		const j = await (await post(c.request, `/games/${gameId}/join`, { role: 'player' })).json();
		await post(c.request, `/games/${gameId}/actions`, { idempotencyKey: 'g', command: { type: 'SubmitGift', seat: j.seat, value: { amountMinor: 1000, currency: 'USD' }, title: `${name}'s gift` } });
		await post(c.request, `/games/${gameId}/actions`, { idempotencyKey: 'r', command: { type: 'Ready', seat: j.seat, ready: true } });
	}

	await page.goto(`/games/${gameId}`);
	await expect(page.getByText('4 of 64 seats · 4 ready')).toBeVisible();
	await expect(page.getByText('Everyone is ready.')).toBeVisible();
	await page.getByRole('button', { name: 'Start the draft' }).click();
	await expect(page.getByText('phase: draft')).toBeVisible();
	await expect(page.getByText('Acting')).toBeVisible();
	for (const c of others) await c.close();
});
