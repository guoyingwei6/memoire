<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { config } from '../../moire.config';

  const base = resolve('').slice(0, -1);

  const heading = $derived(page.status === 404 ? 'Page not found' : 'Something went wrong');
  const description = $derived(
    page.status === 404
      ? 'This note or folder does not exist, or it may have moved.'
      : (page.error?.message || 'The page could not be loaded.')
  );
</script>

<svelte:head>
  <title>{page.status} | {config.title}</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<h1>{heading}</h1>
<p>{description}</p>
<p class="error-actions">
  {#if page.status !== 404}
    <button type="button" class="error-reload" onclick={() => window.location.reload()}>Reload page</button>
    <span aria-hidden="true">·</span>
  {/if}
  <a class="error-home" href={`${base}/`}>Return home</a>
  <span aria-hidden="true">·</span>
  <a class="error-home" href={`${base}/search/`}>Search notes</a>
</p>

<style>
  p {
    margin: 0 0 1rem;
    color: var(--secondary);
  }

  .error-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }

  .error-home {
    color: var(--accent-ink);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.18em;
  }
</style>
