<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { navigating, page } from '$app/state';
  import { prefetchSearchIndex } from '#lib/search.js';
  import '#themes/global.css';
  import { config } from '../../moire.config';

  let { data, children } = $props();
  let menuOpen = $state(false);
  let showLoadingBar = $state(false);
  type LightboxImage = { src: string; alt: string; caption: string };
  let lightbox = $state<{ images: LightboxImage[]; index: number } | null>(null);
  let lightboxLoading = $state(false);
  let lightboxError = $state(false);
  let lightboxZoomed = $state(false);
  let lightboxRetryKey = $state(0);
  let lightboxImg: HTMLImageElement | null = $state(null);
  let lightboxCloseButton: HTMLButtonElement | null = $state(null);
  let lastFocusedImageLink: HTMLAnchorElement | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  const copyTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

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
  const isStaticTextOrXml = (href: string) => /\.(?:xml|txt)(?:[?#]|$)/i.test(href);
  const faviconHref = $derived(
    config.logoEmoji
      ? 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">${config.logoEmoji}</text></svg>`)
      : `${base}/favicon.svg`
  );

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
    lightboxLoading = false;
    lightboxError = false;
    lightboxZoomed = false;
    lightboxRetryKey = 0;
  });

  $effect(() => {
    if (!navigating.to) {
      showLoadingBar = false;
      return;
    }
    const timer = setTimeout(() => {
      showLoadingBar = true;
    }, 150);
    return () => {
      clearTimeout(timer);
    };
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

  const preloadAdjacentLightboxImages = () => {
    if (!lightbox || lightbox.images.length < 2 || typeof Image === 'undefined') return;
    const total = lightbox.images.length;
    const indices = new Set([
      (lightbox.index - 1 + total) % total,
      (lightbox.index + 1) % total
    ]);
    for (const idx of indices) {
      if (idx === lightbox.index) continue;
      const neighbor = lightbox.images[idx];
      if (!neighbor?.src) continue;
      const preload = new Image();
      preload.src = neighbor.src;
    }
  };

  $effect(() => {
    currentLightboxImage?.src;
    lightboxRetryKey;
    if (lightbox && !lightboxError && lightboxImg?.complete && lightboxImg.naturalWidth > 0) {
      lightboxLoading = false;
      preloadAdjacentLightboxImages();
    }
  });

  const copyCodeText = async (button: HTMLButtonElement, text: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        textarea.remove();
      }
    }
    if (!ok) return;
    const prevTimer = copyTimers.get(button);
    if (prevTimer) clearTimeout(prevTimer);
    button.textContent = 'Copied';
    button.dataset.copied = 'true';
    const timer = setTimeout(() => {
      button.textContent = 'Copy';
      delete button.dataset.copied;
      copyTimers.delete(button);
    }, 1500);
    copyTimers.set(button, timer);
  };

  const openImageLightbox = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const copyButton = target.closest<HTMLButtonElement>('button.code-copy');
    if (copyButton && !copyButton.closest('.image-lightbox')) {
      const codeText = copyButton.closest('.code-block')?.querySelector('pre code')?.textContent ?? '';
      void copyCodeText(copyButton, codeText);
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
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
    lightboxLoading = true;
    lightboxError = false;
    lightboxZoomed = false;
    lightboxRetryKey = 0;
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
    lightboxLoading = false;
    lightboxError = false;
    lightboxZoomed = false;
    lightboxRetryKey = 0;
    const restore = lastFocusedImageLink;
    lastFocusedImageLink = null;
    void tick().then(() => restore?.focus());
  };

  const showLightboxImage = (direction: -1 | 1) => {
    if (!lightbox || lightbox.images.length < 2) return;
    lightbox.index = (lightbox.index + direction + lightbox.images.length) % lightbox.images.length;
    lightboxLoading = true;
    lightboxError = false;
    lightboxZoomed = false;
    lightboxRetryKey = 0;
  };

  const handleLightboxLoad = () => {
    lightboxLoading = false;
    lightboxError = false;
    preloadAdjacentLightboxImages();
  };

  const handleLightboxError = () => {
    lightboxLoading = false;
    lightboxError = true;
    lightboxZoomed = false;
  };

  const retryLightboxImage = () => {
    lightboxError = false;
    lightboxLoading = true;
    lightboxZoomed = false;
    lightboxRetryKey += 1;
  };

  const toggleLightboxZoom = () => {
    if (lightboxLoading || lightboxError) return;
    lightboxZoomed = !lightboxZoomed;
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
      else {
        prefetchSearchIndex(base);
        void goto(localHref('/search/'));
      }
      return;
    }
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (isSelected('/search/')) document.getElementById('site-search')?.focus();
      else {
        prefetchSearchIndex(base);
        void goto(localHref('/search/'));
      }
    }
  };

  const handleLightboxTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  };

  const handleLightboxTouchEnd = (event: TouchEvent) => {
    if (!lightbox || lightboxZoomed) return;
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
  <link rel="icon" href={faviconHref} />
</svelte:head>

<svelte:window
  onclick={openImageLightbox}
  onkeydown={handleGlobalKeydown}
  ontouchstart={handleLightboxTouchStart}
  ontouchend={handleLightboxTouchEnd}
/>

{#if showLoadingBar}
  <div class="site-loading-bar" aria-hidden="true"></div>
{/if}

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

    <nav id="site-navigation" class="site-navigation" data-sveltekit-preload-code="viewport">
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
              onmouseenter={item.href === '/search/' ? () => prefetchSearchIndex(base) : undefined}
              onfocus={item.href === '/search/' ? () => prefetchSearchIndex(base) : undefined}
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
      <nav class="site-header-navigation" aria-label="Header navigation" data-sveltekit-preload-code="viewport">
        {#each headerNavItems as item}
          <a
            href={localHref(item.href)}
            target={item.external ? '_blank' : undefined}
            rel={item.external ? 'noreferrer' : undefined}
            class={{ selected: isSelected(item.href) }}
            aria-current={isSelected(item.href) ? 'page' : undefined}
            onmouseenter={item.href === '/search/' ? () => prefetchSearchIndex(base) : undefined}
            onfocus={item.href === '/search/' ? () => prefetchSearchIndex(base) : undefined}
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
          <a
            href={localHref(item.route)}
            data-sveltekit-reload={isStaticTextOrXml(item.route) ? '' : undefined}
          >{item.title}</a>
        {/each}
        {#each footerLinks as item}
          <a
            href={localHref(item.href)}
            target={item.external && item.href.startsWith('http') ? '_blank' : undefined}
            rel={item.external ? 'me noreferrer' : undefined}
            data-sveltekit-reload={isStaticTextOrXml(item.href) ? '' : undefined}
          >{item.label}</a>
        {/each}
      </nav>
      <small>Published from Apple Notes with <a class="site-footer-credit" href="https://github.com/guoyingwei6/memoire" target="_blank" rel="noreferrer">Memoire</a>.</small>
    </footer>
  {/if}
</div>

{#if lightbox && currentLightboxImage}
  <div
    class={['image-lightbox', { 'is-zoomed': lightboxZoomed }]}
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
    {#key `${currentLightboxImage.src}:${lightboxRetryKey}`}
      {#if lightboxError}
        <div class="image-lightbox-error" role="alert">
          <p>Failed to load image</p>
          <button type="button" class="image-lightbox-retry" onclick={retryLightboxImage}>Retry</button>
        </div>
      {:else}
        <button
          type="button"
          class={['image-lightbox-zoom', { 'is-zoomed': lightboxZoomed }]}
          aria-label={lightboxZoomed ? 'Zoom out image' : 'Zoom in image'}
          onclick={toggleLightboxZoom}
        >
          <img
            bind:this={lightboxImg}
            src={currentLightboxImage.src}
            alt={currentLightboxImage.alt}
            class={{ 'is-loading': lightboxLoading, 'is-zoomed': lightboxZoomed }}
            onload={handleLightboxLoad}
            onerror={handleLightboxError}
          />
        </button>
        {#if lightboxLoading}
          <div class="image-lightbox-status" role="status" aria-live="polite">Loading…</div>
        {/if}
      {/if}
    {/key}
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
