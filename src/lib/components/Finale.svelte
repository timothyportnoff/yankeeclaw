<script lang="ts">
	import type { PublicView, SeatView } from '#lib/engine/projection.js';
	import type { Names } from '#lib/client/narrate.js';
	import Notice from './Notice.svelte';

	type ToBuy = { gift: string; recipient: string | null; title: string; description: string; sourceUrl: string | null; confirmed: boolean };
	type Fulfillment = { toBuy: ToBuy[]; overview: { gift: string; recipient: string | null; buyer: string | null; confirmed: boolean }[] | null } | null;
	let {
		view,
		revealed,
		names,
		mySeat,
		mode,
		fulfillment,
		busy = false,
		onRate,
		onConfirm
	}: { view: PublicView | SeatView; revealed: Record<string, { title: string }>; names: Names; mySeat: string | null; mode: 'physical' | 'virtual'; fulfillment: Fulfillment; busy?: boolean; onRate?: (r: number) => void; onConfirm?: (gift: string) => void } = $props();
	const who = (s: string | null) => (s ? (s === mySeat ? 'you' : (names[s] ?? s)) : '—');
	let myRating = $derived('rating' in view ? (view as SeatView).rating : null);
	let valueOf = $derived((g: string) => view.gifts.find((x) => x.id === g)?.value ?? null);
	const money = (v: { amountMinor: number; currency: string } | null) => (v ? new Intl.NumberFormat(undefined, { style: 'currency', currency: v.currency }).format(v.amountMinor / 100) : '');
	let confirming = $state<string | null>(null);
</script>

<div class="finale">
	<table>
		<caption>Final holdings</caption>
		<thead><tr><th scope="col">Player</th><th scope="col">Keeps</th><th scope="col">Value</th><th scope="col">From</th><th scope="col">Rating</th></tr></thead>
		<tbody>
			{#each view.results ?? [] as r (r.seat)}
				<tr class:me={r.seat === mySeat}>
					<th scope="row">{who(r.seat)}</th>
					<td>{revealed[r.gift]?.title ?? r.gift}{#if r.steals} <small>(stolen {r.steals}×)</small>{/if}</td>
					<td>{money(valueOf(r.gift))}</td>
					<td>{r.contributor ? who(r.contributor) : 'hidden'}</td>
					<td>{r.rating ? `${r.rating}/5` : ''}</td>
				</tr>
			{/each}
		</tbody>
	</table>

	{#if mySeat && myRating === null}
		<fieldset class="rate">
			<legend>How was the exchange? (optional)</legend>
			<div class="actions">
				{#each [1, 2, 3, 4, 5] as n (n)}<button class="quiet" disabled={busy} onclick={() => onRate?.(n)} aria-label="Rate {n} out of 5">{n}</button>{/each}
			</div>
		</fieldset>
	{/if}

	{#if mode === 'virtual' && fulfillment}
		<section aria-labelledby="buy">
			<h3 id="buy">Your purchase{fulfillment.toBuy.length === 1 ? '' : 's'}</h3>
			<Notice>In a virtual room each player buys one gift for another player, by hand. Nothing here is purchased automatically.</Notice>
			{#if fulfillment.toBuy.length === 0}<p class="hint">Nothing for you to buy.</p>{/if}
			<ul class="buy">
				{#each fulfillment.toBuy as b (b.gift)}
					<li>
						<strong>“{b.title}”</strong> for {who(b.recipient)}
						{#if b.sourceUrl}· <a href={b.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">where to find it</a>{/if}
						{#if b.confirmed}
							<span class="done">Purchased ✓</span>
						{:else if confirming === b.gift}
							<span class="actions"><button disabled={busy} onclick={() => { onConfirm?.(b.gift); confirming = null; }}>Yes, I bought it</button><button class="quiet" onclick={() => (confirming = null)}>Not yet</button></span>
						{:else}
							<button class="quiet" disabled={busy} onclick={() => (confirming = b.gift)}>I bought this</button>
						{/if}
					</li>
				{/each}
			</ul>
			{#if fulfillment.overview}
				<p class="hint">Host overview: {fulfillment.overview.filter((o) => o.confirmed).length} of {fulfillment.overview.length} purchases confirmed.</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; }
	caption { text-align: left; font-weight: 600; margin-bottom: 0.3rem; }
	th, td { text-align: left; padding: 0.4rem 0.3rem; border-bottom: 1px solid #0002; vertical-align: top; }
	tr.me th, tr.me td { background: #fff8; }
	.rate { border: 1px solid #0002; border-radius: 10px; margin-top: 1rem; }
	.actions { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; }
	.quiet { background: var(--pine); }
	.buy { list-style: none; padding: 0; display: grid; gap: 0.5rem; }
	.buy li { padding: 0.5rem; border-radius: 8px; background: #fff9; }
	.done { color: var(--pine); font-weight: 600; }
	.hint { color: var(--muted); }
</style>
