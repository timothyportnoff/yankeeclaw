<script lang="ts">
	import { api, describeError, refresh } from '#lib/client/api.js';
	import Notice from '#lib/components/Notice.svelte';

	type Delegation = { status: string; agentName: string; createdAt: string; confirmedAt: string | null; hasWakeHook: boolean } | null;
	let { gameId, seat, delegation }: { gameId: string; seat: string; delegation: Delegation } = $props();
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
</script>

<section aria-labelledby="deleg" class="panel">
	<h2 id="deleg">External agent (OpenClaw)</h2>
	{#if error}<Notice kind="error">{error}</Notice>{/if}
	{#if !delegation}
		<p>Let your own agent play this seat. You stay the owner and can take it back at any time. The agent sees what you see for this seat, including your preferences.</p>
		<button disabled={busy} onclick={mint}>Create a pairing code</button>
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
		<Notice>Agent "{delegation.agentName}" controls this seat{delegation.hasWakeHook ? ' and will be woken by webhook' : ''}. You can watch, but not act, until you take it back.</Notice>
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
	.quiet {
		background: var(--pine);
	}
</style>
