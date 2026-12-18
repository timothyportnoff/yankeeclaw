import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { db, hasDatabase } from '#lib/server/env.js';
import { resolveSession } from '#lib/server/auth/session.js';
import { allow } from '#lib/server/ratelimit.js';

export const SESSION_COOKIE = 'sas_session';
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Per-IP budgets. A whole party often shares one home router, so these are generous; RATE_LIMIT_API overrides.
const API_PER_MIN = Number(process.env.RATE_LIMIT_API ?? 1200);
const PAGE_PER_MIN = Number(process.env.RATE_LIMIT_PAGES ?? 1200);

export const handle: Handle = async ({ event, resolve }) => {
	const ip = event.getClientAddress();
	if (!allow(`ip:${ip}`, event.url.pathname.startsWith('/api/') ? API_PER_MIN : PAGE_PER_MIN)) {
		return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json' } });
	}

	// Browser sessions use a cookie; agents use a bearer token. Both are opaque and hashed at rest.
	const bearer = event.request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
	const cookie = event.cookies.get(SESSION_COOKIE);
	event.locals.session = null;
	event.locals.authVia = bearer ? 'bearer' : cookie ? 'cookie' : 'none';
	if (hasDatabase() && (bearer || cookie)) {
		try {
			event.locals.session = await resolveSession(db(), bearer ?? cookie);
		} catch {
			event.locals.session = null; // database down: treat as signed out, never crash the page
		}
	}

	// CSRF: cookie-authenticated mutations must come from our own origin. Bearer requests are not CSRF-able.
	if (MUTATING.has(event.request.method) && event.locals.authVia === 'cookie') {
		const origin = event.request.headers.get('origin');
		if (origin !== event.url.origin) return new Response(JSON.stringify({ error: 'bad_origin' }), { status: 403, headers: { 'content-type': 'application/json' } });
	}

	const response = await resolve(event);
	response.headers.set('referrer-policy', 'same-origin');
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	return response;
};

/** Redacted errors: unknown errors become a short message plus an id for the server log, never stack traces or query text. */
export const handleError: HandleServerError = ({ kind, error }) => {
	if (kind !== 'unknown') return; // app/framework/validation errors already carry a safe message
	const id = Math.random().toString(36).slice(2, 10);
	console.error(`[${id}]`, error instanceof Error ? error.message : error);
	return { message: 'Something went wrong', id };
};

/** Boot: recover durable timers and start the scheduler once per process. */
export const init = async () => {
	if (!hasDatabase()) return;
	const g = globalThis as { __sasScheduler?: boolean };
	if (g.__sasScheduler) return;
	g.__sasScheduler = true;
	try {
		const { recoverTimers, startScheduler } = await import('#lib/server/timers.js');
		const { listeners } = await import('#lib/server/game-service.js');
		const { migrate } = await import('#lib/server/db/migrate.js');
		const ran = await migrate(db());
		if (ran.length) console.log(`migrations applied: ${ran.join(', ')}`);
		const pending = await recoverTimers(db());
		console.log(`scheduler: ${pending} pending timer(s) recovered`);
		startScheduler(db(), (gameId, result) => listeners.forEach((l) => l({ gameId, result })));
	} catch (e) {
		console.error('scheduler failed to start', e instanceof Error ? e.message : e);
	}
};
