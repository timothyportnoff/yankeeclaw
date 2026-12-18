<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, describeError } from '#lib/client/api.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let name = $state('');
	let visibility = $state<'public' | 'unlisted'>('public');
	let spectators = $state(true);
	let mode = $state<'physical' | 'virtual'>('physical');
	let budget = $state(25);
	let error = $state('');
	let busy = $state(false);

	async function create(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			const r = await api<{ id: string }>('POST', '/games', {
				name,
				visibility,
				spectatorsAllowed: spectators,
				mode,
				limits: { budget: { amountMinor: Math.round(budget * 100), currency: 'USD' } }
			});
			await goto(`/games/${r.id}/onboarding`);
		} catch (err) {
			error = describeError(err);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Create a game · Secret Agent Santa</title></svelte:head>

<h1>Create a game</h1>
{#if !data.online}
	<Notice kind="warn">The game server has no database configured on this deployment.</Notice>
{:else if !data.principal}
	<NameGate reason="The host needs a name." />
{:else}
	<form onsubmit={create}>
		<label>Room name <input bind:value={name} maxlength="60" required /></label>
		<fieldset>
			<legend>Who can find it</legend>
			<label><input type="radio" bind:group={visibility} value="public" /> Public: listed in open rooms</label>
			<label><input type="radio" bind:group={visibility} value="unlisted" /> Unlisted: invitation links only</label>
		</fieldset>
		<fieldset>
			<legend>How gifts get delivered</legend>
			<label><input type="radio" bind:group={mode} value="physical" /> In person: everyone brings their own wrapped gift</label>
			<label><input type="radio" bind:group={mode} value="virtual" /> Remote: after the finale each player is assigned one gift to buy and ship (never their own)</label>
		</fieldset>
		<label><input type="checkbox" bind:checked={spectators} /> Allow spectators</label>
		<label>Gift budget (USD) <input type="number" bind:value={budget} min="1" max="10000" step="1" /></label>
		<p class="hint">4 to 64 seats. You take seat 1. Other defaults: 30-second turns, two steals lock a gift, two negotiation passes.</p>
		{#if error}<Notice kind="error">{error}</Notice>{/if}
		<button type="submit" disabled={busy || !name.trim()}>Create and continue</button>
	</form>
{/if}

<style>
	form {
		display: grid;
		gap: 1rem;
	}
	label {
		display: grid;
		gap: 0.25rem;
		font-weight: 600;
	}
	fieldset label,
	label:has(input[type='checkbox']) {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 400;
	}
	input:not([type='radio']):not([type='checkbox']) {
		font: inherit;
		padding: 0.6rem;
		min-height: 44px;
		border: 1px solid var(--muted);
		border-radius: 8px;
	}
	input[type='radio'],
	input[type='checkbox'] {
		width: 1.4rem;
		height: 1.4rem;
	}
	fieldset {
		border: 1px solid var(--wood);
		border-radius: 8px;
		display: grid;
		gap: 0.5rem;
	}
	.hint {
		color: var(--muted);
		margin: 0;
	}
</style>
