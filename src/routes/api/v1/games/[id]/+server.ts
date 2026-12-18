import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled } from '#lib/server/api.js';
import { readGame } from '#lib/server/game-service.js';
import { requireDb } from '../../_db.js';

export const GET: RequestHandler = ({ params, locals }) => handled(async () => json(await readGame(requireDb(), locals.session, params.id)));
