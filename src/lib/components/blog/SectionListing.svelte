<script lang="ts">
  import { resolve } from '$app/paths';
  import type { ContentLayout, ContentListingEntry } from '#lib/content.ts';
  import { formatDisplayDate } from '#lib/date.js';

  let {
    entries,
    layout = 'list',
    previewProps = []
  }: {
    entries: ContentListingEntry[];
    layout?: ContentLayout;
    previewProps?: string[];
  } = $props();

  const base = resolve('').slice(0, -1);
  const href = (route: string) => `${base}${route}` || '/';
  const displayDate = (value: string) => formatDisplayDate(value);
  const propertyLabel = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
</script>

{#if entries.length}
  {#if layout === 'feed'}
    <div class="section-list feed">
      {#each entries as entry, index}
        <article class="section-list-item section-feed-item">
          <header class="section-list-heading">
            <h2>
              <a href={href(entry.route)}>
                {#if entry.options.pinned}<span class="pin" aria-label="Pinned">📌</span>{/if}{#if entry.locked}<span class="pin" aria-label="Password protected">🔒</span>{/if}{entry.title}
              </a>
            </h2>
            {#if entry.created}<time datetime={entry.created}>{displayDate(entry.created)}</time>{/if}
          </header>
          {#if entry.html}
            <div class="markdown-content section-feed-content">{@html index === 0 ? entry.html : entry.html.replace(/\bloading="eager"/g, 'loading="lazy"').replace(/\s*fetchpriority="high"/g, '')}</div>
          {/if}
          {#if previewProps.length}
            <dl class="preview-properties">
              {#each previewProps as property}
                {#if entry.properties[property]}
                  <div><dt>{propertyLabel(property)}</dt><dd>{entry.properties[property]}</dd></div>
                {/if}
              {/each}
            </dl>
          {/if}
        </article>
      {/each}
    </div>
  {:else if layout === 'table'}
    <div class="section-table-wrap">
      <table class="section-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Date</th>
            {#each previewProps as property}<th>{propertyLabel(property)}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each entries as entry}
            <tr>
              <td>
                <a href={href(entry.route)}>
                  {#if entry.options.pinned}<span class="pin" aria-label="Pinned">📌</span>{/if}{#if entry.locked}<span class="pin" aria-label="Password protected">🔒</span>{/if}{entry.title}
                </a>
              </td>
              <td>{entry.created ? displayDate(entry.created) : '—'}</td>
              {#each previewProps as property}<td>{entry.properties[property] || '—'}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <div
      class={['section-list', { timeline: layout === 'timeline', grid: layout === 'grid' }]}
    >
      {#each entries as entry, index}
        <a class={['section-list-item', { 'has-cover': layout === 'grid' && Boolean(entry.coverImage) }]} href={href(entry.route)}>
          {#if layout === 'grid' && entry.coverImage}
            <div class="section-grid-cover">
              <img
                src={entry.coverImage.src}
                srcset={entry.coverImage.srcset}
                sizes="(max-width: 639px) calc(100vw - 2rem), 300px"
                alt={entry.coverImage.alt}
                width={entry.coverImage.width}
                height={entry.coverImage.height}
                loading={index < 2 ? 'eager' : 'lazy'}
                fetchpriority={index === 0 ? 'high' : undefined}
                decoding="async"
              />
            </div>
          {/if}
          <div class="section-list-heading">
            <span>{#if entry.options.pinned}<span class="pin" aria-label="Pinned">📌</span>{/if}{#if entry.locked}<span class="pin" aria-label="Password protected">🔒</span>{/if}{entry.title}</span>
            {#if entry.created || (layout === 'grid' && (entry.imageCount ?? 0) > 0)}
              <span class="section-list-meta">
                {#if entry.created}<time datetime={entry.created}>{displayDate(entry.created)}</time>{/if}
                {#if layout === 'grid' && !entry.summary && (entry.imageCount ?? 0) > 0}
                  <span class="section-photo-count">{entry.imageCount} {entry.imageCount === 1 ? 'photo' : 'photos'}</span>
                {/if}
              </span>
            {/if}
          </div>
          {#if layout === 'grid' && entry.summary}
            <p>{entry.summary}</p>
          {/if}
          {#if previewProps.length}
            <dl class="preview-properties">
              {#each previewProps as property}
                {#if entry.properties[property]}
                  <div><dt>{propertyLabel(property)}</dt><dd>{entry.properties[property]}</dd></div>
                {/if}
              {/each}
            </dl>
          {/if}
        </a>
      {/each}
    </div>
  {/if}
{:else}
  <p class="empty-state">No public notes in this folder yet.</p>
{/if}
