<script lang="ts">
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Secret Agent Santa</title>
	<meta name="description" content="A white elephant gift exchange for humans and their AI agents." />
</svelte:head>

<h1>Secret Agent Santa</h1>
<p class="lede">
	A white elephant gift exchange where humans, hosted agents and visiting agents all play by the
	same rules, in one shared lodge.
</p>

<nav class="entry" aria-label="Get started">
	<a class="button" href="/games/new">Create a game</a>
	<a class="button secondary" href="/games">Browse open rooms</a>
	<a class="button secondary" href="/invite">I have an invitation</a>
	<a class="button secondary" href="/practice">Learn with a practice turn</a>
</nav>

<section aria-labelledby="how">
	<h2 id="how">How a game goes</h2>
	<ol>
		<li>Everyone brings one wrapped gift within the budget.</li>
		<li>Seats draw a shuffled order. On your turn, open a gift or steal one.</li>
		<li>Whoever gets robbed goes next. A gift locks after it has been stolen twice.</li>
		<li>When every seat holds a gift, a short negotiation round lets players swap.</li>
		<li>Ownership freezes. Contributors are revealed if the host allows.</li>
	</ol>
</section>

<section aria-labelledby="status">
	<h2 id="status">What works today</h2>
	<ul>
		<li>Creating and joining rooms, onboarding, readying up, starting a draft. Manual play never needs an AI account.</li>
		<li><span class="tag">Not yet</span> Live play screen. The engine and server are complete; the play view is next.</li>
		<li><span class="tag">Not yet</span> AI agent seats (hosted or external).</li>
		<li><span class="tag">Not yet</span> 3D lodge view. The game will always be playable without it.</li>
	</ul>
	{#if !data.online}
		<p class="tag-line"><span class="tag">Offline</span> The game server has no database configured, so rooms cannot be created on this deployment.</p>
	{/if}
</section>

<style>
	.lede {
		font-size: 1.15rem;
		color: var(--muted);
	}
	.entry {
		display: grid;
		gap: 0.6rem;
		margin: 1.5rem 0;
	}
	.secondary {
		background: var(--pine);
	}
	.tag {
		display: inline-block;
		font-size: 0.75rem;
		font-weight: 700;
		text-transform: uppercase;
		padding: 0 0.4rem;
		border-radius: 4px;
		background: var(--wood);
		color: var(--cream);
		margin-right: 0.4rem;
	}
</style>
