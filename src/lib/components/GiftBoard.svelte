<script lang="ts">
	import type { PublicView, SeatView } from '#lib/engine/projection.js';
	import type { Names, Revealed } from '#lib/client/narrate.js';

	type Move = { type: 'Open'; gift: string } | { type: 'Steal'; gift: string };
	let {
		view,
		revealed,
		names,
		mySeat,
		busy = false,
		onMove
	}: { view: PublicView | SeatView; revealed: Revealed & Record<string, { title: string; description?: string }>; names: Names; mySeat: string | null; busy?: boolean; onMove?: (m: Move) => void } = $props();

	let myTurn = $derived(mySeat !== null && view.actor === mySeat && 'legalMoves' in view);
	let legal = $derived(myTurn ? (view as SeatView).legalMoves : []);
	let canOpen = $derived((id: string) => legal.some((m) => m.type === 'open' && m.gift === id));
	let canSteal = $derived((id: string) => legal.some((m) => m.type === 'steal' && m.gift === id));
	let denied = $derived('deniedReclaim' in view ? (view as SeatView).deniedReclaim : null);
	let mystery = $derived(view.gifts.filter((g) => !g.opened));
	let opened = $derived(view.gifts.filter((g) => g.opened));
	const who = (s: string | null) => (s ? (names[s] ?? s) : '');
	const money = (v: { amountMinor: number; currency: string } | null) => (v ? new Intl.NumberFormat(undefined, { style: 'currency', currency: v.currency }).format(v.amountMinor / 100) : '');
</script>

<div class="board">
	{#if opened.length}
		<h3>Revealed gifts <small>({opened.length})</small></h3>
		<ul class="cards" aria-label="Revealed gifts">
			{#each opened as g (g.id)}
				<li class="card" class:locked={g.locked} class:mine={g.holder === mySeat}>
					<strong class="title">{revealed[g.id]?.title ?? 'Gift'}</strong>
					<span class="value">{money(g.value)}</span>
					<span class="holder">held by {g.holder === mySeat ? 'you' : who(g.holder)}</span>
					<span class="state">{g.locked ? 'Safe (stolen twice)' : `${g.steals}/${view.limits.stealsPerGift} steals`}</span>
					{#if revealed[g.id]?.description}<span class="desc">{revealed[g.id].description}</span>{/if}
					{#if myTurn && canSteal(g.id)}
						<button disabled={busy} onclick={() => onMove?.({ type: 'Steal', gift: g.id })}>Steal from {who(g.holder)}</button>
					{:else if myTurn && denied === g.id}
						<span class="hint">Just taken from you: not this turn</span>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<h3>Mystery gifts <small>({mystery.length})</small></h3>
	{#if mystery.length}
		<ul class="cards mystery" aria-label="Unopened gifts">
			{#each mystery as g, i (g.id)}
				<li class="card box">
					<span class="title">Box {i + 1}</span>
					{#if myTurn && canOpen(g.id)}<button disabled={busy} onclick={() => onMove?.({ type: 'Open', gift: g.id })}>Open</button>{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="hint">Every gift has been opened.</p>
	{/if}
</div>

<style>
	h3 {
		margin: 1rem 0 0.4rem;
	}
	.cards {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 0.6rem;
	}
	.card {
		display: grid;
		gap: 0.25rem;
		padding: 0.6rem;
		border-radius: 10px;
		background: #fff9;
		border: 1px solid #0001;
	}
	.card.mine {
		border-color: var(--pine);
		border-width: 2px;
	}
	.card.locked {
		opacity: 0.8;
	}
	.box {
		background: var(--wood);
		color: var(--cream);
		min-height: 5rem;
		align-content: space-between;
	}
	.value {
		font-weight: 600;
	}
	.holder,
	.state,
	.hint,
	.desc {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.box .title {
		font-weight: 600;
	}
	.card button {
		margin-top: 0.25rem;
	}
</style>
