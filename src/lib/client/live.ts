/**
 * Browser side of live updates. Pure `track()` handles ordering; `subscribe()` wires EventSource.
 * Gap → resync (full snapshot); duplicate or older → ignored; `closed` → stop (membership revoked).
 */
export type Tracked = { version: number };
export type Outcome = 'applied' | 'duplicate' | 'gap';

export function track(t: Tracked, version: number): Outcome {
	if (version <= t.version) return 'duplicate';
	if (version !== t.version + 1) return 'gap';
	t.version = version;
	return 'applied';
}

export type LiveHandlers = {
	onEvent: (version: number, event: unknown) => void;
	/** Called on a gap or after a reconnect; the caller reloads a snapshot and returns its version. */
	onResync: () => Promise<number>;
	onClosed?: () => void;
};

export function subscribe(gameId: string, startVersion: number, h: LiveHandlers) {
	const t: Tracked = { version: startVersion };
	let es: EventSource | null = null;
	let stopped = false;
	let resyncing: Promise<void> | null = null;

	const resync = () =>
		(resyncing ??= h
			.onResync()
			.then((v) => {
				t.version = Math.max(t.version, v);
			})
			.finally(() => (resyncing = null)));

	const open = () => {
		if (stopped) return;
		es = new EventSource(`/api/v1/games/${gameId}/stream?after=${t.version}`);
		es.addEventListener('game', (m) => {
			const { version, event } = JSON.parse((m as MessageEvent).data) as { version: number; event: unknown };
			const r = track(t, version);
			if (r === 'applied') h.onEvent(version, event);
			else if (r === 'gap') void resync();
		});
		es.addEventListener('ready', () => void resync()); // a (re)connect may have missed events
		es.addEventListener('closed', () => {
			stop();
			h.onClosed?.();
		});
		// EventSource reconnects by itself with Last-Event-ID; a gap after reconnect is handled above.
	};
	const stop = () => {
		stopped = true;
		es?.close();
		es = null;
	};
	open();
	return { stop, get version() { return t.version; } };
}
