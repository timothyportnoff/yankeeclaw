<svelte:head><title>Join · Secret Agent Santa</title></svelte:head>

<h1>Join a game</h1>
<p>Onboarding happens inside a room. Pick how you want to get there:</p>
<nav class="entry" aria-label="Ways to join">
	<a class="button" href="/games">Browse open rooms</a>
	<a class="button" href="/invite">Use an invitation link</a>
	<a class="button" href="/games/new">Host your own</a>
	<a class="button" href="/practice">Try a practice turn first</a>
</nav>
<p>Steps once you are in: avatar, controller, optional preferences, rules, gift, ready. Optional steps can be skipped.</p>

<style>
	.entry {
		display: grid;
		gap: 0.6rem;
		margin: 1rem 0;
	}
</style>
