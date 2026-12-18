<script lang="ts">
	import { createGame, decide, legalMoves } from '#lib/engine/engine.js';
	import type { Command, GameState } from '#lib/engine/types.js';
	import Notice from '#lib/components/Notice.svelte';

	// A local, offline practice table: the real engine, three robot seats and you. Nothing is sent anywhere.
	const ME = 'you';
	const BOTS = ['Pip', 'Fenn', 'Bud'];
	const T0 = 1_000_000;
	let log = $state<string[]>([]);
	let s = $state.raw<GameState>(fresh());
	let now = T0;

	function fresh(): GameState {
		let g = createGame();
		const run = (c: Command) => {
			const d = decide(g, c, T0);
			if (d.ok) g = d.state;
		};
		for (const seat of [ME, ...BOTS]) {
			run({ type: 'AddSeat', seat });
			run({ type: 'SubmitGift', seat, gift: `${seat}'s gift`, value: { amountMinor: 2000, currency: 'USD' } });
			run({ type: 'Ready', seat, ready: true });
		}
		run({ type: 'Start', seed: Math.floor(Math.random() * 1e9) });
		return g;
	}

	let moves = $derived(s.phase === 'draft' && s.actor === ME ? legalMoves(s, ME) : []);
	let holder = $derived((gift: string) => Object.values(s.seats).find((x) => x.holding === gift)?.id ?? null);

	function play(c: Command, who: string) {
		const d = decide(s, c, now);
		if (!d.ok) {
			log = [`Rejected: ${d.rejection.reason}`, ...log];
			return;
		}
		s = d.state;
		now += 1000;
		for (const e of d.events) {
			if (e.type === 'GiftOpened') log = [`${who} opened ${e.gift}`, ...log];
			if (e.type === 'GiftStolen') log = [`${who} stole ${e.gift} from ${e.from}${e.steals >= s.limits.stealsPerGift ? ' (now locked)' : ''}`, ...log];
			if (e.type === 'DraftCompleted') log = ['Everyone holds a gift. In a real game, negotiation would start now.', ...log];
		}
		botTurns();
	}

	function botTurns() {
		let guard = 0;
		while (s.phase === 'draft' && s.actor !== ME && guard++ < 10) {
			const bot = s.actor!;
			const options = legalMoves(s, bot);
			const steal = options.filter((m) => m.type === 'steal');
			const pick = steal.length && Math.random() < 0.5 ? steal[Math.floor(Math.random() * steal.length)] : options.find((m) => m.type === 'open') ?? options[0];
			const d = decide(s, pick.type === 'open' ? { type: 'Open', seat: bot, gift: pick.gift } : { type: 'Steal', seat: bot, gift: pick.gift }, now);
			if (!d.ok) break;
			s = d.state;
			now += 1000;
			for (const e of d.events) {
				if (e.type === 'GiftOpened') log = [`${bot} opened ${e.gift}`, ...log];
				if (e.type === 'GiftStolen') log = [`${bot} stole ${e.gift} from ${e.from}${e.steals >= s.limits.stealsPerGift ? ' (now locked)' : ''}`, ...log];
				if (e.type === 'DraftCompleted') log = ['Everyone holds a gift. In a real game, negotiation would start now.', ...log];
			}
		}
	}

	function reset() {
		s = fresh();
		log = [];
		now = T0;
		botTurns();
	}
	botTurns();
</script>

<svelte:head><title>Practice turn · Secret Agent Santa</title></svelte:head>

<h1>Practice turn</h1>
<Notice>This table is a local simulation. Three robots play with you using the real rules. Nothing is saved or sent.</Notice>

<p class="status" aria-live="polite">
	{#if s.phase === 'draft'}
		{#if s.actor === ME}<strong>Your turn.</strong> Open a wrapped gift or steal one.{:else}Waiting for {s.actor}…{/if}
	{:else}
		The draft is over. <button class="quiet" onclick={reset}>Play again</button>
	{/if}
</p>

{#if moves.length}
	<div class="moves" role="group" aria-label="Your legal moves">
		{#each moves as m (m.type + m.gift)}
			{#if m.type === 'open'}
				<button onclick={() => play({ type: 'Open', seat: ME, gift: m.gift }, 'You')}>Open {m.gift}</button>
			{:else}
				<button class="quiet" onclick={() => play({ type: 'Steal', seat: ME, gift: m.gift }, 'You')}>Steal {m.gift} from {m.from}</button>
			{/if}
		{/each}
	</div>
	{#if s.seats[ME].deniedReclaim}
		<p class="hint">You cannot take back {s.seats[ME].deniedReclaim} right away: that is the no-immediate-reclaim rule.</p>
	{/if}
{/if}

<section aria-labelledby="table">
	<h2 id="table">Table</h2>
	<ul>
		{#each Object.values(s.seats) as seat (seat.id)}
			<li class:actor={s.actor === seat.id}>{seat.id === ME ? 'You' : seat.id}: {seat.holding ?? 'empty-handed'}</li>
		{/each}
	</ul>
	<h3>Gifts</h3>
	<ul>
		{#each Object.values(s.gifts) as g (g.id)}
			<li>{g.id}: {g.opened ? `held by ${holder(g.id)}, ${g.steals} steal(s)${g.locked ? ', locked' : ''}` : 'wrapped'}</li>
		{/each}
	</ul>
</section>

<section aria-labelledby="log">
	<h2 id="log">What happened</h2>
	<ol reversed>
		{#each log as line, i (i)}<li>{line}</li>{/each}
	</ol>
</section>

<style>
	.moves {
		display: grid;
		gap: 0.5rem;
	}
	.quiet {
		background: var(--pine);
	}
	.hint {
		color: var(--muted);
	}
	li.actor {
		font-weight: 700;
	}
	section {
		margin-top: 1.5rem;
	}
</style>
