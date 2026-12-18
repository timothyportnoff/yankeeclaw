/** Pure frame-time statistics: ring buffer of the last N frame durations. */
export function createFrameStats(size = 240) {
	const buf = new Float64Array(size);
	let n = 0;
	let i = 0;
	return {
		push(ms: number) {
			buf[i] = ms;
			i = (i + 1) % size;
			if (n < size) n++;
		},
		get count() {
			return n;
		},
		quantiles() {
			if (!n) return { median: 0, p95: 0 };
			const s = Array.from(buf.subarray(0, n)).sort((a, b) => a - b);
			return { median: s[Math.floor((n - 1) / 2)], p95: s[Math.min(n - 1, Math.ceil(0.95 * (n - 1)))] };
		},
		reset() {
			n = 0;
			i = 0;
		}
	};
}

/** Seats around a rounded table: angle per seat; near seats face the camera. */
export function seatLayout(count: number, radius = Math.max(3, count * 0.18)) {
	return Array.from({ length: count }, (_, k) => {
		const a = (k / count) * Math.PI * 2 + Math.PI / 2;
		return { x: Math.cos(a) * radius, z: Math.sin(a) * radius, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) };
	});
}

/** Which seats are "active" (individually animated) in a mode: mine, acting, selected, plus the nearest few. */
export function activeSet(mode: 'active' | 'crowd' | 'mixed', seats: { id: string; acting: boolean; mine: boolean }[], selected: string | null, nearest: string[]) {
	if (mode === 'active') return new Set(seats.map((s) => s.id));
	const set = new Set<string>();
	for (const s of seats) if (s.acting || s.mine || s.id === selected) set.add(s.id);
	if (mode === 'mixed') for (const id of nearest) set.add(id);
	return set;
}
