import type { PageServerLoad } from './$types';
import { myGift } from '#lib/server/game-service.js';
import { db } from '#lib/server/env.js';

export const load: PageServerLoad = async ({ params, locals, parent }) => {
	const { game } = await parent();
	const seat = game?.mySeats[0];
	const gift = seat && locals.session ? await myGift(db(), locals.session, params.id, seat).catch(() => null) : null;
	return { gift };
};
