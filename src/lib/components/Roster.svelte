<script lang="ts">
	type Entry = { seat: string; name: string; avatar: string | null; controllerKind: string; delegated: boolean };
	let {
		roster,
		ready = {},
		actor = null,
		mine = []
	}: { roster: Entry[]; ready?: Record<string, boolean>; actor?: string | null; mine?: string[] } = $props();
	let query = $state('');
	let shown = $derived(query.trim() ? roster.filter((r) => `${r.name} ${r.seat} ${r.avatar ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())) : roster);
</script>

<div class="roster">
	{#if roster.length > 8}
		<label>Find a seat <input type="search" bind:value={query} placeholder="name or seat" /></label>
	{/if}
	<ol aria-label="Seats">
		{#each shown as r (r.seat)}
			<li class:me={mine.includes(r.seat)} class:actor={actor === r.seat}>
				<span class="avatar" aria-hidden="true">{(r.avatar ?? '?').slice(0, 1).toUpperCase()}</span>
				<span class="name">{r.name}{#if mine.includes(r.seat)} <small>(you)</small>{/if}</span>
				<span class="seat">{r.seat.replace('seat-', '#')}</span>
				{#if r.seat in ready}<span class="state">{ready[r.seat] ? 'Ready' : 'Not ready'}</span>{/if}
				{#if actor === r.seat}<span class="state turn">Acting</span>{/if}
				{#if r.delegated}<span class="state">Agent</span>{/if}
			</li>
		{/each}
	</ol>
	{#if shown.length === 0}<p>No seat matches.</p>{/if}
</div>

<style>
	ol {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.4rem;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.6rem;
		border-radius: 8px;
		background: #fff8;
		border: 1px solid transparent;
	}
	li.me {
		border-color: var(--pine);
	}
	li.actor {
		border-color: var(--ember);
		border-width: 2px;
	}
	.avatar {
		width: 2rem;
		height: 2rem;
		border-radius: 50%;
		background: var(--pine);
		color: var(--cream);
		display: grid;
		place-items: center;
		font-weight: 700;
	}
	.name {
		flex: 1;
	}
	.seat,
	.state {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.turn {
		color: var(--ember);
		font-weight: 700;
	}
	label {
		display: grid;
		gap: 0.25rem;
		margin-bottom: 0.5rem;
	}
	input {
		font: inherit;
		padding: 0.5rem;
		min-height: 44px;
		border: 1px solid var(--muted);
		border-radius: 8px;
	}
</style>
