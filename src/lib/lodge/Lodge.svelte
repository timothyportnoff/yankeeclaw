<script lang="ts">
	/** Client-only wrapper: Threlte canvas + the scene. Import this component dynamically; never on the server. */
	import { Canvas } from '@threlte/core';
	import Scene from './Scene.svelte';
	import type { LodgeGift, LodgeMetrics, LodgeMode, LodgeSeat } from './types.js';

	let {
		seats,
		gifts,
		mode = 'mixed',
		selected = null,
		reducedMotion = false,
		dpr,
		onSelect,
		onMetrics
	}: { seats: LodgeSeat[]; gifts: LodgeGift[]; mode?: LodgeMode; selected?: string | null; reducedMotion?: boolean; dpr?: number; onSelect?: (id: string) => void; onMetrics?: (m: LodgeMetrics) => void } = $props();
</script>

<div class="lodge" role="img" aria-label="Lodge view: {seats.length} seats around a table (decorative; use the roster and board to act)">
	<Canvas renderMode="always" dpr={dpr ?? Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)}>
		<Scene {seats} {gifts} {mode} {selected} {reducedMotion} {onSelect} {onMetrics} />
	</Canvas>
</div>

<style>
	.lodge {
		width: 100%;
		aspect-ratio: 4 / 3;
		max-height: 60vh;
		border-radius: 12px;
		overflow: hidden;
		background: #142a1f;
		touch-action: manipulation;
	}
</style>
