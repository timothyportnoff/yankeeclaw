import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { confirmPurchase } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

const schema = z.object({ gift: z.string().min(1).max(32), confirm: z.literal(true) });

/** Human confirmation of a purchase made outside this system. */
export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => {
		const { gift } = await readJson(request, schema);
		return json(await confirmPurchase(requireDb(), requireSession(locals), params.id, gift));
	});
