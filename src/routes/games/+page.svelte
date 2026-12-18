<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, describeError } from '#lib/client/api.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let error = $state('');
	let busy = $state('');

	async function join(id: string, role: 'player' | 'spectator') {
		busy = id + role;
		error = '';
		try {
			await api('POST', `/games/${id}/join`, { role });
			await goto(`/games/${id}${role === 'player' ? '/onboarding' : ''}`);
		} catch (e) {
			error = describeError(e);
		} finally {
			busy = '';
		}
	}
</script>

<svelte:head><title>Open rooms · Secret Agent Santa</title></svelte:head>

<h1>Open rooms</h1>
{#if data.error === 'offline'}
	<Notice kind="warn">The game server has no database configured. Rooms cannot be listed.</Notice>
{:else if data.error === 'unavailable'}
	<Notice kind="error">The game server is not reachable right now. Try again shortly.</Notice>
{:else if data.games.length === 0}
	<p>No public rooms are waiting. <a href="/games/new">Host one</a>, or <a href="/invite">use an invitation</a>.</p>
{/if}

{#if !data.principal}
	<NameGate reason="You need a name before joining a room." />
{/if}

{#if error}<Notice kind="error">{error}</Notice>{/if}

<ul class="rooms">
	{#each data.games as g (g.id)}
		<li>
			<div>
				<strong>{g.name}</strong>
				<span class="meta">{g.seats} of {g.maxSeats} seats · waiting in lobby</span>
			</div>
			<div class="actions">
				<button disabled={!data.principal || g.seats >= g.maxSeats || !!busy} onclick={() => join(g.id, 'player')}>
					{g.seats >= g.maxSeats ? 'Full' : 'Join'}
				</button>
				{#if g.spectatorsAllowed}
					<button class="quiet" disabled={!data.principal || !!busy} onclick={() => join(g.id, 'spectator')}>Watch</button>
				{/if}
			</div>
		</li>
	{/each}
</ul>
{#if data.nextCursor}
	<a class="button" href="/games?cursor={encodeURIComponent(data.nextCursor)}">Older rooms</a>
{/if}

<style>
	.rooms {
		list-style: none;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.75rem;
		border: 1px solid var(--wood);
		border-radius: 12px;
		background: #fff8;
	}
	.meta {
		display: block;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
	}
	.quiet {
		background: var(--pine);
	}
</style>
