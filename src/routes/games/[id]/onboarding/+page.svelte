<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, describeError, idem, refresh } from '#lib/client/api.js';
	import NameGate from '#lib/components/NameGate.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let game = $derived(data.game);
	let seat = $derived(game?.mySeats[0] ?? null);
	const STEPS = ['Avatar', 'Controller', 'Preferences', 'Rules', 'Gift', 'Ready'] as const;
	const AVATARS = ['pip', 'fenn', 'bud', 'echo', 'rivet', 'frost', 'mochi', 'dash', 'maple'];
	let step = $derived(Math.min(Math.max(Number(page.url.searchParams.get('step') ?? 1), 1), STEPS.length));

	let avatar = $state<string | null>(null);
	let preferences = $state('');
	let title = $state('');
	let description = $state('');
	let sourceUrl = $state('');
	let privateNote = $state('');
	let amount = $state<number | null>(null);
	let rulesAccepted = $state(false);
	let error = $state('');
	let busy = $state(false);
	let hydratedFor = $state('');

	// Seed form fields from server data once per game; server state is the draft store, so refreshes keep progress.
	$effect(() => {
		if (!game || hydratedFor === game.id) return;
		hydratedFor = game.id;
		avatar = game.me?.avatar ?? null;
		preferences = game.me?.preferences ?? '';
		if (data.gift) {
			title = data.gift.title;
			description = data.gift.description;
			sourceUrl = data.gift.sourceUrl ?? '';
			privateNote = data.gift.privateNote ?? '';
		}
	});

	let budget = $derived(game?.view.limits.budget ?? { amountMinor: 2500, currency: 'USD' });
	let myGiftId = $derived(seat && game ? ((game.view as { myGift?: string | null }).myGift ?? null) : null);
	let myReady = $derived(!!game && !!seat && !!game.view.seats.find((s) => s.id === seat)?.ready);
	let giftValueMinor = $derived(amount === null ? null : Math.round(amount * 100));

	const go = (n: number) => goto(`?step=${n}`);

	async function save(fn: () => Promise<unknown>, next?: number) {
		busy = true;
		error = '';
		try {
			await fn();
			await refresh();
			if (next) await go(next);
		} catch (e) {
			error = describeError(e);
		} finally {
			busy = false;
		}
	}
	const patch = (body: Record<string, unknown>) => api('PATCH', `/games/${game!.id}/me`, body);
	const act = (command: Record<string, unknown>) => api('POST', `/games/${game!.id}/actions`, { idempotencyKey: idem(), command });

	function submitGift(e: SubmitEvent) {
		e.preventDefault();
		if (giftValueMinor === null) return;
		save(
			() =>
				act({
					type: 'SubmitGift',
					seat,
					value: { amountMinor: giftValueMinor, currency: budget.currency },
					title,
					description,
					sourceUrl: sourceUrl || undefined,
					privateNote: privateNote || undefined
				}),
			6
		);
	}
</script>

<svelte:head><title>Onboarding · Secret Agent Santa</title></svelte:head>

