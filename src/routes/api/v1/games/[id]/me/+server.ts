import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { handled, readJson, requireSession } from '#lib/server/api.js';
import { profileSchema, updateProfile } from '#lib/server/game-service.js';
import { requireDb } from '../../../_db.js';

export const PATCH: RequestHandler = ({ request, params, locals }) =>
	handled(async () => json(await updateProfile(requireDb(), requireSession(locals), params.id, await readJson(request, profileSchema))));
