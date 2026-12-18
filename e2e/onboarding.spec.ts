import { expect, test } from '@playwright/test';
import { apiUser, noHorizontalOverflow, post, signIn, sql, storageIsClean } from './helpers.js';

test('fresh visitor creates a room and completes onboarding on a phone', async ({ page }) => {
	await page.goto('/');
	await noHorizontalOverflow(page);
	await page.getByRole('link', { name: 'Create a game' }).click();
	await signIn(page, 'Host Hana');
	await page.getByLabel('Room name').fill('Phone lodge');
	await page.getByRole('button', { name: 'Create and continue' }).click();
	await expect(page).toHaveURL(/\/games\/[0-9a-f-]+\/onboarding/);
	await noHorizontalOverflow(page);

	// 1 avatar (public)
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Avatar');
	await page.getByRole('radio', { name: 'mochi' }).click();
	await page.getByRole('button', { name: 'Save and continue' }).click();
	// 2 controller: agents unavailable, manual is the only live option
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Controller');
	await expect(page.getByText('Hosted agent')).toBeVisible();
	await expect(page.getByText('unavailable').first()).toBeVisible();
	const radios = page.getByRole('radio');
	await expect(radios).toHaveCount(3);
	for (let i = 1; i < 3; i++) await expect(radios.nth(i)).toBeDisabled();
	await page.getByRole('button', { name: 'Continue as manual' }).click();
	// 3 preferences: skippable
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Preferences');
	await page.getByRole('button', { name: 'Skip' }).click();
	// 4 rules
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rules');
	await expect(page.getByText('Who pays')).toBeVisible();
	await page.getByLabel('I understand the rules').check();
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	// 5 gift
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gift');
	await page.getByLabel('Title').fill('Hand-knit scarf');
	await page.getByLabel('Description').fill('Warm, green');
	await page.getByLabel(/^Value/).fill('22.50');
	await page.getByLabel(/Where to buy/).fill('https://shop.example.test/scarf');
	await page.getByRole('button', { name: 'Save gift' }).click();
	// 6 ready
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ready');
	await page.getByRole('button', { name: 'I am ready' }).click();
	await expect(page.getByText('You are ready')).toBeVisible();
	// refresh preserves progress (server is the draft store)
	await page.reload();
	await expect(page.getByText('You are ready')).toBeVisible();
	await page.goto(page.url().replace(/\?.*$/, '') + '?step=5');
	await expect(page.getByLabel('Title')).toHaveValue('Hand-knit scarf');
	await storageIsClean(page);
	// room shows readiness and host controls; start disabled with a reason
	await page.goto(page.url().replace(/\/onboarding.*$/, ''));
	await expect(page.getByText('1 of 64 seats · 1 ready')).toBeVisible();
	const start = page.getByRole('button', { name: 'Start the draft' });
	await expect(start).toBeDisabled();
	await expect(page.getByText('Needs at least 4 seats')).toBeVisible();
	await noHorizontalOverflow(page);
});

test('invitation: fresh use works, replay fails, expired fails', async ({ page, browser }) => {
	const host = await apiUser(browser, 'Host');
	const game = await (await post(host.request, '/games', { name: 'Invite only', visibility: 'unlisted' })).json();
	const inv = await (await post(host.request, `/games/${game.id}/invites`, { role: 'player' })).json();

	await page.goto(`/invite#${inv.token}`);
	await signIn(page, 'Guest Gil');
	await page.getByRole('button', { name: 'Accept and enter the room' }).click();
	await expect(page).toHaveURL(new RegExp(`/games/${game.id}/onboarding`));

	const again = await browser.newPage();
	await again.goto(`/invite#${inv.token}`);
	await signIn(again, 'Late Lou');
	await again.getByRole('button', { name: 'Accept and enter the room' }).click();
	await expect(again.getByRole('alert')).toContainText('invalid, expired or already used');
	await again.close();

	const inv2 = await (await post(host.request, `/games/${game.id}/invites`, { role: 'player' })).json();
	const db = sql();
	await db`update grants set expires_at = now() - interval '1 minute' where id = ${inv2.id ?? '00000000-0000-0000-0000-000000000000'} or token_hash = encode(sha256(${inv2.token}::bytea), 'hex')`;
	await db.end();
	const expired = await browser.newPage();
	await expired.goto(`/invite#${inv2.token}`);
	await signIn(expired, 'Expired Ed');
	await expired.getByRole('button', { name: 'Accept and enter the room' }).click();
	await expect(expired.getByRole('alert')).toContainText('invalid, expired or already used');
	await expired.close();
	await host.close();
});

