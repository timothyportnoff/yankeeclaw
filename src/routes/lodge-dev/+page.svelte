<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import Notice from '#lib/components/Notice.svelte';
	import { prefersReducedMotion, webglAvailable } from '#lib/lodge/probe.js';
	import type { LodgeGift, LodgeMetrics, LodgeMode, LodgeSeat } from '#lib/lodge/types.js';

	// Isolated rendering proof. SYNTHETIC FIXTURES: no robot GLB exists on disk yet.
	const NAMES = ['Pip', 'Fenn', 'Bud', 'Echo', 'Rivet', 'Frost', 'Mochi', 'Dash', 'Maple'];
	let count = $state(Number(page.url.searchParams.get('seats') ?? 8));
	let mode = $state<LodgeMode>((page.url.searchParams.get('mode') as LodgeMode) ?? 'mixed');
	let mounted = $state(true);
	let mounts = $state(1);
	let selected = $state<string | null>(null);
	let acting = $state(0);
	let metrics = $state<LodgeMetrics | null>(null);
	let history = $state<{ label: string; m: LodgeMetrics }[]>([]);
	let webgl = $state<boolean | null>(null);
	let reduced = $state(false);
	let Lodge = $state<typeof import('#lib/lodge/Lodge.svelte').default | null>(null);

	onMount(async () => {
		webgl = webglAvailable();
		reduced = prefersReducedMotion();
		if (webgl) Lodge = (await import('#lib/lodge/Lodge.svelte')).default;
	});

	let seats = $derived<LodgeSeat[]>(
		Array.from({ length: count }, (_, i) => ({ id: `seat-${i + 1}`, name: `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) || ''}`.trim(), holding: i % 3 === 0 ? `g${i}` : null, acting: i === acting, mine: i === 0, agent: i % 4 === 1, connected: i % 11 !== 10 }))
	);
	let gifts = $derived<LodgeGift[]>(Array.from({ length: count }, (_, i) => ({ id: `g${i}`, opened: i % 3 === 0, locked: i % 9 === 0 && i > 0, holder: i % 3 === 0 ? `seat-${i + 1}` : null, title: null })));

	function record() {
		if (metrics) history = [...history, { label: `${count} seats · ${mode}`, m: metrics }];
	}
	$effect(() => {
		const t = setInterval(() => (acting = (acting + 1) % count), 2500);
		return () => clearInterval(t);
	});
</script>

<svelte:head><title>Lodge rendering proof · Secret Agent Santa</title></svelte:head>

<h1>Lodge rendering proof</h1>
<Notice kind="warn">Development scene with <strong>synthetic fixtures</strong>: no robot models are on disk, so robots are capsules and boxes sharing one geometry each. Numbers below are from this browser; when run under Playwright they come from emulated Chromium without a GPU.</Notice>

<div class="controls">
	<label>Seats <select bind:value={count}>{#each [4, 8, 16, 32, 64] as n (n)}<option value={n}>{n}</option>{/each}</select></label>
	<label>Mode <select bind:value={mode}><option value="active">active (every robot animated)</option><option value="crowd">crowd (instanced bodies, only key seats animated)</option><option value="mixed">mixed (nearest 6 + key seats animated)</option></select></label>
	<button class="quiet" onclick={() => { mounted = !mounted; if (mounted) mounts++; }}>{mounted ? 'Unmount' : 'Mount'} scene</button>
	<button class="quiet" onclick={record} disabled={!metrics}>Record row</button>
	<span class="hint">mounts: {mounts} · selected: {selected ?? 'none'}</span>
</div>

{#if webgl === false}
	<Notice kind="warn">WebGL is not available here. The game is fully playable without it; this page only measures rendering.</Notice>
{:else if mounted && Lodge}
	<Lodge {seats} {gifts} {mode} {selected} reducedMotion={reduced} onSelect={(id) => (selected = id)} onMetrics={(m) => (metrics = m)} />
{:else if mounted}
	<p class="hint">Loading the renderer…</p>
{/if}

{#if metrics}
	<h2>Live metrics</h2>
	<pre data-metrics>{JSON.stringify(metrics)}</pre>
	<p class="hint">Target: median ≤ 33 ms (30 FPS) on a representative phone at 64 seats. Bottleneck when missed: draw calls in active mode (one per body part per seat).</p>
{/if}
{#if history.length}
	<h2>Recorded</h2>
	<table>
		<thead><tr><th>case</th><th>draw calls</th><th>triangles</th><th>median ms</th><th>p95 ms</th><th>startup ms</th><th>geometries</th><th>programs</th><th>viewport@dpr</th></tr></thead>
		<tbody>{#each history as h, i (i)}<tr><td>{h.label}</td><td>{h.m.drawCalls}</td><td>{h.m.triangles}</td><td>{h.m.medianMs}</td><td>{h.m.p95Ms}</td><td>{h.m.startupMs}</td><td>{h.m.geometries}</td><td>{h.m.programs}</td><td>{h.m.viewport}@{h.m.dpr}</td></tr>{/each}</tbody>
	</table>
{/if}

<style>
	.controls { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; margin: 0.75rem 0; }
	.hint { color: var(--muted); }
	pre { white-space: pre-wrap; word-break: break-all; font-size: 0.8rem; background: #fff8; padding: 0.5rem; border-radius: 8px; }
	table { border-collapse: collapse; width: 100%; font-size: 0.85rem; }
	th, td { text-align: left; padding: 0.3rem; border-bottom: 1px solid #0002; }
	.quiet { background: var(--pine); }
</style>
