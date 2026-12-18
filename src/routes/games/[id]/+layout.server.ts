import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { ServiceError } from '#lib/server/api.js';
import { readGame } from '#lib/server/game-service.js';
import { db, hasDatabase } from '#lib/server/env.js';

export const load: LayoutServerLoad = async ({ params, locals }) => {
	if (!hasDatabase()) error(503, 'The game server is offline');
	try {
		return { game: await readGame(db(), locals.session, params.id), denied: null };
	} catch (e) {
		if (e instanceof ServiceError && e.status === 404) error(404, 'No such room');
		if (e instanceof ServiceError && (e.status === 401 || e.status === 403)) return { game: null, denied: e.message };
		throw e;
	}
};
