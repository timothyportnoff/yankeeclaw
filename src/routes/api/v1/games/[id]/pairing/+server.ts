import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { createPairingCode } from '#lib/server/agents.js';
import { requireDb } from '../../../_db.js';

const schema = z.strictObject({ seat: z.string().min(1).max(16) });

export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => json(await createPairingCode(requireDb(), requireSession(locals), params.id, (await readJson(request, schema)).seat), { status: 201 }));
