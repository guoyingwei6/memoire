<script lang="ts">
  import { resolve } from '$app/paths';
  import type { ContentListingEntry, ContentRecord, ContentSummary } from '#lib/content.ts';
  import { formatDisplayDate } from '#lib/date.js';
  import { absoluteFeedUrl, feedDiscovery } from '#lib/feed-policy.js';
  import { LOCKED_SUMMARY, decryptNote } from '#lib/note-lock.js';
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
    previous?: ContentSummary | null;
    next?: ContentSummary | null;
  } = $props();

  const base = resolve('').slice(0, -1);
  const href = (route: string) => `${base}${route}` || '/';
  const canonical = $derived(absoluteFeedUrl(config.url, record.route));
  const displayTitle = $derived(record.kind === 'home' ? config.title : record.title);
  let password = $state('');
  let busy = $state(false);
  let unlockError = $state('');
  let unlockedHtml = $state<string | null>(null);
  let passwordInput: HTMLInputElement | null = $state(null);

  $effect(() => {
    record.route;
    password = '';
    busy = false;
    unlockError = '';
    unlockedHtml = null;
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

    password = candidate;
    busy = true;
    unlockError = '';
    try {
      unlockedHtml = await decryptNote(record.lockedPayload, candidate);
    } catch (error) {
      console.error('note unlock failed', error);
      unlockError = 'Wrong password. Try again.';
      passwordInput?.focus();
      passwordInput?.select();
    } finally {
      busy = false;
    }
  };

  const onPasswordKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void unlock(event);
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

{#if record.kind === 'post' && !record.hidden && record.tags.length}
  <nav class="post-tags" aria-label="Tags">
    {#each record.tags as tag}
      <a href={href(`/tags/${encodeURIComponent(tag.toLocaleLowerCase().replace(/\s+/g, '-'))}/`)}>#{tag}</a>
    {/each}
  </nav>
{/if}

{#if record.locked && unlockedHtml === null}
  <div class="note-lock">
    <p class="note-lock-message">🔒 {LOCKED_SUMMARY}</p>
    <div class="note-lock-form" role="group" aria-label="Unlock note">
      <input
        id="note-password"
        name="password"
        type="password"
        bind:this={passwordInput}
        bind:value={password}
        placeholder="Password"
        autocomplete="current-password"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        onkeydown={onPasswordKeydown}
      />
      <button type="button" onclick={unlock} disabled={busy}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </button>
    </div>
    {#if unlockError}
      <p class="note-lock-error" role="alert">{unlockError}</p>
    {/if}
    {#if busy}
      <p class="note-lock-hint">Decrypting…</p>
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

{#if record.kind === 'post' && !record.locked}
  {#if record.options.showNoteMetadata}
    <dl class="post-metadata">
    {#if record.created}
      <div><dt>Date</dt><dd>{displayDate(record.created)}</dd></div>
    {/if}
    {#if record.wordCount > 0}
      <div><dt>Words</dt><dd>{record.wordCount}</dd></div>
      <div><dt>Time to read</dt><dd>{record.readingMinutes} min</dd></div>
    {:else if (record.imageCount ?? 0) > 0}
      <div><dt>Photos</dt><dd>{record.imageCount}</dd></div>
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
    background: color-mix(in srgb, var(--text, #000) 2.5%, var(--page-bg, #fffef2));
  }

  .note-lock-message {
    margin: 0 0 1rem;
    font-size: 1rem;
    color: var(--text, #000);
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
    border: 1px solid color-mix(in srgb, var(--text, #000) 28%, transparent);
    border-radius: 0.25rem;
    background: var(--page-bg, #fffef2);
    color: var(--text, #000);
    font-size: 1rem;
    font-family: inherit;
    transition: border-color 0.15s ease;
  }

  .note-lock-form input:focus {
    outline: 2px solid var(--accent-ink, var(--accent, #DDA832));
    outline-offset: 2px;
    border-color: var(--accent-ink, var(--accent, #DDA832));
  }

  .note-lock-form button {
    padding: 0.65rem 1.1rem;
    border: 1px solid var(--text, #000);
    border-radius: 0.25rem;
    background: var(--text, #000);
    color: var(--page-bg, #fffef2);
    font-size: 1rem;
    font-weight: 500;
    cursor: pointer;
    transition: opacity 0.15s ease;
  }

  .note-lock-form button:not(:disabled):hover {
    opacity: 0.85;
  }

  .note-lock-form button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .note-lock-hint {
    margin: 0.75rem 0 0;
    color: var(--secondary, #555);
    font-size: 0.875rem;
  }

  .note-lock-error {
    margin: 0.75rem 0 0;
    color: var(--danger, #b42318);
    font-size: 0.875rem;
  }
</style>
