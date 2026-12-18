import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { admitHosted } from '#lib/server/hosted.js';
import { requireDb } from '../../../_db.js';

const schema = z.strictObject({ seat: z.string().min(1).max(16) });

/** Owner or host hands a seat to a server-hosted, sandboxed, scripted agent. Refused unless isolation is verified. */
export const POST: RequestHandler = ({ request, params, locals }) =>
	handled(async () => json(await admitHosted(requireDb(), requireSession(locals), params.id, (await readJson(request, schema)).seat), { status: 202 }));
