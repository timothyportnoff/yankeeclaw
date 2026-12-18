import { isolationStatus } from '#lib/server/openshell.js';
import type { LayoutServerLoad } from './$types';
import { hasDatabase } from '#lib/server/env.js';

export const load: LayoutServerLoad = async ({ locals }) => ({
	principal: locals.session?.principal ?? null,
	online: hasDatabase(),
	// Operators flip this only after verifying an external agent end to end on their deployment.
	externalAgents: process.env.AGENTS_EXTERNAL_ENABLED === 'true',
	hosted: await isolationStatus()
});
