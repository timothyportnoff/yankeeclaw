import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson } from '#lib/server/api.js';
import { createPrincipal, createSession, revokeSession, SESSION_TTL_MS } from '#lib/server/auth/session.js';
import { SESSION_COOKIE } from '../../../../hooks.server.js';
import { requireDb } from '../_db.js';

const schema = z.object({ displayName: z.string().trim().min(1).max(40) });

/** Create an anonymous human principal and a cookie session. No password: identity is the device's cookie. */
export const POST: RequestHandler = ({ request, cookies, url }) =>
	handled(async () => {
		const sql = requireDb();
		const { displayName } = await readJson(request, schema);
		const principal = await createPrincipal(sql, 'human', displayName);
		const { token, expiresAt } = await createSession(sql, principal.id, SESSION_TTL_MS);
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires: expiresAt });
		return json({ principal }, { status: 201 });
	});

export const GET: RequestHandler = ({ locals }) =>
	handled(async () => json({ principal: locals.session?.principal ?? null, via: locals.authVia }));

export const DELETE: RequestHandler = ({ locals, cookies }) =>
	handled(async () => {
		if (locals.session) await revokeSession(requireDb(), locals.session.id);
		cookies.delete(SESSION_COOKIE, { path: '/' });
		return json({ ok: true });
	});
