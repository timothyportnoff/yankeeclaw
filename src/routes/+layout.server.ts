import { isolationStatus } from '#lib/server/openshell.js';
import type { LayoutServerLoad } from './$types';
import { hasDatabase } from '#lib/server/env.js';

export const load: LayoutServerLoad = async ({ locals }) => ({
	principal: locals.session?.principal ?? null,
	online: hasDatabase(),
	// Verified end to end with the real OpenClaw runtime (integrations/openclaw-plugin/README.md); set to 'false' to hide.
	externalAgents: process.env.AGENTS_EXTERNAL_ENABLED !== 'false',
	hosted: await isolationStatus()
});
