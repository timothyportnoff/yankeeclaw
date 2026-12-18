import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, readJson } from '#lib/server/api.js';
import { pair, pairSchema } from '#lib/server/agents.js';
import { requireDb } from '../_db.js';

/** External agent redeems a pairing code. Returns its bearer token exactly once. */
export const POST: RequestHandler = ({ request }) => handled(async () => json(await pair(requireDb(), await readJson(request, pairSchema)), { status: 201 }));
