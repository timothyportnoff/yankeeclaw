<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<a class="skip" href="#main">Skip to content</a>
<header>
	<a href="/" class="brand">Secret Agent Santa</a>
	<nav aria-label="Primary">
		<a href="/onboarding">Join</a>
		<a href="/rules">Rules</a>
	</nav>
</header>
<main id="main" tabindex="-1">
	{@render children()}
</main>

<style>
	:global(:root) {
		--pine: #1f3b2d;
		--pine-deep: #142a1f;
		--cream: #f6efe2;
		--ember: #b8382e;
		--wood: #7a5230;
		--ink: #1b1b1b;
		--muted: #5c6b61;
		color-scheme: light;
	}
	:global(html, body) {
		margin: 0;
		background: var(--cream);
		color: var(--ink);
		font: 16px/1.5 system-ui, sans-serif;
	}
	:global(*:focus-visible) {
		outline: 3px solid var(--ember);
		outline-offset: 2px;
	}
	:global(button, .button) {
		display: inline-block;
		min-height: 44px;
		padding: 0.6rem 1.2rem;
		border: 0;
		border-radius: 8px;
		background: var(--ember);
		color: var(--cream);
		font: inherit;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}
	:global(button:disabled, .button[aria-disabled='true']) {
		background: var(--muted);
		cursor: not-allowed;
	}
	@media (prefers-reduced-motion: reduce) {
		:global(*) {
			animation: none !important;
			transition: none !important;
		}
	}
	.skip {
		position: absolute;
		left: -999px;
		top: 0;
		background: var(--ember);
		color: var(--cream);
		padding: 0.5rem 1rem;
	}
	.skip:focus {
		left: 0;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.75rem 1rem;
		background: var(--pine);
		color: var(--cream);
	}
	header a {
		color: inherit;
		text-decoration: none;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
	}
	.brand {
		font-weight: 700;
	}
	nav {
		display: flex;
		gap: 1rem;
	}
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1rem;
	}
</style>
