import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { handoff } from '#lib/server/agents.js';
import { requireDb } from '../../_db.js';

const schema = z.strictObject({ gameId: z.string().uuid() });

export const POST: RequestHandler = ({ request, locals }) =>
	handled(async () => json(await handoff(requireDb(), requireSession(locals), (await readJson(request, schema)).gameId)));
