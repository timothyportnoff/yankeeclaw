import type { PageServerLoad } from './$types';
import { discover } from '#lib/server/game-service.js';
import { db, hasDatabase } from '#lib/server/env.js';

export const load: PageServerLoad = async ({ url }) => {
	if (!hasDatabase()) return { games: [], nextCursor: null, error: 'offline' as const };
	try {
		return { ...(await discover(db(), url.searchParams.get('cursor'), 20)), error: null };
	} catch {
		return { games: [], nextCursor: null, error: 'unavailable' as const };
	}
};
