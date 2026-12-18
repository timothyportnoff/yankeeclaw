import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, requireSession, ServiceError } from '#lib/server/api.js';
import { myGift } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

export const GET: RequestHandler = ({ params, locals, url }) =>
	handled(async () => {
		const seat = url.searchParams.get('seat');
		if (!seat) throw new ServiceError(400, 'invalid_payload', 'seat required');
		return json({ gift: await myGift(requireDb(), requireSession(locals), params.id, seat) });
	});
