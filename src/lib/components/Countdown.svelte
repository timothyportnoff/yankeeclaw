<script lang="ts">
	// Seconds left until a server deadline (epoch ms). Client clock is used as-is; small skew only shifts the label.
	let { deadline, label = 'left' }: { deadline: number | null; label?: string } = $props();
	let now = $state(Date.now());
	$effect(() => {
		if (deadline === null) return;
		const t = setInterval(() => (now = Date.now()), 500);
		return () => clearInterval(t);
	});
	let left = $derived(deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000)));
</script>

{#if left !== null}
	<span class="countdown" class:urgent={left <= 5} role="timer" aria-live={left <= 5 ? 'assertive' : 'off'}>{left > 0 ? `${left} s ${label}` : 'resolving…'}</span>
{/if}

<style>
	.countdown {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.urgent {
		color: var(--ember);
	}
</style>
