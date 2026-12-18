import { json } from '@sveltejs/kit';
import type { ZodType } from 'zod';

export class ServiceError extends Error {
	constructor(
		public status: number,
		public code: string,
		message?: string
	) {
		super(message ?? code);
	}
}

export const MAX_BODY_BYTES = 16 * 1024;

/** Parse and validate a JSON body with a size bound. Never echoes the body back in errors. */
export async function readJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
	const len = Number(request.headers.get('content-length') ?? 0);
	if (len > MAX_BODY_BYTES) throw new ServiceError(413, 'payload_too_large');
	const text = await request.text();
	if (text.length > MAX_BODY_BYTES) throw new ServiceError(413, 'payload_too_large');
	let raw: unknown;
	try {
		raw = text ? JSON.parse(text) : {};
	} catch {
		throw new ServiceError(400, 'invalid_json');
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) throw new ServiceError(400, 'invalid_payload', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 300));
	return parsed.data;
}

/** Run a handler and turn ServiceError into a redacted JSON response. */
export async function handled(fn: () => Promise<Response>): Promise<Response> {
	try {
		return await fn();
	} catch (e) {
		if (e instanceof ServiceError) return json({ error: e.code, message: e.message === e.code ? undefined : e.message }, { status: e.status });
		const id = Math.random().toString(36).slice(2, 10);
		console.error(`[${id}]`, e instanceof Error ? e.message : e);
		return json({ error: 'internal', id }, { status: 500 });
	}
}

export function requireSession(locals: App.Locals) {
	if (!locals.session) throw new ServiceError(401, 'unauthenticated');
	return locals.session;
}
