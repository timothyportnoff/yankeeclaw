/**
 * Live updates over Server-Sent Events. One stream per (game, session). Every event is audience-projected
 * at send time; ids are state versions so clients detect gaps and resync from a snapshot.
 */
import { publicEvent, seatEvent } from '#lib/engine/projection.js';
import type { Event } from '#lib/engine/types.js';
import type { Session } from './auth/session.js';
import type { Sql } from './db/client.js';
import { loadEvents } from './db/store.js';
import { listeners, type Published } from './game-service.js';

export type Audience = { seat: string | null };

type Stream = { gameId: string; principalId: string; sessionId: string; close: () => void };
const streams = new Set<Stream>();

/** Hard bounds. shortcut: in-memory, single process; move the registry to Postgres LISTEN/NOTIFY when scaling out. */
export const MAX_STREAMS_PER_PRINCIPAL = 4;
export const MAX_BUFFERED_EVENTS = 200;
export const HEARTBEAT_MS = 15_000;

export function streamCount(filter?: Partial<Pick<Stream, 'gameId' | 'principalId'>>) {
	return [...streams].filter((s) => (!filter?.gameId || s.gameId === filter.gameId) && (!filter?.principalId || s.principalId === filter.principalId)).length;
}

/** Close every stream a principal holds on a game (membership change, kick, seat revoked). */
export function revokeStreams(gameId: string, principalId: string) {
	for (const s of streams) if (s.gameId === gameId && s.principalId === principalId) s.close();
}

/** Close every stream of a session (sign-out, expiry). */
export function revokeSessionStreams(sessionId: string) {
	for (const s of streams) if (s.sessionId === sessionId) s.close();
}

const encoder = new TextEncoder();
const frame = (id: number | null, type: string, data: unknown) => encoder.encode(`${id !== null ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);

export type StreamOptions = {
	sql: Sql;
	gameId: string;
	session: Session;
	audience: Audience;
	after: number;
	/** Re-check that the session and membership are still valid; return false to close. */
	revalidate: () => Promise<boolean>;
	revalidateMs?: number;
	heartbeatMs?: number;
};

/**
 * Build the SSE body. Order: catch-up from the database (events > after), then live events as they are
 * published. Live events that arrive during catch-up are queued and de-duplicated by version.
 */
export function createStream(o: StreamOptions): ReadableStream<Uint8Array> {
	if (streamCount({ gameId: o.gameId, principalId: o.session.principal.id }) >= MAX_STREAMS_PER_PRINCIPAL) {
		throw Object.assign(new Error('too many streams'), { code: 'too_many_streams' });
	}
	const project = (e: Event) => (o.audience.seat ? seatEvent(e, o.audience.seat) : publicEvent(e));
	let last = o.after;
	let closed = false;
	let timers: ReturnType<typeof setInterval>[] = [];
	let entry: Stream;
	let listener: ((p: Published) => void) | null = null;

	return new ReadableStream<Uint8Array>({
		async start(controller) {
			const close = () => {
				if (closed) return;
				closed = true;
				timers.forEach(clearInterval);
				if (listener) listeners.delete(listener);
				streams.delete(entry);
				try {
					controller.enqueue(frame(null, 'closed', { reason: 'revoked' }));
					controller.close();
				} catch {
					/* already closed by the client */
				}
			};
			entry = { gameId: o.gameId, principalId: o.session.principal.id, sessionId: o.session.id, close };
			streams.add(entry);

			const send = (version: number, e: Event) => {
				if (closed || version <= last) return; // duplicates and out-of-order replays are dropped here
				last = version;
				const data = project(e);
				if (data) controller.enqueue(frame(version, 'game', { version, event: data }));
				// Slow client: the stream buffers; past the bound we drop the connection and let it resync.
				if ((controller.desiredSize ?? 0) < -MAX_BUFFERED_EVENTS) close();
			};

			// Live events that arrive during catch-up are queued, then flushed in order; `send` drops duplicates.
			const deliver = (p: Published) => {
				if (!p.result.ok) return;
				const first = p.result.version - p.result.events.length;
				p.result.events.forEach((e, i) => send(first + i + 1, e));
			};
			const pending: Published[] = [];
			let catchingUp = true;
			listener = (p) => {
				if (p.gameId !== o.gameId) return;
				if (catchingUp) pending.push(p);
				else deliver(p);
			};
			listeners.add(listener);
			controller.enqueue(encoder.encode(`retry: 2000\n: connected\n\n`));
			for (const row of await loadEvents(o.sql, o.gameId, o.after)) send(row.version, row.event);
			catchingUp = false;
			pending.splice(0).forEach(deliver);
			controller.enqueue(frame(null, 'ready', { version: last }));

			timers.push(setInterval(() => !closed && controller.enqueue(encoder.encode(`: ping\n\n`)), o.heartbeatMs ?? HEARTBEAT_MS));
			timers.push(
				setInterval(async () => {
					if (closed) return;
					if (!(await o.revalidate().catch(() => false))) close();
				}, o.revalidateMs ?? 60_000)
			);
		},
		cancel() {
			closed = true;
			timers.forEach(clearInterval);
			if (listener) listeners.delete(listener);
			streams.delete(entry);
		}
	});
}
