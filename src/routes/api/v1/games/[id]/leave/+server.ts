import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, requireSession } from '#lib/server/api.js';
import { leave } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

export const POST: RequestHandler = ({ params, locals }) => handled(async () => json(await leave(requireDb(), requireSession(locals), params.id)));
