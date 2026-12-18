import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { createInvite } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

const schema = z.object({ role: z.enum(['player', 'spectator']).default('player') });

export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => json(await createInvite(requireDb(), requireSession(locals), params.id, (await readJson(request, schema)).role), { status: 201 }));
