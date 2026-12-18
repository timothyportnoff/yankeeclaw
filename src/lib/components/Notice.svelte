<script lang="ts">
	let { kind = 'info', children }: { kind?: 'info' | 'warn' | 'error'; children: import('svelte').Snippet } = $props();
</script>

<p class="notice {kind}" role={kind === 'error' ? 'alert' : 'status'}>{@render children()}</p>

<style>
	.notice {
		padding: 0.6rem 0.8rem;
		border-radius: 8px;
		border-left: 4px solid var(--pine);
		background: #fff8;
	}
	.warn {
		border-color: var(--wood);
	}
	.error {
		border-color: var(--ember);
	}
</style>
