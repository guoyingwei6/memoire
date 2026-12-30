<script lang="ts" module>
  import { LOCKED_SUMMARY, decryptNoteEnvelope } from '#lib/note-lock.js';

  type UnlockedEnvelope = Awaited<ReturnType<typeof decryptNoteEnvelope>>;
  const unlockedCache = new Map<string, UnlockedEnvelope>();
</script>

<script lang="ts">
  import { resolve } from '$app/paths';
  import { tagSlug, type ContentListingEntry, type ContentRecord, type ContentRouteLink, type ContentSummary } from '#lib/content.ts';
  import { formatDisplayDate } from '#lib/date.js';
  import { absoluteFeedUrl, feedDiscovery } from '#lib/feed-policy.js';
  import { config } from '../../../../moire.config';
  import SectionListing from './SectionListing.svelte';

  let {
    record,
    entries = [],
    folder = null,
    previous = null,
    next = null
  }: {
    record: ContentRecord;
    entries?: ContentListingEntry[];
    folder?: ContentSummary | null;
    previous?: ContentSummary | ContentRouteLink | null;
    next?: ContentSummary | ContentRouteLink | null;
  } = $props();

  const base = resolve('').slice(0, -1);
  const href = (route: string) => `${base}${route}` || '/';
  const canonical = $derived(absoluteFeedUrl(config.url, record.route));
  const displayTitle = $derived(record.kind === 'home' ? config.title : record.title);
  const cacheKey = $derived(`${record.route}:${record.lockedPayload?.data.slice(0, 24) ?? ''}`);
  let password = $state('');
  let busy = $state(false);
  let unlockError = $state('');
  let unlocked = $state<UnlockedEnvelope | null>(null);
  let passwordInput: HTMLInputElement | null = $state(null);

  const unlockedHtml = $derived(unlocked?.html ?? null);
  const displayWordCount = $derived(unlocked?.wordCount ?? record.wordCount);
  const displayReadingMinutes = $derived(unlocked?.readingMinutes ?? record.readingMinutes);
  const displayImageCount = $derived(unlocked?.imageCount ?? record.imageCount ?? 0);
  const displayTags = $derived(unlocked?.tags ?? record.tags);

  $effect(() => {
    const key = cacheKey;
    record.route;
    password = '';
    busy = false;
    unlockError = '';
    unlocked = record.locked && typeof window !== 'undefined' ? (unlockedCache.get(key) ?? null) : null;
  });

  const readPassword = () => {
    const values = [
      password,
      passwordInput?.value ?? '',
      (typeof document !== 'undefined'
        ? (document.getElementById('note-password') as HTMLInputElement | null)?.value ?? ''
        : '')
    ];
    for (const value of values) {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
    return '';
  };

  const unlock = async (event?: Event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (busy) return;

    if (!record.lockedPayload) {
      unlockError = 'Missing encrypted payload. Rebuild the site and try again.';
      return;
    }
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      unlockError = 'This browser context cannot decrypt. Open the site over http://127.0.0.1 or HTTPS.';
      return;
    }

    const candidate = readPassword();
    if (!candidate) {
      unlockError = 'Please enter a password.';
      passwordInput?.focus();
      return;
    }

    const requestRoute = record.route;
    const requestKey = cacheKey;
    password = candidate;
    busy = true;
    unlockError = '';
    try {
      const envelope = await decryptNoteEnvelope(record.lockedPayload, candidate);
      if (typeof window !== 'undefined' && requestKey) {
        unlockedCache.set(requestKey, envelope);
      }
      if (record.route === requestRoute && cacheKey === requestKey) {
        unlocked = envelope;
      }
    } catch (error) {
      console.error('note unlock failed', error);
      if (record.route === requestRoute && cacheKey === requestKey) {
        unlockError = 'Wrong password. Try again.';
        passwordInput?.focus();
        passwordInput?.select();
      }
    } finally {
      if (record.route === requestRoute && cacheKey === requestKey) {
        busy = false;
      }
    }
  };

  const feed = $derived(feedDiscovery(record, folder, config.title));
  const feedUrl = $derived(feed ? absoluteFeedUrl(config.url, feed.route) : '');
  const pageTitle = $derived(record.kind === 'home' ? config.title : `${record.title} | ${config.title}`);
  const displayDate = (value: string) => formatDisplayDate(value);
</script>

