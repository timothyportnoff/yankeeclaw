<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, describeError, refresh } from '#lib/client/api.js';
	import { subscribe } from '#lib/client/live.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import Roster from '#lib/components/Roster.svelte';
	import DelegationPanel from '#lib/components/DelegationPanel.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let game = $derived(data.game);
	let error = $state('');
	let busy = $state(false);
	let inviteUrl = $state('');
	let copied = $state(false);

	let liveState = $state<'live' | 'reconnecting' | 'closed'>('reconnecting');
	// Live updates: any committed event refreshes this page's data; gaps resync through the same reload.
	$effect(() => {
		const id = game?.id;
		if (!id) return;
		const sub = subscribe(id, game!.view.version, {
			onEvent: () => {
				liveState = 'live';
				void refresh();
			},
			onResync: async () => {
				liveState = 'live';
				await refresh();
				return game?.view.version ?? 0;
			},
			onClosed: () => (liveState = 'closed')
		});
		return () => sub.stop();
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
	</p>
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
	{:else}
		<Notice kind="warn">The live play screen is not built yet. The server is running this game; results will appear here when it is.</Notice>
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
