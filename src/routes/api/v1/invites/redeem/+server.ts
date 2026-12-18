import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { redeemInvite } from '#lib/server/game-service.js';
import { requireDb } from '../../_db.js';

const schema = z.object({ invite: z.string().min(10).max(200) });

/** Redeem an invitation whose game is unknown to the client; the token identifies the game. */
export const POST: RequestHandler = ({ request, locals }) =>
	handled(async () => json(await redeemInvite(requireDb(), requireSession(locals), (await readJson(request, schema)).invite)));
