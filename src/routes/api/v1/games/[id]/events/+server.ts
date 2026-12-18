import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled } from '#lib/server/api.js';
import { events } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

export const GET: RequestHandler = ({ params, locals, url }) =>
	handled(async () => json({ events: await events(requireDb(), locals.session, params.id, Number(url.searchParams.get('after') ?? 0)) }));
