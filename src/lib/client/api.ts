import { invalidateAll } from '$app/navigation';

export type ApiError = { status: number; error: string; message?: string };

/** JSON call to /api/v1. Browsers add Origin automatically, which the server requires for cookie-authenticated writes. */
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(`/api/v1${path}`, {
		method,
		headers: body !== undefined ? { 'content-type': 'application/json' } : {},
		body: body !== undefined ? JSON.stringify(body) : undefined,
		credentials: 'same-origin'
	});
	const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	if (!res.ok) throw { status: res.status, error: String(data.error ?? 'error'), message: data.message as string | undefined } satisfies ApiError;
	return data as T;
}

export const refresh = () => invalidateAll();

export const idem = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function describeError(e: unknown): string {
	const err = e as Partial<ApiError>;
	if (err?.error === 'database_unavailable') return 'The game server is not available right now.';
	if (err?.error === 'rate_limited') return 'Too many requests. Wait a moment.';
	if (err?.error === 'full') return 'This room is full (64 seats).';
	if (err?.error === 'invalid_invite') return 'This invitation is invalid, expired or already used.';
	if (err?.error === 'unauthenticated') return 'Choose a name first.';
	return err?.message || err?.error || 'Something went wrong.';
}
