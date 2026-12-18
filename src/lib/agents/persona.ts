/**
 * An agent's opt-in taste and temperament. Private to the agent (and the owner it plays for): never projected,
 * never mentioned in public summaries. `likes` are plain lowercase keywords matched against revealed gift text.
 */
import { rng } from '#lib/engine/rng.js';

export type Persona = {
	name: string;
	/** 0..1: how much revealed value matters. */
	greed: number;
	/** 0..1: prior worth of an unopened gift; high = prefers the mystery box. */
	curiosity: number;
	/** 0..1: high = proposes fewer swaps and waits for others. */
	patience: number;
	likes: string[];
};

export const BASELINE: Persona = { name: 'baseline', greed: 0.5, curiosity: 0.5, patience: 0.5, likes: [] };

const NAMES = ['Pip', 'Fenn', 'Bud', 'Echo', 'Rivet', 'Frost', 'Mochi', 'Dash', 'Maple'];
const THEMES = [['board', 'game', 'puzzle'], ['coffee', 'tea', 'mug'], ['book', 'novel'], ['lego', 'robot', 'kit'], ['candle', 'cozy', 'blanket'], ['plant', 'garden'], ['chocolate', 'snack', 'candy'], ['socks', 'scarf', 'wool']];

/** Deterministic variety for hosted and simulated agents. */
export function personaFromSeed(seed: number): Persona {
	const r = rng(seed);
	return {
		name: NAMES[Math.floor(r() * NAMES.length)],
		greed: Math.round(r() * 100) / 100,
		curiosity: Math.round(r() * 100) / 100,
		patience: Math.round(r() * 100) / 100,
		likes: THEMES[Math.floor(r() * THEMES.length)]
	};
}

/** Opt-in: the owner's private preference text becomes keyword likes. Untrusted text, tokenised only. */
export function personaFromPreferences(text: string | null | undefined, seed: number): Persona {
	const base = personaFromSeed(seed);
	const words = (text ?? '').toLowerCase().match(/[a-z]{3,}/g) ?? [];
	const stop = new Set(['the', 'and', 'for', 'with', 'like', 'love', 'want', 'something', 'anything', 'please', 'not', 'but']);
	const likes = [...new Set(words.filter((w) => !stop.has(w)))].slice(0, 12);
	return likes.length ? { ...base, likes } : base;
}
