import type { LayoutServerLoad } from './$types';
import { hasDatabase } from '#lib/server/env.js';

export const load: LayoutServerLoad = ({ locals }) => ({
	principal: locals.session?.principal ?? null,
	online: hasDatabase()
});
