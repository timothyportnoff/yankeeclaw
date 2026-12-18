import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import postgres from 'postgres';

export const DB = process.env.DATABASE_URL_TEST ?? 'postgres://postgres:yankeeclaw_test@127.0.0.1:55432/yankeeclaw_test';
export const sql = () => postgres(DB, { max: 2 });

export async function signIn(page: Page, name: string) {
	await page.getByLabel('Display name').fill(name);
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByLabel('Display name')).toHaveCount(0);
}

/** API-only participant used to fill rooms quickly. */
export async function apiUser(browser: Browser, name: string) {
	const ctx = await browser.newContext({ baseURL: 'http://localhost:4195' });
	const r = await ctx.request.post('/api/v1/session', { data: { displayName: name }, headers: { origin: 'http://localhost:4195' } });
	expect(r.status()).toBe(201);
	return ctx;
}

export const post = (req: APIRequestContext, path: string, data: unknown) => req.post(`/api/v1${path}`, { data, headers: { origin: 'http://localhost:4195' } });

export async function noHorizontalOverflow(page: Page) {
	const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(over, 'page should not scroll horizontally').toBeLessThanOrEqual(0);
}

export async function storageIsClean(page: Page) {
	const dump = await page.evaluate(() => ({
		local: Object.keys(localStorage),
		session: Object.keys(sessionStorage).filter((k) => !k.startsWith('sveltekit:')),
		blob: JSON.stringify({ ...localStorage, ...sessionStorage })
	}));
	expect(dump.local).toEqual([]);
	expect(dump.session).toEqual([]); // only SvelteKit's own navigation bookkeeping may remain
	expect(dump.blob).not.toMatch(/scarf|gift-|yc_session|token/i);
	const cookies = await page.context().cookies();
	for (const c of cookies) expect(c.httpOnly, `${c.name} must be HttpOnly`).toBe(true);
}
