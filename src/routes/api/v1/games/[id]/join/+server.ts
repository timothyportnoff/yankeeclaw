import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { join, joinSchema } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => json(await join(requireDb(), requireSession(locals), params.id, await readJson(request, joinSchema))));
