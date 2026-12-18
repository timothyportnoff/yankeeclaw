import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createPrincipal, createSession, resolveSession, revokeSession, type Session } from './auth/session.js';
import { act, audienceFor, createGame, createGameSchema, join, leave, start } from './game-service.js';
import { createStream, MAX_BUFFERED_EVENTS, revokeStreams, streamCount } from './live.js';

const URL = process.env.DATABASE_URL_TEST;

type Frame = { id?: number; event: string; data: Record<string, unknown> };
function parse(chunks: string[]): Frame[] {
	return chunks
		.join('')
		.split('\n\n')
		.filter((b) => b.includes('event:'))
		.map((b) => {
			const id = /^id: (\d+)/m.exec(b)?.[1];
			return { id: id ? Number(id) : undefined, event: /^event: (\S+)/m.exec(b)![1], data: JSON.parse(/^data: (.*)$/m.exec(b)![1]) };
		});
}

/** Read frames until `until` returns true or the stream closes / times out. */
async function read(stream: ReadableStream<Uint8Array>, until: (f: Frame[]) => boolean, ms = 3000) {
	const reader = stream.getReader();
	const chunks: string[] = [];
	const dec = new TextDecoder();
	const deadline = Date.now() + ms;
	let done = false;
	while (!done && Date.now() < deadline && !until(parse(chunks))) {
		const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((res) => setTimeout(() => res({ done: true, value: undefined }), deadline - Date.now()))]);
		if (r.done) break;
		chunks.push(dec.decode(r.value));
	}
	done = true;
	return { frames: parse(chunks), reader };
}

