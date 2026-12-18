<script lang="ts">
	import type { PublicView, SeatView } from '#lib/engine/projection.js';
	import type { Names } from '#lib/client/narrate.js';
	import Countdown from './Countdown.svelte';

	type Cmd = Record<string, unknown> & { type: string };
	let {
		view,
		revealed,
		names,
		mySeat,
		busy = false,
		onAct
	}: { view: PublicView | SeatView; revealed: Record<string, { title: string }>; names: Names; mySeat: string | null; busy?: boolean; onAct?: (c: Cmd) => void } = $props();

	let me = $derived(mySeat && 'myOffers' in view ? (view as SeatView) : null);
	let myHolding = $derived(mySeat ? (view.seats.find((s) => s.id === mySeat)?.holding ?? null) : null);
	let myLocked = $derived(myHolding ? (view.gifts.find((g) => g.id === myHolding)?.locked ?? false) : false);
	let myOpenProposal = $derived(me ? me.myOffers.some((o) => o.proposer === mySeat && o.status === 'open') : false);
	let partners = $derived(
		view.seats
			.filter((s) => s.id !== mySeat && s.holding && !view.gifts.find((g) => g.id === s.holding)?.locked)
			.map((s) => ({ seat: s.id, name: names[s.id] ?? s.id, gift: s.holding!, title: revealed[s.holding!]?.title ?? 'a gift' }))
	);
	let partner = $state('');
	let counterOf = $state<string | null>(null);
	const who = (s: string) => (s === mySeat ? 'you' : (names[s] ?? s));
	const title = (g: string) => revealed[g]?.title ?? 'a gift';
	const newId = () => `${mySeat}-${view.version}-${Math.random().toString(36).slice(2, 6)}`;

	function propose() {
		if (!partner || !myHolding) return;
		const p = partners.find((x) => x.seat === partner)!;
		const terms = { [mySeat!]: p.gift, [p.seat]: myHolding };
		if (counterOf) onAct?.({ type: 'Counter', offer: counterOf, newOffer: newId(), terms });
		else onAct?.({ type: 'Propose', offer: newId(), terms });
		partner = '';
		counterOf = null;
	}
	let open = $derived(me ? me.myOffers.filter((o) => o.status === 'open') : []);
	let closed = $derived(me ? me.myOffers.filter((o) => o.status !== 'open').slice(-5) : []);
	let publicOpen = $derived(view.offers.filter((o) => o.status === 'open'));
</script>

<div class="nego">
	{#if me}
		<h3>Offers sent to you or by you</h3>
		{#if open.length === 0}<p class="hint">No open offers right now.</p>{/if}
		<ul class="offers" aria-label="Open offers">
			{#each open as o (o.id)}
				{@const waitingOnMe = o.proposer !== mySeat && !o.approvals.includes(mySeat!)}
				<li class="offer" class:attention={waitingOnMe}>
					<p class="terms">
						{#if o.proposer === mySeat}You proposed:{:else}{who(o.proposer)} proposes:{/if}
						{#each Object.entries(o.terms) as [seat, gift] (seat)}
							<span class="line">{who(seat)} {seat === mySeat ? 'get' : 'gets'} “{title(gift)}”</span>
						{/each}
					</p>
					<p class="hint">
						{o.approvals.length}/{o.parties.length} agreed · <Countdown deadline={o.expiresAt} label="to answer" />
						{#if o.approvals.includes(mySeat!)} · you agreed, waiting for the others{/if}
					</p>
					{#if waitingOnMe}
						<div class="actions">
							{#if !o.considering.includes(mySeat!)}
								<button class="quiet" disabled={busy} onclick={() => onAct?.({ type: 'Consider', offer: o.id })}>Look at it</button>
							{/if}
							<button disabled={busy} onclick={() => onAct?.({ type: 'Accept', offer: o.id })}>Accept</button>
							<button class="quiet" disabled={busy} onclick={() => onAct?.({ type: 'Reject', offer: o.id })}>Decline</button>
							{#if !myLocked && !myOpenProposal}
								<button class="quiet" disabled={busy} onclick={() => (counterOf = counterOf === o.id ? null : o.id)}>{counterOf === o.id ? 'Cancel counter' : 'Counter'}</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if closed.length}
			<details><summary>Earlier offers ({closed.length})</summary>
				<ul class="offers">{#each closed as o (o.id)}<li class="hint">{who(o.proposer)}: {o.status}</li>{/each}</ul>
			</details>
		{/if}

		<h3>{counterOf ? 'Counter with a different partner' : 'Propose a swap'}</h3>
		{#if myLocked}
			<p class="hint">Your gift has been stolen twice and is safe: it cannot be swapped.</p>
		{:else if myOpenProposal && !counterOf}
			<p class="hint">You already have an open proposal. Wait for an answer or for it to expire.</p>
		{:else if partners.length === 0}
			<p class="hint">Nobody holds a swappable gift right now.</p>
		{:else}
			<form class="propose" onsubmit={(e) => { e.preventDefault(); propose(); }}>
				<label>Swap “{title(myHolding ?? '')}” with
					<select bind:value={partner} required>
						<option value="" disabled>Choose a player</option>
						{#each partners as p (p.seat)}<option value={p.seat}>{p.name} · “{p.title}”</option>{/each}
					</select>
				</label>
				<button type="submit" disabled={busy || !partner}>{counterOf ? 'Send counteroffer' : 'Propose swap'}</button>
			</form>
		{/if}
	{:else}
		<h3>Swap talks</h3>
		{#if publicOpen.length === 0}<p class="hint">No open offers. Terms stay private to the people in them.</p>{/if}
		<ul class="offers">
			{#each publicOpen as o (o.id)}
				<li class="offer"><span>{o.parties.map(who).join(' ↔ ')}</span> <span class="hint">{o.approvedCount}/{o.parties.length} agreed · <Countdown deadline={o.expiresAt} /></span></li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	h3 { margin: 1rem 0 0.4rem; }
	.offers { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.5rem; }
	.offer { padding: 0.6rem; border-radius: 10px; background: #fff9; border: 1px solid #0001; }
	.offer.attention { border-color: var(--ember); border-width: 2px; }
	.terms { margin: 0; display: grid; gap: 0.15rem; }
	.line { padding-left: 0.75rem; }
	.hint { color: var(--muted); font-size: 0.9rem; margin: 0.25rem 0; }
	.actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.4rem; }
	.quiet { background: var(--pine); }
	.propose { display: grid; gap: 0.5rem; max-width: 28rem; }
	select { min-height: 44px; }
</style>