test('a full room shows Full and refuses a 65th seat', async ({ page, browser }) => {
	test.slow();
	const host = await apiUser(browser, 'Host');
	const roomName = `Packed ${Date.now().toString(36)}`;
	const game = await (await post(host.request, '/games', { name: roomName })).json();
	const ctxs = [];
	for (let i = 2; i <= 64; i++) {
		const c = await apiUser(browser, `p${i}`);
		ctxs.push(c);
		expect((await post(c.request, `/games/${game.id}/join`, { role: 'player' })).status()).toBe(200);
	}
	await page.goto('/games');
	await signIn(page, 'Latecomer');
	const row = page.getByRole('listitem').filter({ hasText: roomName });
	await expect(row.getByText('64 of 64 seats')).toBeVisible();
	await expect(row.getByRole('button', { name: 'Full' })).toBeDisabled();
	// the API path is refused too
	const r = await page.request.post(`/api/v1/games/${game.id}/join`, { data: { role: 'player' }, headers: { origin: 'http://localhost:4190' } });
	expect(r.status()).toBe(409);
	expect((await r.json()).error).toBe('full');
	// spectating still works and the roster is searchable
	await row.getByRole('button', { name: 'Watch' }).click();
	await expect(page).toHaveURL(new RegExp(`/games/${game.id}$`));
	await page.getByLabel('Find a seat').fill('p37');
	await expect(page.getByRole('list', { name: 'Seats' }).getByRole('listitem')).toHaveCount(1);
	for (const c of ctxs) await c.close();
	await host.close();
});

test('keyboard-only journey from home to a created room', async ({ page }) => {
	await page.goto('/');
	await page.keyboard.press('Tab'); // skip link
	await expect(page.getByText('Skip to content')).toBeFocused();
	// Tab to the Create link and activate with Enter
	let guard = 0;
	while (!(await page.getByRole('link', { name: 'Create a game' }).evaluate((el) => el === document.activeElement)) && guard++ < 15) await page.keyboard.press('Tab');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/games\/new/);
	await page.keyboard.press('Tab');
	guard = 0;
	while (!(await page.getByLabel('Display name').evaluate((el) => el === document.activeElement)) && guard++ < 10) await page.keyboard.press('Tab');
	await page.keyboard.type('Keyboard Kay');
	await page.keyboard.press('Enter');
	await expect(page.getByLabel('Room name')).toBeVisible();
	await page.getByLabel('Room name').focus();
	await page.keyboard.type('Keys only');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/onboarding/);
	// focus is visible on the active radio
	await page.keyboard.press('Tab');
	const focused = await page.evaluate(() => {
		const el = document.activeElement as HTMLElement;
		const outline = getComputedStyle(el).outlineStyle;
		return { tag: el.tagName, outline };
	});
	expect(focused.outline).not.toBe('none');
});

test('home, rules, practice and rooms render with WebGL disabled at phone width', async ({ browser }) => {
	const ctx = await browser.newContext({ ...{ viewport: { width: 360, height: 740 } } });
	const page = await ctx.newPage();
	await page.addInitScript(() => {
		const orig = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
			if (String(type).includes('webgl')) return null;
			return (orig as unknown as (...a: unknown[]) => unknown).call(this, type, ...rest);
		} as typeof orig;
	});
	for (const path of ['/', '/rules', '/practice', '/games', '/invite']) {
		await page.goto(path);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await noHorizontalOverflow(page);
	}
	// practice turn is playable
	await page.goto('/practice');
	const move = page.getByRole('group', { name: 'Your legal moves' }).getByRole('button').first();
	await expect(move).toBeVisible();
	await move.click();
	await expect(page.getByText(/^You (opened|stole)/).first()).toBeVisible();
	await ctx.close();
});
