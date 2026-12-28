<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import favicon from '#lib/assets/favicon.svg';
  import '#themes/global.css';
  import { config } from '../../moire.config';

  let { data, children } = $props();
  let menuOpen = $state(false);
  type LightboxImage = { src: string; alt: string; caption: string };
  let lightbox = $state<{ images: LightboxImage[]; index: number } | null>(null);
  let lightboxCloseButton: HTMLButtonElement | null = $state(null);
  let lastFocusedImageLink: HTMLAnchorElement | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  const currentLightboxImage = $derived(lightbox ? lightbox.images[lightbox.index] : null);
  const hasMultipleLightboxImages = $derived((lightbox?.images.length ?? 0) > 1);
  const currentYear = new Date().getFullYear();
  const navItems = $derived(data?.navigation ?? config.navigation ?? []);
  const headerNavItems = $derived(data?.headerNavigation ?? config.headerNavigation ?? []);
  const footerEntries = $derived(data?.footerEntries ?? []);
  const footerLinks = $derived(data?.footerLinks ?? config.footerLinks ?? []);
  const showFooter = $derived(data?.showFooter ?? config.features.footer);
  const sidebarNavigation = $derived(
    navItems.some((item: { href: string }) => item.href === '/search/')
      ? navItems
      : [...navItems, { icon: '🔍', label: 'Search', href: '/search/', external: false }]
  );

  const base = resolve('').slice(0, -1);
  const localHref = (href: string) => href.startsWith('/') ? `${base}${href}` || '/' : href;

  const stripTrailingSlash = (value: string) => value.length > 1 ? value.replace(/\/+$/, '') : value;

  const isSelected = (href: string) => {
    if (!href.startsWith('/')) return false;
    const pathname = base && page.url.pathname.startsWith(base)
      ? page.url.pathname.slice(base.length) || '/'
      : page.url.pathname;
    const normalizedPath = stripTrailingSlash(pathname);
    const normalizedHref = stripTrailingSlash(href);
    if (normalizedHref === '/') return normalizedPath === '/';
    return normalizedPath === normalizedHref || normalizedPath.startsWith(`${normalizedHref}/`);
  };

  $effect(() => {
    page.url.pathname;
    menuOpen = false;
    lightbox = null;
  });

  $effect(() => {
    if (typeof document === 'undefined') return;
    if (lightbox) {
      document.documentElement.style.overflow = 'hidden';
      void tick().then(() => lightboxCloseButton?.focus());
    } else {
      document.documentElement.style.overflow = '';
    }
    return () => {
      document.documentElement.style.overflow = '';
    };
  });

  const openImageLightbox = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>('a.image-link');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href) return;
    const container = link.closest<HTMLElement>('.markdown-content') ?? document.body;
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a.image-link')];
    const images = links
      .map((item) => {
        const source = item.getAttribute('href');
        if (!source) return null;
        const img = item.querySelector('img');
        const caption = item.getAttribute('data-caption')?.trim() || img?.getAttribute('alt')?.trim() || '';
        return {
          src: source,
          alt: img?.getAttribute('alt') || 'Expanded image',
          caption
        };
      })
      .filter((image): image is LightboxImage => image !== null);
    const index = links.indexOf(link);
    event.preventDefault();
    lastFocusedImageLink = link;
    lightbox = {
      images: images.length
        ? images
        : [{
            src: href,
            alt: link.querySelector('img')?.getAttribute('alt') || 'Expanded image',
            caption: link.getAttribute('data-caption')?.trim() || ''
          }],
      index: index >= 0 ? index : 0
    };
  };

  const closeImageLightbox = () => {
    lightbox = null;
    const restore = lastFocusedImageLink;
    lastFocusedImageLink = null;
    void tick().then(() => restore?.focus());
  };

  const showLightboxImage = (direction: -1 | 1) => {
    if (!lightbox || lightbox.images.length < 2) return;
    lightbox.index = (lightbox.index + direction + lightbox.images.length) % lightbox.images.length;
  };

  const isTypingTarget = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) return false;
    return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
  };

  const handleGlobalKeydown = (event: KeyboardEvent) => {
    if (lightbox) {
      if (event.key === 'Escape') closeImageLightbox();
      else if (event.key === 'ArrowLeft') showLightboxImage(-1);
      else if (event.key === 'ArrowRight') showLightboxImage(1);
      return;
    }
    if (menuOpen && event.key === 'Escape') {
      menuOpen = false;
      return;
    }
    if (event.defaultPrevented || event.isComposing || isTypingTarget(event.target)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (isSelected('/search/')) document.getElementById('site-search')?.focus();
      else void goto(localHref('/search/'));
      return;
    }
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (isSelected('/search/')) document.getElementById('site-search')?.focus();
      else void goto(localHref('/search/'));
    }
  };

  const handleLightboxTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  };

  const handleLightboxTouchEnd = (event: TouchEvent) => {
    if (!lightbox) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const deltaX = touch.clientX - touchStartX;
    const deltaY = touch.clientY - touchStartY;
    if (Math.abs(deltaX) < 50 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) return;
    showLightboxImage(deltaX < 0 ? 1 : -1);
  };
