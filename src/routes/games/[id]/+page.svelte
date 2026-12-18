<script lang="ts">
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import { api, describeError, idem, refresh } from '#lib/client/api.js';
	import { subscribe } from '#lib/client/live.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import Roster from '#lib/components/Roster.svelte';
	import DelegationPanel from '#lib/components/DelegationPanel.svelte';
	import GiftBoard from '#lib/components/GiftBoard.svelte';
	import Negotiation from '#lib/components/Negotiation.svelte';
	import Finale from '#lib/components/Finale.svelte';
	import Countdown from '#lib/components/Countdown.svelte';
	import { narrate, nextChoice } from '#lib/client/narrate.js';
	import { onMount } from 'svelte';
	import { prefersReducedMotion, webglAvailable } from '#lib/lodge/probe.js';
	import type { LodgeGift, LodgeSeat } from '#lib/lodge/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let game = $derived(data.game);
	let error = $state('');
	let busy = $state(false);
	let inviteUrl = $state('');
	let copied = $state(false);

	let liveState = $state<'live' | 'reconnecting' | 'closed'>('reconnecting');
	// Public event log for the feed. Loaded once, then appended from the live stream; a resync reloads it.
	let feed = $state<{ version: number; event: Record<string, unknown> }[]>([]);
	async function loadFeed(id: string) {
		const r = await api<{ events: { version: number; event: Record<string, unknown> }[] }>('GET', `/games/${id}/events?after=0`);
		feed = r.events;
	}
	// Live updates: any committed event refreshes this page's data; gaps resync through the same reload.
	$effect(() => {
		const id = game?.id;
		if (!id) return;
		void loadFeed(id);
		// untrack: the subscription must not restart on every version bump; catch-up handles ordering.
		const sub = subscribe(id, untrack(() => game!.view.version), {
			onEvent: (version, event) => {
				liveState = 'live';
				if (!feed.some((f) => f.version === version)) feed = [...feed, { version, event: event as Record<string, unknown> }].slice(-300);
				void refresh();
			},
			onResync: async () => {
				liveState = 'live';
				await Promise.all([refresh(), loadFeed(id)]);
				return game?.view.version ?? 0;
			},
			onClosed: () => (liveState = 'closed')
		});
		return () => sub.stop();
	});
	let names = $derived(Object.fromEntries((game?.roster ?? []).map((r) => [r.seat, r.name])));
	let mySeat = $derived(game && game.mySeats.length === 1 ? game.mySeats[0] : null);
	let lines = $derived(
		feed
			.map((f) => ({ version: f.version, text: game ? narrate(f.event, names, game.revealed, game.view.limits.negotiationPasses) : null }))
			.filter((l): l is { version: number; text: string } => l.text !== null)
			.reverse()
	);
	let cancelArmed = $state(false);
	// Optional 3D lodge: decorative, client-only, loaded on request. Every action stays on the 2D board.
	let webgl = $state(false);
	let showLodge = $state(false);
	let Lodge = $state<typeof import('#lib/lodge/Lodge.svelte').default | null>(null);
	let selectedSeat = $state<string | null>(null);
	onMount(() => (webgl = webglAvailable()));
	async function toggleLodge() {
		showLodge = !showLodge;
		if (showLodge && !Lodge) Lodge = (await import('#lib/lodge/Lodge.svelte')).default;
	}
	let lodgeSeats = $derived<LodgeSeat[]>(
		(game?.view.seats ?? []).map((s) => ({ id: s.id, name: names[s.id] ?? s.id, holding: s.holding, acting: game?.view.actor === s.id, mine: s.id === mySeat, agent: !!game?.roster.find((r) => r.seat === s.id)?.delegated, connected: s.connected }))
	);
	let lodgeGifts = $derived<LodgeGift[]>((game?.view.gifts ?? []).map((g) => ({ id: g.id, opened: g.opened, locked: g.locked, holder: g.holder, title: game?.revealed[g.id]?.title ?? null })));
	let selectedInfo = $derived.by(() => {
		if (!game || !selectedSeat) return null;
		const s = game.view.seats.find((x) => x.id === selectedSeat);
		return s ? `${names[s.id] ?? s.id}: ${s.holding ? (game.revealed[s.holding]?.title ? `holds “${game.revealed[s.holding].title}”` : 'holds a gift') : 'holds nothing yet'}${game.view.actor === s.id ? ' · acting now' : ''}` : null;
	});

	let readyMap = $derived.by(() => {
		const m: Record<string, boolean> = {};
		if (game) for (const s of game.view.seats) m[s.id] = s.ready;
		return m;
	});
	let readyCount = $derived(Object.values(readyMap).filter(Boolean).length);
	let canStart = $derived(!!game && game.isHost && game.view.phase === 'lobby' && game.view.seats.length >= 4 && readyCount === game.view.seats.length);
	let myReady = $derived(!!game && game.mySeats.length === 1 && readyMap[game.mySeats[0]]);

	async function run(fn: () => Promise<unknown>) {
		busy = true;
		error = '';
		try {
			await fn();
			await refresh();
		} catch (e) {
			error = describeError(e);
		} finally {
			busy = false;
		}
	}
	const start = () => run(() => api('POST', `/games/${game!.id}/start`));
	// Every move goes through the same action endpoint an agent uses. Server validates; UI only offers legal buttons.
	const act = (command: Record<string, unknown>) =>
		run(() => api('POST', `/games/${game!.id}/actions`, { idempotencyKey: idem(), expectedVersion: game!.view.version, command: { ...command, seat: mySeat } }));
	const cancel = () => run(() => api('POST', `/games/${game!.id}/actions`, { idempotencyKey: idem(), command: { type: 'Cancel', reason: 'cancelled by host' } }));
	const confirmPurchase = (gift: string) => run(() => api('POST', `/games/${game!.id}/fulfillment`, { gift, confirm: true }));
	const leave = () => run(async () => {
		await api('POST', `/games/${game!.id}/leave`);
		await goto('/games');
	});
	const invite = (role: 'player' | 'spectator') =>
		run(async () => {
			const r = await api<{ token: string }>('POST', `/games/${game!.id}/invites`, { role });
			inviteUrl = `${location.origin}/invite#${r.token}`;
			copied = false;
		});
	async function copy() {
		await navigator.clipboard.writeText(inviteUrl);
		copied = true;
	}
	const joinAs = (role: 'player' | 'spectator') =>
		run(async () => {
			await api('POST', `/games/${game!.id}/join`, { role });
			if (role === 'player') await goto(`/games/${game!.id}/onboarding`);
		});
