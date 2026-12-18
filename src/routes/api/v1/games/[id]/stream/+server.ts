import type { RequestHandler } from './$types';
import { handled, requireSession, ServiceError } from '#lib/server/api.js';
import { audienceFor } from '#lib/server/game-service.js';
import { createStream } from '#lib/server/live.js';
import { resolveSession } from '#lib/server/auth/session.js';
import { requireDb } from '../../../_db.js';

/** Server-Sent Events. Reconnects send Last-Event-ID; the first connection may pass ?after=<version>. */
export const GET: RequestHandler = ({ params, locals, url, request, cookies }) =>
	handled(async () => {
		const sql = requireDb();
		const session = requireSession(locals);
		const audience = await audienceFor(sql, session, params.id); // throws 403/404 like a read
		const after = Number(request.headers.get('last-event-id') ?? url.searchParams.get('after') ?? 0) || 0;
		const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? cookies.get('sas_session');
		let body: ReadableStream<Uint8Array>;
		try {
			body = createStream({
				sql,
				gameId: params.id,
				session,
				audience,
				after,
				revalidate: async () => !!(await resolveSession(sql, token)) && !!(await audienceFor(sql, session, params.id).catch(() => null))
			});
		} catch (e) {
			if ((e as { code?: string }).code === 'too_many_streams') throw new ServiceError(429, 'too_many_streams');
			throw e;
		}
		return new Response(body, {
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' }
		});
	});
