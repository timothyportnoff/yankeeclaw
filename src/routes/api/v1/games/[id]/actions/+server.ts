import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { act, actionSchema } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

/** The single command path shared by humans and agents. */
export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => {
		const r = await act(requireDb(), requireSession(locals), params.id, await readJson(request, actionSchema));
		return json(r, { status: r.ok ? 200 : 409 });
	});
