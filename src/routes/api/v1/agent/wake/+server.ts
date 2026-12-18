import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, requireSession, ServiceError } from '#lib/server/api.js';
import { waitForWake } from '#lib/server/agents.js';
import { requireDb } from '../../_db.js';

/** Long-poll for "something needs you". ?wait=<seconds, max 25>. Works from behind NAT. */
export const GET: RequestHandler = ({ locals, url }) =>
	handled(async () => {
		const session = requireSession(locals);
		if (session.principal.kind !== 'agent') throw new ServiceError(403, 'forbidden', 'agents only');
		return json(await waitForWake(requireDb(), session, Number(url.searchParams.get('wait') ?? 0) * 1000));
	});
