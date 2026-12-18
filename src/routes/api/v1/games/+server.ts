import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { createGame, createGameSchema, discover } from '#lib/server/game-service.js';
import { requireDb } from '../_db.js';

export const GET: RequestHandler = ({ url }) =>
	handled(async () => json(await discover(requireDb(), url.searchParams.get('cursor'), Number(url.searchParams.get('limit') ?? 20))));

export const POST: RequestHandler = ({ request, locals }) =>
	handled(async () => {
		const session = requireSession(locals);
		const input = await readJson(request, createGameSchema);
		return json(await createGame(requireDb(), session, input), { status: 201 });
	});