describe.skipIf(!URL)('live streams (disposable database)', () => {
	let sql: Sql;
	const schema = `live_${Date.now().toString(36)}`;
	let n = 0;
	const key = () => `k${++n}`;
	beforeAll(async () => {
		const root = connect(URL);
		await root.unsafe(`create schema ${schema}`);
		await root.end();
		sql = connect(URL + `?options=-c%20search_path%3D${schema}`);
		await migrate(sql);
	});
	afterAll(() => sql?.end());

	async function human(name: string) {
		const p = await createPrincipal(sql, 'human', name);
		const { token } = await createSession(sql, p.id);
		return { session: (await resolveSession(sql, token))!, token };
	}
	const open = (gameId: string, session: Session, after = 0, extra: Partial<Parameters<typeof createStream>[0]> = {}) =>
		createStream({ sql, gameId, session, audience: { seat: null }, after, revalidate: async () => true, heartbeatMs: 60_000, ...extra });

	it('catch-up then live: a spectator and two players converge; terms stay with the parties', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'live' }));
		const b = await human('b');
		const bs = await join(sql, b.session, g.id, { role: 'player' });
		const spec = await human('spec');
		await join(sql, spec.session, g.id, { role: 'spectator' });

		// spectator connects late with after=0 → catches up from the log, then gets live events
		const specStream = open(g.id, spec.session, 0);
		const hostStream = open(g.id, host.session, 0, { audience: await audienceFor(sql, host.session, g.id) });
		const first = await read(specStream, (f) => f.some((x) => x.event === 'ready'));
		expect(first.frames.filter((f) => f.event === 'game').map((f) => f.id)).toEqual([1, 2]); // AddSeat ×2
		await act(sql, host.session, g.id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat: g.seat, value: { amountMinor: 1, currency: 'USD' }, title: 'T', description: '' } });
		const dec = new TextDecoder();
		const chunk = await first.reader.read();
		const live = parse([dec.decode(chunk.value)]);
		expect(live[0]).toMatchObject({ id: 3, event: 'game', data: { version: 3, event: { type: 'GiftSubmitted', seat: g.seat } } });
		expect(JSON.stringify(live[0].data)).not.toContain('"value"'); // spectator never sees gift values
		const hostFrames = await read(hostStream, (f) => f.some((x) => x.id === 3));
		const mine = hostFrames.frames.find((f) => f.id === 3)!;
		expect((mine.data.event as { value?: unknown }).value).toBeDefined(); // the contributor sees their own
		expect(streamCount({ gameId: g.id })).toBe(2);
		first.reader.cancel();
		hostFrames.reader.cancel();
		void bs;
	});

	it('another session never receives events: audience check happens before the stream opens', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'closed', visibility: 'unlisted', spectatorsAllowed: false }));
		const outsider = await human('outsider');
		await expect(audienceFor(sql, outsider.session, g.id)).rejects.toMatchObject({ status: 403 });
		await expect(audienceFor(sql, null, g.id)).rejects.toMatchObject({ status: 401 });
		// a stream on game A gets nothing from game B
		const other = await createGame(sql, host.session, createGameSchema.parse({ name: 'other' }));
		const s = open(g.id, host.session, 0);
		const ready = await read(s, (f) => f.some((x) => x.event === 'ready'));
		await act(sql, host.session, other.id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat: 'seat-1', value: { amountMinor: 1, currency: 'USD' }, title: 'X', description: '' } });
		const race = await Promise.race([ready.reader.read().then(() => 'got'), new Promise((r) => setTimeout(() => r('silent'), 300))]);
		expect(race).toBe('silent');
		ready.reader.cancel();
	});

	it('leaving revokes the stream; expiring credentials close it on revalidation', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'revoke' }));
		const b = await human('b');
		await join(sql, b.session, g.id, { role: 'player' });
		const s = open(g.id, b.session, 0);
		const r = await read(s, (f) => f.some((x) => x.event === 'ready'));
		await leave(sql, b.session, g.id);
		const closed = await read(new ReadableStream({ start: async (c) => { for (;;) { const x = await r.reader.read(); if (x.done) return c.close(); c.enqueue(x.value); } } }), (f) => f.some((x) => x.event === 'closed'));
		expect(closed.frames.at(-1)).toMatchObject({ event: 'closed', data: { reason: 'revoked' } });
		expect(streamCount({ gameId: g.id, principalId: b.session.principal.id })).toBe(0);

		const c = await human('c');
		await join(sql, c.session, g.id, { role: 'player' });
		const s2 = open(g.id, c.session, 0, { revalidate: async () => !!(await resolveSession(sql, c.token)), revalidateMs: 50 });
		const r2 = await read(s2, (f) => f.some((x) => x.event === 'ready'));
		await revokeSession(sql, c.session.id);
		const closed2 = await read(new ReadableStream({ start: async (ctl) => { for (;;) { const x = await r2.reader.read(); if (x.done) return ctl.close(); ctl.enqueue(x.value); } } }), (f) => f.some((x) => x.event === 'closed'));
		expect(closed2.frames.at(-1)?.event).toBe('closed');
	});

	it('slow client: the buffer is bounded and the stream is dropped instead of growing', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'slow' }));
		const s = open(g.id, host.session, 0);
		// never read; publish more than the bound
		for (let i = 0; i < MAX_BUFFERED_EVENTS + 20; i++) {
			await act(sql, host.session, g.id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat: 'seat-1', value: { amountMinor: 1, currency: 'USD' }, title: `T${i}`, description: '' } });
		}
		await new Promise((r) => setTimeout(r, 50));
		expect(streamCount({ gameId: g.id })).toBe(0);
		const reader = s.getReader();
		let frames: Frame[] = [];
		const dec = new TextDecoder();
		for (;;) {
			const x = await reader.read();
			if (x.done) break;
			frames = frames.concat(parse([dec.decode(x.value)]));
		}
		expect(frames.at(-1)?.event).toBe('closed');
	});

	it('server restart: a reconnect with Last-Event-ID catches up from the durable log in order', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'restart' }));
		for (let i = 0; i < 5; i++) await act(sql, host.session, g.id, { idempotencyKey: key(), command: { type: 'SubmitGift', seat: 'seat-1', value: { amountMinor: 1, currency: 'USD' }, title: `T${i}`, description: '' } });
		const s = open(g.id, host.session, 3);
		const r = await read(s, (f) => f.some((x) => x.event === 'ready'));
		expect(r.frames.filter((f) => f.event === 'game').map((f) => f.id)).toEqual([4, 5, 6]);
		expect(r.frames.at(-1)).toMatchObject({ event: 'ready', data: { version: 6 } });
		r.reader.cancel();
		void start;
	});

	it('per-principal stream cap', async () => {
		const host = await human('host');
		const g = await createGame(sql, host.session, createGameSchema.parse({ name: 'cap' }));
		const streams = [1, 2, 3, 4].map(() => open(g.id, host.session, 0));
		await Promise.all(streams.map((s) => read(s, (f) => f.some((x) => x.event === 'ready'))));
		expect(() => open(g.id, host.session, 0)).toThrow(/too many/);
		revokeStreams(g.id, host.session.principal.id);
		expect(streamCount({ gameId: g.id })).toBe(0);
	});
});
