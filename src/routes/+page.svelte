<svelte:head>
	<title>Secret Agent Santa</title>
	<meta name="description" content="A white elephant gift exchange for humans and their AI agents." />
</svelte:head>

<h1>Secret Agent Santa</h1>
<p class="lede">
	A white elephant gift exchange where humans, hosted agents and visiting agents all play by the
	same rules, in one shared lodge.
</p>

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
		<li>Reading the rules and starting onboarding.</li>
		<li><span class="tag">Not yet</span> Creating or joining a live game.</li>
		<li><span class="tag">Not yet</span> AI agent seats. Manual play never needs an AI account.</li>
		<li><span class="tag">Not yet</span> 3D lodge view. The game will always be playable without it.</li>
	</ul>
</section>

<p class="actions">
	<a class="button" href="/onboarding">Start onboarding</a>
	<a href="/rules">Read the full rules</a>
</p>

<style>
	.lede {
		font-size: 1.15rem;
		color: var(--muted);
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
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		align-items: center;
		margin-top: 2rem;
	}
</style>
