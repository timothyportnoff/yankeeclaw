import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db, hasDatabase } from '#lib/server/env.js';

/** Readiness: can serve game traffic. Never leaks hostnames or error text. */
export const GET: RequestHandler = async () => {
	if (!hasDatabase()) return json({ ready: false }, { status: 503 });
	try {
		await db()`select 1`;
		return json({ ready: true });
	} catch {
		return json({ ready: false }, { status: 503 });
	}
};