{#if !game}
	<h1>Onboarding</h1>
	{#if !data.principal}<NameGate />{:else}<Notice kind="warn">You are not in this room. <a href="/games/{page.params.id}">Open the room</a> to take a seat.</Notice>{/if}
{:else if !seat}
	<h1>Onboarding</h1>
	<Notice kind="warn">You are watching this room, not playing. <a href="/games/{game.id}">Back to the room</a>.</Notice>
{:else if game.view.phase !== 'lobby'}
	<h1>Onboarding</h1>
	<Notice>The game has started. <a href="/games/{game.id}">Go to the room</a>.</Notice>
{:else}
	<nav aria-label="Onboarding steps" class="steps">
		<ol>
			{#each STEPS as label, i}
				<li aria-current={step === i + 1 ? 'step' : undefined}>
					<a href="?step={i + 1}">{i + 1}. {label}</a>
				</li>
			{/each}
		</ol>
	</nav>
	<h1>{STEPS[step - 1]}</h1>
	{#if error}<Notice kind="error">{error}</Notice>{/if}

	{#if step === 1}
		<p>Pick your robot. <strong>Everyone sees it.</strong></p>
		<div class="grid" role="radiogroup" aria-label="Avatar">
			{#each AVATARS as a}
				<button type="button" role="radio" aria-checked={avatar === a} class="pick" class:on={avatar === a} onclick={() => (avatar = a)}>
					<span class="dot" aria-hidden="true">{a[0].toUpperCase()}</span>{a}
				</button>
			{/each}
		</div>
		<div class="nav">
			<a class="button quiet" href="/games/{game.id}">Back to room</a>
			<button disabled={!avatar || busy} onclick={() => save(() => patch({ avatar }), 2)}>Save and continue</button>
		</div>
	{:else if step === 2}
		<p>Who plays your seat? <strong>Everyone sees the choice</strong>, not the details.</p>
		<div class="options">
			<label class="opt"><input type="radio" checked disabled /> <span><strong>Me, manually</strong><br /><small>No AI account needed. You act on your own turns.</small></span></label>
			{#if data.hosted.available}
				<label class="opt"><input type="radio" disabled /> <span><strong>Hosted agent (scripted, sandboxed)</strong><br /><small>Finish onboarding as manual, then hand the seat over from the room page. Runs in an OpenShell sandbox on this server.</small></span></label>
			{:else}
				<label class="opt disabled"><input type="radio" disabled /> <span><strong>Hosted agent</strong> <em>unavailable</em><br /><small>Not offered until the OpenShell sandbox runtime is verified on this server.</small></span></label>
			{/if}
			{#if data.externalAgents}
				<label class="opt"><input type="radio" disabled /> <span><strong>My own external agent (OpenClaw)</strong><br /><small>Finish onboarding as manual first, then pair your agent from the room page. You will never be asked for a provider key.</small></span></label>
			{:else}
				<label class="opt disabled"><input type="radio" disabled /> <span><strong>My own external agent (OpenClaw)</strong> <em>unavailable</em><br /><small>Disabled on this server until an OpenClaw agent has been verified end to end. You will never be asked for a provider key.</small></span></label>
			{/if}
		</div>
		<div class="nav">
			<button class="quiet" onclick={() => go(1)}>Back</button>
			<button disabled={busy} onclick={() => save(() => patch({ controllerKind: 'manual' }), 3)}>Continue as manual</button>
		</div>
	{:else if step === 3}
		<p>Optional. Likes, dislikes, allergies. <strong>Only you see this</strong>, and your agent if you ever delegate your seat.</p>
		<label>Preferences <textarea bind:value={preferences} maxlength="300" rows="4"></textarea></label>
		<div class="nav">
			<button class="quiet" onclick={() => go(2)}>Back</button>
			<button class="quiet" onclick={() => go(4)}>Skip</button>
			<button disabled={busy} onclick={() => save(() => patch({ preferences }), 4)}>Save and continue</button>
		</div>
	{:else if step === 4}
		<ul>
			<li>Budget: {budget.currency} {(budget.amountMinor / 100).toFixed(2)} per gift. Everyone brings one.</li>
			<li>Turns last {Math.round(game.view.limits.turnMs / 1000)} seconds. If you run out, the server opens a wrapped gift for you.</li>
			<li>Open a wrapped gift, or steal an unlocked one. You cannot steal back what was just taken from you.</li>
			<li>A gift locks after {game.view.limits.stealsPerGift} steals.</li>
			<li>Then {game.view.limits.negotiationPasses} negotiation pass(es): consensual two- or three-way swaps.</li>
			<li>Who pays: each player buys their own gift. Physical rooms bring it wrapped; virtual rooms sort delivery after the finale.</li>
		</ul>
		<label class="opt"><input type="checkbox" bind:checked={rulesAccepted} /> <span>I understand the rules</span></label>
		<div class="nav">
			<button class="quiet" onclick={() => go(3)}>Back</button>
			<button disabled={!rulesAccepted} onclick={() => go(5)}>Continue</button>
		</div>
	{:else if step === 5}
		<p>Describe your gift. <strong>The title and description are revealed when it is opened.</strong> The link and note are visible only to you until the finale.</p>
		<form onsubmit={submitGift}>
			<label>Title <input bind:value={title} maxlength="80" required /></label>
			<label>Description <textarea bind:value={description} maxlength="500" rows="3"></textarea></label>
			<label>Value ({budget.currency}, up to {(budget.amountMinor / 100).toFixed(2)}) <input type="number" bind:value={amount} min="0" max={budget.amountMinor / 100} step="0.01" required /></label>
			<label>Where to buy it (optional link, private) <input type="url" bind:value={sourceUrl} maxlength="500" /></label>
			<label>Private note (optional) <textarea bind:value={privateNote} maxlength="500" rows="2"></textarea></label>
			<div class="nav">
				<button type="button" class="quiet" onclick={() => go(4)}>Back</button>
				<button type="submit" disabled={busy || !title.trim() || giftValueMinor === null || giftValueMinor > budget.amountMinor}>Save gift</button>
			</div>
		</form>
	{:else}
		{#if !myGiftId}
			<Notice kind="warn">You have no gift yet. <a href="?step=5">Add your gift</a> before you can be ready.</Notice>
		{:else if myReady}
			<Notice>You are ready. Waiting for the host to start.</Notice>
			<div class="nav">
				<button class="quiet" disabled={busy} onclick={() => save(() => act({ type: 'Ready', seat, ready: false }))}>Not ready after all</button>
				<a class="button" href="/games/{game.id}">Back to room</a>
			</div>
		{:else}
			<p>Your gift is in. Mark yourself ready when you are set. You can change your gift until the host starts.</p>
			<div class="nav">
				<button class="quiet" onclick={() => go(5)}>Back</button>
				<button disabled={busy} onclick={() => save(() => act({ type: 'Ready', seat, ready: true }))}>I am ready</button>
			</div>
		{/if}
	{/if}
{/if}

<style>
	.steps ol {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		list-style: none;
		padding: 0;
		margin: 0 0 1rem;
	}
	.steps a {
		display: inline-block;
		padding: 0.4rem 0.6rem;
		border-radius: 999px;
		background: #fff8;
		color: var(--ink);
		text-decoration: none;
		font-size: 0.9rem;
		min-height: 44px;
		line-height: 2;
	}
	.steps li[aria-current] a {
		background: var(--pine);
		color: var(--cream);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.5rem;
	}
	.pick {
		background: #fff8;
		color: var(--ink);
		border: 2px solid transparent;
		display: grid;
		justify-items: center;
		gap: 0.3rem;
		text-transform: capitalize;
	}
	.pick.on {
		border-color: var(--ember);
	}
	.dot {
		width: 2.2rem;
		height: 2.2rem;
		border-radius: 50%;
		background: var(--pine);
		color: var(--cream);
		display: grid;
		place-items: center;
		font-weight: 700;
	}
	.options,
	form {
		display: grid;
		gap: 0.75rem;
	}
	.opt {
		display: flex;
		gap: 0.6rem;
		align-items: flex-start;
		padding: 0.6rem;
		border: 1px solid var(--wood);
		border-radius: 8px;
	}
	.opt.disabled {
		opacity: 0.7;
	}
	.opt em {
		color: var(--ember);
		font-style: normal;
		font-weight: 700;
	}
	input[type='radio'],
	input[type='checkbox'] {
		width: 1.4rem;
		height: 1.4rem;
		flex: none;
	}
	label:not(.opt) {
		display: grid;
		gap: 0.25rem;
		font-weight: 600;
	}
	input:not([type='radio']):not([type='checkbox']),
	textarea {
		font: inherit;
		padding: 0.6rem;
		min-height: 44px;
		border: 1px solid var(--muted);
		border-radius: 8px;
	}
	.nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
	}
	.quiet {
		background: var(--pine);
	}
</style>