</script>

<svelte:head><title>{game?.name ?? 'Room'} · Secret Agent Santa</title></svelte:head>

{#if !game}
	<h1>Room</h1>
	{#if !data.principal}
		<NameGate reason="This room needs to know who is watching." />
	{:else}
		<Notice kind="warn">You cannot view this room: {data.denied}. Ask the host for an invitation link.</Notice>
	{/if}
{:else}
	<h1>{game.name}</h1>
	<p class="meta">
		<span class="live {liveState}" aria-live="polite">{liveState === 'live' ? 'Live' : liveState === 'closed' ? 'Disconnected' : 'Connecting'}</span> ·
		{game.view.seats.length} of 64 seats · {readyCount} ready · {game.spectators} watching ·
		{#if game.view.phase === 'lobby'}waiting in the lobby{:else}phase: {game.view.phase}{/if}
		{#if game.view.phase === 'draft'} · turn {game.view.turn} · <Countdown deadline={game.view.deadline} />{/if}
		{#if game.view.phase === 'negotiation'} · <Countdown deadline={game.view.deadline} label="in this round" />{/if}
	</p>
	{#if game.view.phase !== 'lobby'}
		<Notice kind={game.view.phase === 'draft' && game.view.actor === mySeat ? 'warn' : 'info'}>{nextChoice(game.view, names, mySeat)}</Notice>
		{#if game.role === 'spectator'}<p class="hint">You are watching. Spectators see revealed gifts and public moves, never offer terms or preferences.</p>{/if}
		{#if mySeat && game.roster.find((r) => r.seat === mySeat)?.delegated}<p class="hint">An agent is playing your seat. Take it back below to act yourself.</p>{/if}
	{/if}
	{#if error}<Notice kind="error">{error}</Notice>{/if}

	{#if game.role === 'visitor'}
		<div class="actions">
			{#if game.view.phase === 'lobby'}<button disabled={busy} onclick={() => joinAs('player')}>Take a seat</button>{/if}
			{#if game.spectatorsAllowed}<button class="quiet" disabled={busy} onclick={() => joinAs('spectator')}>Watch</button>{/if}
		</div>
	{/if}

	{#if game.view.phase === 'lobby'}
		{#if game.mySeats.length === 1}
			<section aria-labelledby="you">
				<h2 id="you">Your seat</h2>
				{#if myReady}
					<Notice>You are ready. The host starts the draft when every seat is ready.</Notice>
					<a href="/games/{game.id}/onboarding?step=6">Change your gift or readiness</a>
				{:else}
					<Notice kind="warn">You are not ready yet. Finish onboarding to lock in your gift.</Notice>
					<a class="button" href="/games/{game.id}/onboarding">Continue onboarding</a>
				{/if}
			</section>
		{/if}
		{#if game.isHost}
			<section aria-labelledby="host">
				<h2 id="host">Host controls</h2>
				<div class="actions">
					<button disabled={!canStart || busy} onclick={start} aria-describedby="start-why">Start the draft</button>
					<button class="quiet" disabled={busy} onclick={() => invite('player')}>Invite a player</button>
					{#if game.spectatorsAllowed}<button class="quiet" disabled={busy} onclick={() => invite('spectator')}>Invite a spectator</button>{/if}
				</div>
				<p id="start-why" class="hint">
					{#if game.view.seats.length < 4}Needs at least 4 seats ({game.view.seats.length} now).
					{:else if readyCount < game.view.seats.length}Waiting for {game.view.seats.length - readyCount} seat(s) to be ready.
					{:else}Everyone is ready.{/if}
				</p>
				{#if inviteUrl}
					<div class="invite">
						<label>Single-use invitation link (expires in 48 h) <input readonly value={inviteUrl} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} /></label>
						<button class="quiet" onclick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
					</div>
				{/if}
			</section>
		{/if}
	{:else if game.view.phase === 'cancelled'}
		<Notice kind="warn">This game was cancelled: {game.view.cancelReason ?? 'by the host'}.</Notice>
	{:else}
		{#if game.view.phase === 'finale'}
			<section aria-labelledby="results">
				<h2 id="results">Results</h2>
				<Finale view={game.view} revealed={game.revealed} names={names} mySeat={mySeat} mode={game.mode} fulfillment={game.fulfillment} {busy} onRate={(rating) => act({ type: 'Rate', rating })} onConfirm={confirmPurchase} />
			</section>
		{/if}
		{#if game.view.phase === 'negotiation'}
			<section aria-labelledby="swaps">
				<h2 id="swaps">Swap talks</h2>
				<Negotiation view={game.view} revealed={game.revealed} names={names} mySeat={mySeat} {busy} onAct={act} />
			</section>
		{/if}
		{#if webgl}
			<section aria-labelledby="lodge">
				<h2 id="lodge">Lodge</h2>
				<button class="quiet" onclick={toggleLodge} aria-expanded={showLodge}>{showLodge ? 'Hide the lodge' : 'Show the lodge (3D, optional)'}</button>
				{#if showLodge}
					{#if Lodge}
						<Lodge seats={lodgeSeats} gifts={lodgeGifts} mode="mixed" selected={selectedSeat} reducedMotion={prefersReducedMotion()} onSelect={(id) => (selectedSeat = id)} />
						<p class="hint">{selectedInfo ?? 'Tap a robot to see who it is. Robots are placeholder shapes until the models arrive.'}</p>
					{:else}
						<p class="hint">Loading the lodge…</p>
					{/if}
				{/if}
			</section>
		{/if}
		<section aria-labelledby="gifts">
			<h2 id="gifts">Gifts</h2>
			<GiftBoard view={game.view} revealed={game.revealed} names={names} mySeat={mySeat} {busy} onMove={act} />
		</section>
		{#if game.isHost && game.view.phase !== 'finale'}
			<section aria-labelledby="hostplay">
				<h2 id="hostplay">Host controls</h2>
				{#if cancelArmed}
					<Notice kind="warn">Cancel the game for everyone? Gifts stay unassigned and nothing can be undone.</Notice>
					<div class="actions"><button disabled={busy} onclick={cancel}>Yes, cancel the game</button><button class="quiet" onclick={() => (cancelArmed = false)}>Keep playing</button></div>
				{:else}
					<button class="quiet" disabled={busy} onclick={() => (cancelArmed = true)}>Cancel the game…</button>
				{/if}
			</section>
		{/if}
	{/if}

	{#if lines.length}
		<section aria-labelledby="feed">
			<h2 id="feed">What happened</h2>
			<p class="sr-only" aria-live="polite">{lines[0]?.text}</p>
			<ol class="feed" reversed aria-label="What happened">
				{#each lines.slice(0, 60) as l (l.version)}<li>{l.text}</li>{/each}
			</ol>
		</section>
	{/if}

	<section aria-labelledby="seats">
		<h2 id="seats">Seats</h2>
		<Roster roster={game.roster} ready={game.view.phase === 'lobby' ? readyMap : {}} actor={game.view.actor} mine={game.mySeats} />
	</section>

	{#if game.mySeats.length === 1 && game.view.phase !== 'finale' && game.view.phase !== 'cancelled'}
		<DelegationPanel gameId={game.id} seat={game.mySeats[0]} delegation={game.delegation} hosted={data.hosted} external={data.externalAgents} />
	{/if}

	{#if game.role !== 'visitor' && game.role !== 'anonymous'}
		<p><button class="quiet" disabled={busy} onclick={leave}>Leave this room</button></p>
	{/if}
{/if}

<style>
	.meta,
	.hint {
		color: var(--muted);
	}
	.feed {
		margin: 0;
		padding-left: 1.2rem;
		display: grid;
		gap: 0.3rem;
	}
	.feed li:first-child {
		font-weight: 600;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.quiet {
		background: var(--pine);
	}
	.invite {
		display: grid;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.invite label {
		display: grid;
		gap: 0.25rem;
	}
	.invite input {
		font: inherit;
		padding: 0.5rem;
		min-height: 44px;
		border: 1px solid var(--muted);
		border-radius: 8px;
	}
	section {
		margin-top: 1.5rem;
	}
	.live {
		font-weight: 700;
	}
	.live.live::before {
		content: '● ';
		color: var(--pine);
	}
	.live.closed::before {
		content: '○ ';
		color: var(--ember);
	}
</style>
