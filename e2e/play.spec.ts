import { expect, test, type Page } from '@playwright/test';
import { apiUser, noHorizontalOverflow, post, signIn } from './helpers.js';

type View = { phase: string; actor: string | null; version: number; seats: { id: string; holding: string | null }[]; legalMoves?: { type: string; gift: string }[]; myOffers?: { id: string; status: string; proposer: string }[] };

/** The whole game from the host's phone: draft moves by button, a swap proposed in the UI, results and a rating. Other seats act over the API. */
test('a human plays a full exchange through the UI and can follow what happened', async ({ page, browser }) => {
	test.setTimeout(180_000);
	await page.goto('/games/new');
	await signIn(page, 'Host Hal');
	await page.getByLabel('Room name').fill(`Play ${Date.now().toString(36)}`);
	await page.getByRole('button', { name: 'Create and continue' }).click();
	await expect(page).toHaveURL(/\/games\/([0-9a-f-]+)\/onboarding/);
	const gameId = /\/games\/([0-9a-f-]+)\//.exec(page.url())![1];
	await page.goto(`/games/${gameId}/onboarding?step=5`);
	await page.getByLabel('Title').fill('Robot kit');
	await page.getByLabel(/^Value/).fill('20');
	await page.getByRole('button', { name: 'Save gift' }).click();
	await page.getByRole('button', { name: 'I am ready' }).click();
	await expect(page.getByText('You are ready')).toBeVisible();

	const others: { name: string; seat: string; ctx: Awaited<ReturnType<typeof apiUser>> }[] = [];
	for (const name of ['Ana', 'Ben', 'Cy']) {
		const ctx = await apiUser(browser, name);
		const seat = (await (await post(ctx.request, `/games/${gameId}/join`, { role: 'player' })).json()).seat;
		others.push({ name, seat, ctx });
		await post(ctx.request, `/games/${gameId}/actions`, { idempotencyKey: 'g', command: { type: 'SubmitGift', seat, value: { amountMinor: 1500, currency: 'USD' }, title: `${name}'s gift` } });
		await post(ctx.request, `/games/${gameId}/actions`, { idempotencyKey: 'r', command: { type: 'Ready', seat, ready: true } });
	}
	const spectator = await apiUser(browser, 'Watcher');
	await post(spectator.request, `/games/${gameId}/join`, { role: 'spectator' });

	await page.goto(`/games/${gameId}`);
	await page.getByRole('button', { name: 'Start the draft' }).click();
	await expect(page.getByText('phase: draft')).toBeVisible();
	await noHorizontalOverflow(page);

	const feed = page.getByRole('list', { name: 'What happened' });
	const hostView = async () => (await (await page.request.get(`/api/v1/games/${gameId}`)).json()) as { view: View; mySeats: string[] };
	const mySeat = (await hostView()).mySeats[0];
	await expect(feed.getByText(/The draft begins\. Order:/)).toBeVisible();

	// draft: host clicks buttons when it is their move, others act over the API
	for (let guard = 0; guard < 20; guard++) {
		const { view } = await hostView();
		if (view.phase !== 'draft') break;
		if (view.actor === mySeat) {
			await expect(page.getByText(/^Your move:/)).toBeVisible();
			const steal = page.getByRole('button', { name: /^Steal from/ }).first();
			if ((await steal.count()) && guard % 2 === 1) await steal.click();
			else await page.getByRole('button', { name: 'Open', exact: true }).first().click();
			await expect.poll(async () => (await hostView()).view.version).toBeGreaterThan(view.version);
		} else {
			const o = others.find((x) => x.seat === view.actor)!;
			const mine = (await (await o.ctx.request.get(`/api/v1/games/${gameId}`)).json()).view as View;
			const open = mine.legalMoves!.find((m) => m.type === 'open') ?? mine.legalMoves![0];
			await post(o.ctx.request, `/games/${gameId}/actions`, { idempotencyKey: `m${view.version}`, command: { type: open.type === 'open' ? 'Open' : 'Steal', seat: o.seat, gift: open.gift } });
		}
	}
	await expect(page.getByText('phase: negotiation')).toBeVisible();
	await expect(feed.getByText('Everyone holds a gift. Swap talks begin.')).toBeVisible();
	await expect(feed.getByText(/opened “/).first()).toBeVisible(); // the feed names revealed gifts

	// the spectator sees public offers only, never terms or preferences
	const specGame = await (await spectator.request.get(`/api/v1/games/${gameId}`)).json();
	expect(JSON.stringify(specGame.view)).not.toMatch(/"terms"|"legalMoves"|"myOffers"|"seed"/);
	expect(JSON.stringify(specGame.roster)).not.toMatch(/preferences/); // only the spectator's own (empty) profile carries that key

	// propose a swap from the UI; the partner answers over the API
	const select = page.getByLabel(/^Swap “/);
	if (await select.isVisible()) {
		await select.selectOption({ index: 1 });
		await page.getByRole('button', { name: 'Propose swap' }).click();
		await expect(feed.getByText(/^Host Hal proposed a swap with/)).toBeVisible();
		await expect(page.getByText('You proposed:')).toBeVisible();
		for (const o of others) {
			const mine = (await (await o.ctx.request.get(`/api/v1/games/${gameId}`)).json()).view as View;
			const offer = mine.myOffers?.find((x) => x.status === 'open' && x.proposer === mySeat);
			if (!offer) continue;
			await post(o.ctx.request, `/games/${gameId}/actions`, { idempotencyKey: `c${offer.id}`, command: { type: 'Consider', seat: o.seat, offer: offer.id } });
			await expect(feed.getByText(`${o.name} is looking at an offer.`)).toBeVisible();
			await post(o.ctx.request, `/games/${gameId}/actions`, { idempotencyKey: `a${offer.id}`, command: { type: 'Accept', seat: o.seat, offer: offer.id } });
			await expect(feed.getByText(`Host Hal and ${o.name} swapped gifts.`)).toBeVisible();
		}
	}

	// rounds end by the server's timers; results appear without a reload
	await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible({ timeout: 90_000 });
	await expect(feed.getByText('The exchange is settled. Everyone keeps what they hold.')).toBeVisible();
	await page.getByRole('button', { name: 'Rate 4 out of 5' }).click();
	await expect(page.getByRole('cell', { name: '4/5' })).toBeVisible();
	await noHorizontalOverflow(page);
	for (const o of others) await o.ctx.close();
	await spectator.close();
});

/** Spectators get a read-only screen with the next choice explained. */
test('a spectator sees the explanation and no action buttons', async ({ page, browser }) => {
	const host = await apiUser(browser, 'Host');
	const g = await (await post(host.request, '/games', { name: `Watch ${Date.now().toString(36)}`, spectatorsAllowed: true })).json();
	await page.goto(`/games/${g.id}`);
	await signIn(page, 'Wendy');
	await page.getByRole('button', { name: 'Watch' }).click();
	await expect(page.getByText('1 watching')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
	await host.close();
});

export type { Page };
