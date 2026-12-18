import { ServiceError } from '#lib/server/api.js';
import { db, hasDatabase } from '#lib/server/env.js';

/** Honest failure when the database is not configured or not reachable. */
export function requireDb() {
	if (!hasDatabase()) throw new ServiceError(503, 'database_unavailable');
	return db();
}
