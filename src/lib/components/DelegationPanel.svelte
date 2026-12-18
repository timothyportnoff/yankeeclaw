<script lang="ts">
	import { api, describeError, refresh } from '#lib/client/api.js';
	import Notice from '#lib/components/Notice.svelte';

	type Delegation = { status: string; kind: string; agentName: string; createdAt: string; confirmedAt: string | null; hasWakeHook: boolean } | null;
	type Hosted = { available: boolean; reason: string };
	let { gameId, seat, delegation, hosted, external }: { gameId: string; seat: string; delegation: Delegation; hosted: Hosted; external: boolean } = $props();
	const hostedReason: Record<string, string> = {
		disabled: 'not enabled on this server',
		policy_missing: 'no sandbox policy configured',
		public_url_missing: 'server has no public address for the sandbox to reach',
		openshell_missing: 'OpenShell CLI not installed on the server',
		gateway_unreachable: 'OpenShell gateway not running'
	};
	let code = $state('');
	let expires = $state('');
	let error = $state('');
	let busy = $state(false);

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
	const mint = () =>
		run(async () => {
			const r = await api<{ code: string; expiresAt: string }>('POST', `/games/${gameId}/pairing`, { seat });
			code = r.code;
			expires = new Date(r.expiresAt).toLocaleTimeString();
		});
	const set = (action: 'confirm' | 'revoke') => run(() => api('POST', `/games/${gameId}/delegation`, { seat, action }));
	const host = () => run(() => api('POST', `/games/${gameId}/hosted`, { seat }));
</script>

<section aria-labelledby="deleg" class="panel">
	<h2 id="deleg">Let an agent play this seat</h2>
	{#if error}<Notice kind="error">{error}</Notice>{/if}
	{#if !delegation}
		<p>You stay the owner and can take the seat back at any time. An agent sees what you see for this seat, including your preferences, and nothing more.</p>
		<h3>Hosted agent (scripted, sandboxed)</h3>
		{#if hosted.available}
			<p>Runs on this server inside an NVIDIA OpenShell sandbox that can reach only this game. No model, no subscription: it follows the baseline policy.</p>
			<button disabled={busy} onclick={host}>Hand to a hosted agent</button>
		{:else}
			<p><em>Unavailable: {hostedReason[hosted.reason] ?? hosted.reason}.</em></p>
		{/if}
		<h3>Your own agent (OpenClaw)</h3>
		{#if external}
			<button disabled={busy} onclick={mint}>Create a pairing code</button>
		{:else}
			<p><em>Unavailable: external pairing is disabled on this server until verified end to end.</em></p>
		{/if}
		{#if code}
			<p>Give this code to your agent now. It works once and expires at {expires}. It is not a password and is never shown again.</p>
			<p><code class="code">{code}</code></p>
		{/if}
	{:else if delegation.status === 'pending'}
		<Notice kind="warn">Agent "{delegation.agentName}" asked to control this seat. Nothing happens until you confirm.</Notice>
		<div class="actions">
			<button disabled={busy} onclick={() => set('confirm')}>Confirm handover</button>
			<button class="quiet" disabled={busy} onclick={() => set('revoke')}>Refuse</button>
		</div>
	{:else}
		<Notice>{delegation.kind === 'hosted' ? 'A sandboxed hosted agent' : `Agent "${delegation.agentName}"`} controls this seat{delegation.hasWakeHook ? ' and will be woken by webhook' : ''}. You can watch, but not act, until you take it back.</Notice>
		<button class="quiet" disabled={busy} onclick={() => set('revoke')}>Take the seat back</button>
	{/if}
</section>

<style>
	.panel {
		margin-top: 1.5rem;
		padding: 0.75rem;
		border: 1px dashed var(--wood);
		border-radius: 12px;
	}
	.code {
		display: block;
		word-break: break-all;
		padding: 0.5rem;
		background: #fff8;
		border-radius: 8px;
		user-select: all;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	h3 {
		font-size: 1rem;
		margin: 1rem 0 0.25rem;
	}
	.quiet {
		background: var(--pine);
	}
</style>
