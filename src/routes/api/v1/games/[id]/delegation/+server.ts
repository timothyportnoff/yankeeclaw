import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { setDelegation } from '#lib/server/agents.js';
import { requireDb } from '../../../_db.js';

const schema = z.strictObject({ seat: z.string().min(1).max(16), action: z.enum(['confirm', 'revoke']) });

export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => {
		const { seat, action } = await readJson(request, schema);
		return json(await setDelegation(requireDb(), requireSession(locals), params.id, seat, action));
	});
