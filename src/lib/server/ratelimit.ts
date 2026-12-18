/** In-memory token bucket per key. shortcut: single-process only, move to Postgres or Redis when running more than one node. */
const buckets = new Map<string, { tokens: number; at: number }>();

export function allow(key: string, perMinute: number, now = Date.now()): boolean {
	const b = buckets.get(key) ?? { tokens: perMinute, at: now };
	b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
	b.at = now;
	if (b.tokens < 1) {
		buckets.set(key, b);
		return false;
	}
	b.tokens -= 1;
	buckets.set(key, b);
	if (buckets.size > 50_000) buckets.clear(); // bound memory under abuse
	return true;
}