<svelte:head>
  <title>{pageTitle}</title>
  <meta name="description" content={record.summary || config.description} />
  <link rel="canonical" href={canonical} />
  {#if feed}
    <link rel="alternate" type="application/rss+xml" title={`${feed.title} RSS feed`} href={feedUrl} />
  {/if}
  <meta property="og:type" content={record.kind === 'post' ? 'article' : 'website'} />
  <meta property="og:url" content={canonical} />
  <meta property="og:title" content={displayTitle} />
  <meta property="og:description" content={record.summary || config.description} />
  {#if !record.locked && record.ogImage}
    <meta property="og:image" content={record.ogImage} />
    <meta name="twitter:card" content="summary_large_image" />
  {/if}
  {#if record.hidden || record.locked}
    <meta name="robots" content="noindex, nofollow" />
  {/if}
</svelte:head>

<h1>{displayTitle}</h1>

{#if record.options.showBreadcrumbs && record.kind === 'post' && folder && folder.route !== '/'}
  <a class="folder-name" href={href(folder.route)}>{folder.title}</a>
{/if}

{#if config.features.tags && record.kind === 'post' && !record.hidden && displayTags.length}
  <nav class="post-tags" aria-label="Tags">
    {#each displayTags as tag}
      <a href={href(`/tags/${encodeURIComponent(tagSlug(tag))}/`)}>#{tag}</a>
    {/each}
  </nav>
{/if}

{#if record.locked && unlockedHtml === null}
  <div class="note-lock">
    <p class="note-lock-message">🔒 {LOCKED_SUMMARY}</p>
    <form class="note-lock-form" method="post" aria-label="Unlock note" onsubmit={unlock}>
      <label class="sr-only" for="note-password">Password</label>
      <input
        id="note-password"
        type="password"
        bind:this={passwordInput}
        bind:value={password}
        placeholder="Password"
        autocomplete="current-password"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </button>
    </form>
    {#if unlockError}
      <p class="note-lock-error" role="alert">{unlockError}</p>
    {/if}
  </div>
{:else if record.html || unlockedHtml}
  <article
    class={['markdown-content', {
      'home-article': record.kind === 'home',
      'photo-article': record.kind === 'post' && (folder?.route === '/photo/' || folder?.options.layout === 'grid')
    }]}
  >
    {@html unlockedHtml ?? record.html}
  </article>
{/if}

{#if record.kind === 'section' && record.options.showChildren}
  <SectionListing {entries} layout={record.options.layout} previewProps={record.options.previewProps} />
{:else if record.kind === 'home' && record.options.showChildren}
  <SectionListing {entries} layout={record.options.layout} previewProps={record.options.previewProps} />
{/if}

{#if record.kind === 'post' && (!record.locked || unlockedHtml !== null)}
  {#if record.options.showNoteMetadata}
    <dl class="post-metadata">
    {#if record.created}
      <div><dt>Date</dt><dd>{displayDate(record.created)}</dd></div>
    {/if}
    {#if displayWordCount > 0}
      <div><dt>Words</dt><dd>{displayWordCount}</dd></div>
      <div><dt>Time to read</dt><dd>{displayReadingMinutes} min</dd></div>
    {:else if displayImageCount > 0}
      <div><dt>Photos</dt><dd>{displayImageCount}</dd></div>
    {/if}
    </dl>
  {/if}

  {#if record.options.showNoteNavigation && (previous || next)}
    <nav class="post-navigation" aria-label="Post navigation">
      {#if previous}
        <a href={href(previous.route)}><small>Previous</small><span>{previous.title}</span></a>
      {/if}
      {#if next}
        <a class="next" href={href(next.route)}><small>Next</small><span>{next.title}</span></a>
      {/if}
    </nav>
  {/if}
{/if}

<style>
  .note-lock {
    box-sizing: border-box;
    max-width: 26rem;
    margin: 2rem 0;
    padding: 1.5rem;
    border: 1px solid var(--divider);
    border-radius: 0.25rem;
    background: var(--surface-elevated);
  }

  .note-lock-message {
    margin: 0 0 1rem;
    font-size: 1rem;
    color: var(--text);
    line-height: 1.6;
  }

  .note-lock-form {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
  }

  .note-lock-form input {
    box-sizing: border-box;
    width: 100%;
    padding: 0.65rem 0.75rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.25rem;
    background: var(--page-bg);
    color: var(--text);
    font-size: 1rem;
    font-family: inherit;
    transition: border-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .note-lock-form input:focus-visible {
    outline: 2px solid var(--accent-ink);
    outline-offset: 2px;
    border-color: var(--accent-ink);
  }

  .note-lock-form button {
    padding: 0.65rem 1.1rem;
    border: 1px solid var(--text);
    border-radius: 0.25rem;
    background: var(--text);
    color: var(--page-bg);
    font-size: 1rem;
    font-weight: 500;
    cursor: pointer;
    transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .note-lock-form button:not(:disabled):hover {
    opacity: 0.85;
  }

  .note-lock-form button:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  .note-lock-error {
    margin: 0.75rem 0 0;
    color: var(--danger);
    font-size: 0.875rem;
  }
</style>
