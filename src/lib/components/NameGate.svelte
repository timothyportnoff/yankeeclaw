<script lang="ts">
	import { api, describeError, refresh } from '#lib/client/api.js';

	let { reason = 'Pick a name to continue.' }: { reason?: string } = $props();
	let name = $state('');
	let busy = $state(false);
	let error = $state('');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			await api('POST', '/session', { displayName: name });
			await refresh();
		} catch (err) {
			error = describeError(err);
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={submit} class="gate" aria-labelledby="gate-title">
	<h2 id="gate-title">Who are you?</h2>
	<p>{reason} Your name is shown to everyone in the room. No email, no password: this device remembers you.</p>
	<label>
		Display name
		<input name="displayName" bind:value={name} maxlength="40" required autocomplete="nickname" />
	</label>
	{#if error}<p role="alert" class="error">{error}</p>{/if}
	<button type="submit" disabled={busy || !name.trim()}>Continue</button>
</form>

<style>
	.gate {
		display: grid;
		gap: 0.75rem;
		padding: 1rem;
		border: 1px solid var(--wood);
		border-radius: 12px;
		background: #fff8;
	}
	label {
		display: grid;
		gap: 0.25rem;
		font-weight: 600;
	}
	input {
		font: inherit;
		padding: 0.6rem;
		border: 1px solid var(--muted);
		border-radius: 8px;
		min-height: 44px;
	}
	.error {
		color: var(--ember);
		margin: 0;
	}
</style>
