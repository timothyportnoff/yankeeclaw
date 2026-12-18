<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, describeError } from '#lib/client/api.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	// The token lives in the URL fragment: browsers never send it to the server or into logs until we POST it.
	let token = $state('');
	let pasted = $state('');
	let error = $state('');
	let busy = $state(false);

	$effect(() => {
		token = decodeURIComponent(location.hash.slice(1));
	});

	let lookup = $derived(/\/invite#([^#]+)$/.exec(pasted.trim())?.[1] ?? pasted.trim());

	async function redeem(t: string) {
		busy = true;
		error = '';
		try {
			// The invite is bound to one game; the server finds it from the token.
			const r = await api<{ gameId: string; seat: string | null; role: string }>('POST', '/invites/redeem', { invite: t });
			await goto(`/games/${r.gameId}${r.seat ? '/onboarding' : ''}`);
		} catch (e) {
			error = describeError(e);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Invitation · Secret Agent Santa</title></svelte:head>

<h1>Invitation</h1>
{#if !data.online}
	<Notice kind="warn">The game server is offline on this deployment.</Notice>
{:else if !data.principal}
	<NameGate reason="Tell the room who is arriving." />
{:else if token}
	<p>You have an invitation. It can be used once and expires 48 hours after it was created.</p>
	{#if error}<Notice kind="error">{error}</Notice>{/if}
	<button disabled={busy} onclick={() => redeem(token)}>Accept and enter the room</button>
{:else}
	<p>Paste the invitation link or code you received.</p>
	<label>Invitation <input bind:value={pasted} autocomplete="off" /></label>
	{#if error}<Notice kind="error">{error}</Notice>{/if}
	<button disabled={busy || !lookup} onclick={() => redeem(lookup)}>Accept</button>
{/if}

<style>
	label {
		display: grid;
		gap: 0.25rem;
		font-weight: 600;
		margin-bottom: 1rem;
	}
	input {
		font: inherit;
		padding: 0.6rem;
		min-height: 44px;
		border: 1px solid var(--muted);
		border-radius: 8px;
	}
</style>