</script>

<svelte:head>
  <meta name="author" content={config.author} />
  <meta name="keywords" content={config.keywords} />
  <link rel="icon" href={favicon} />
</svelte:head>

<svelte:window
  onclick={openImageLightbox}
  onkeydown={handleGlobalKeydown}
  ontouchstart={handleLightboxTouchStart}
  ontouchend={handleLightboxTouchEnd}
/>

<div
  class="site-frame"
  dir={config.rtl ? 'rtl' : 'ltr'}
  inert={Boolean(lightbox)}
>
  <a class="skip-link" href="#main-content">Skip to content</a>
  <aside class={['site-sidebar', { 'menu-open': menuOpen }]} aria-label="Site navigation">
    <div class="site-sidebar-header">
      <a class="site-pin" href={localHref('/')} aria-label={`${config.title} home`}>{config.logoEmoji}</a>
      <button
        class="menu-toggle"
        type="button"
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={menuOpen}
        aria-controls="site-navigation"
        onclick={() => menuOpen = !menuOpen}
      >
        {#if menuOpen}<span aria-hidden="true" class="menu-close-glyph">×</span>{:else}<span aria-hidden="true">—</span><span aria-hidden="true">—</span><span aria-hidden="true">—</span>{/if}
      </button>
    </div>

    <nav id="site-navigation" class="site-navigation">
      <ul>
        {#each sidebarNavigation as item}
          <li>
            <a
              href={localHref(item.href)}
              target={item.external ? '_blank' : undefined}
              rel={item.external ? 'noreferrer' : undefined}
              class={{ selected: isSelected(item.href) }}
              aria-current={isSelected(item.href) ? 'page' : undefined}
              title={item.href === '/search/' ? 'Search (/ or ⌘K)' : undefined}
              onclick={() => { menuOpen = false; }}
            >
              <span aria-hidden="true">{item.icon}</span><span>{item.label}</span>
            </a>
          </li>
        {/each}
      </ul>
    </nav>
  </aside>

  <main id="main-content" class="site-content">
    {#if headerNavItems.length}
      <nav class="site-header-navigation" aria-label="Header navigation">
        {#each headerNavItems as item}
          <a
            href={localHref(item.href)}
            target={item.external ? '_blank' : undefined}
            rel={item.external ? 'noreferrer' : undefined}
            class={{ selected: isSelected(item.href) }}
            aria-current={isSelected(item.href) ? 'page' : undefined}
          >{item.label}</a>
        {/each}
      </nav>
    {/if}
    {@render children()}
  </main>

  {#if showFooter}
    <footer class="site-footer">
      <small>
        <a class="site-footer-author" href={localHref('/settings/')}>{config.author}</a>
        © 2026{currentYear > 2026 ? `–${currentYear}` : ''}
      </small>
      <nav aria-label="Utility navigation">
        {#each footerEntries as item}
          <a href={localHref(item.route)}>{item.title}</a>
        {/each}
        {#each footerLinks as item}
          <a
            href={localHref(item.href)}
            target={item.external && item.href.startsWith('http') ? '_blank' : undefined}
            rel={item.external ? 'me noreferrer' : undefined}
          >{item.label}</a>
        {/each}
      </nav>
      <small>Published from Apple Notes with Memoire.</small>
    </footer>
  {/if}
</div>

{#if lightbox && currentLightboxImage}
  <div
    class="image-lightbox"
    role="dialog"
    aria-modal="true"
    aria-label="Image preview"
  >
    <div class="image-lightbox-backdrop" aria-hidden="true" onclick={closeImageLightbox}></div>
    <button
      bind:this={lightboxCloseButton}
      class="image-lightbox-close"
      type="button"
      aria-label="Close image preview"
      onclick={closeImageLightbox}
    >×</button>
    {#if hasMultipleLightboxImages}
      <button class="image-lightbox-nav previous" type="button" aria-label="Previous image" onclick={() => showLightboxImage(-1)}>‹</button>
      <button class="image-lightbox-nav next" type="button" aria-label="Next image" onclick={() => showLightboxImage(1)}>›</button>
    {/if}
    <img src={currentLightboxImage.src} alt={currentLightboxImage.alt} />
    {#if currentLightboxImage.caption || hasMultipleLightboxImages}
      <div class="image-lightbox-meta">
        {#if currentLightboxImage.caption}
          <span class="image-lightbox-caption">{currentLightboxImage.caption}</span>
        {/if}
        {#if hasMultipleLightboxImages}
          <span class="image-lightbox-count">{lightbox.index + 1} / {lightbox.images.length}</span>
        {/if}
      </div>
    {/if}
  </div>
{/if}
