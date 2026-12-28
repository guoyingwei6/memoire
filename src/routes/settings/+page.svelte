<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount } from 'svelte';

  type PaletteColors = {
    background: string;
    text: string;
    secondary: string;
    link: string;
  };

  type PalettePreset = {
    id: string;
    label: string;
    note: string;
    colors: PaletteColors;
  };

  const DEFAULT_PALETTE: PaletteColors = {
    background: '#fffef2',
    text: '#000000',
    secondary: '#555555',
    link: '#DDA832'
  };

  const PALETTE_PRESETS: PalettePreset[] = [
    {
      id: 'warm-amber',
      label: 'Warm Paper · Amber',
      note: 'Default',
      colors: { background: '#fffef2', text: '#000000', secondary: '#555555', link: '#DDA832' }
    },
    {
      id: 'warm-crimson',
      label: 'Warm Paper · Crimson',
      note: 'Classic Moire',
      colors: { background: '#fffef2', text: '#000000', secondary: '#555555', link: '#fa2f41' }
    },
    {
      id: 'montaigne-blue',
      label: 'Montaigne · Pure Blue',
      note: 'montaigne.io',
      colors: { background: '#ffffff', text: '#000000', secondary: '#555555', link: '#1F64CC' }
    },
    {
      id: 'paper-pine',
      label: 'Xuan Paper · Pine',
      note: 'Botanical',
      colors: { background: '#f6f5ef', text: '#1b211d', secondary: '#5a645e', link: '#2d6a4f' }
    },
    {
      id: 'dark-ink',
      label: 'Night · Warm Ink',
      note: 'Dark',
      colors: { background: '#151514', text: '#eae7df', secondary: '#9c998f', link: '#e0ad45' }
    }
  ];

  const validHexRegex = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;
  const hexPattern = '#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})';

  const isValidHex = (value: string) => validHexRegex.test(value.trim());

  const normalizeHex6 = (value: string): string | null => {
    const trimmed = value.trim();
    if (!validHexRegex.test(trimmed)) return null;
    const hex = trimmed.slice(1).toLowerCase();
    if (hex.length === 3 || hex.length === 4) {
      return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
    }
    if (hex.length === 6 || hex.length === 8) {
      return `#${hex.slice(0, 6)}`;
    }
    return null;
  };

  const toPickerHex = (value: string, fallback: string) =>
    normalizeHex6(value) ?? normalizeHex6(fallback) ?? '#000000';

  const normalizeHexWithAlpha = (value: string): string | null => {
    const trimmed = value.trim();
    if (!validHexRegex.test(trimmed)) return null;
    const hex = trimmed.slice(1).toLowerCase();
    if (hex.length === 3) {
      return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}ff`;
    }
    if (hex.length === 4) {
      return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
    }
    if (hex.length === 6) {
      return `#${hex}ff`;
    }
    if (hex.length === 8) {
      return `#${hex}`;
    }
    return null;
  };

  const relativeLuminance = (value: string): number | null => {
    const normalized = normalizeHexWithAlpha(value);
    if (!normalized) return null;
    const alpha = parseInt(normalized.slice(7, 9), 16) / 255;
    if (alpha < 0.85) return null;
    const toLinear = (channel: number) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    const r = toLinear(parseInt(normalized.slice(1, 3), 16));
    const g = toLinear(parseInt(normalized.slice(3, 5), 16));
    const b = toLinear(parseInt(normalized.slice(5, 7), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  let { data } = $props();

  const settings = $derived(data.inspection.defaults);
  const base = resolve('').slice(0, -1);
  const saveEndpoint = `${base}/api/settings`;
  const loginEndpoint = `${base}/api/settings/login`;
  const sessionEndpoint = `${base}/api/settings/session`;

  let authState = $state<'checking' | 'login' | 'authenticated' | 'unavailable'>('checking');
  let loginStatus = $state<'idle' | 'checking' | 'submitting' | 'error'>('idle');
  let loginMessage = $state('');
  let status = $state<'idle' | 'saving' | 'success' | 'error'>('idle');
  let message = $state('');
  let formDirty = $state(false);
  let editVersion = 0;
  const markDirty = () => {
    editVersion += 1;
    formDirty = true;
  };

  let bgColor = $state(DEFAULT_PALETTE.background);
  let textColor = $state(DEFAULT_PALETTE.text);
  let secondaryColor = $state(DEFAULT_PALETTE.secondary);
  let linkColor = $state(DEFAULT_PALETTE.link);

  const matchesPalette = (palette: PaletteColors) => {
    const bg = normalizeHexWithAlpha(bgColor);
    const text = normalizeHexWithAlpha(textColor);
    const secondary = normalizeHexWithAlpha(secondaryColor);
    const link = normalizeHexWithAlpha(linkColor);
    return (
      bg !== null && bg === normalizeHexWithAlpha(palette.background) &&
      text !== null && text === normalizeHexWithAlpha(palette.text) &&
      secondary !== null && secondary === normalizeHexWithAlpha(palette.secondary) &&
      link !== null && link === normalizeHexWithAlpha(palette.link)
    );
  };

  const activePresetId = $derived(
    PALETTE_PRESETS.find((preset) => matchesPalette(preset.colors))?.id ?? 'custom'
  );
  const isDefaultPalette = $derived(matchesPalette(DEFAULT_PALETTE));
  const contrastRatio = $derived.by(() => {
    const fg = relativeLuminance(textColor);
    const bg = relativeLuminance(bgColor);
    if (fg === null || bg === null) return null;
    const [lighter, darker] = fg >= bg ? [fg, bg] : [bg, fg];
    return (lighter + 0.05) / (darker + 0.05);
  });

  const applyPreset = (preset: PalettePreset) => {
    bgColor = preset.colors.background;
    textColor = preset.colors.text;
    secondaryColor = preset.colors.secondary;
    linkColor = preset.colors.link;
    markDirty();
  };

  const resetDefaultColors = () => {
    bgColor = DEFAULT_PALETTE.background;
    textColor = DEFAULT_PALETTE.text;
    secondaryColor = DEFAULT_PALETTE.secondary;
    linkColor = DEFAULT_PALETTE.link;
    markDirty();
  };

  type StyleSnapshot = {
    element: HTMLElement;
    values: Array<{ prop: string; value: string; priority: string }>;
  };

  const PREVIEW_COLOR_PROPS = ['--page-bg', '--text', '--secondary', '--accent'] as const;
  let previewSnapshots: StyleSnapshot[] = [];
  let previewActive = false;

  $effect(() => {
    if (typeof document === 'undefined' || authState !== 'authenticated') return;

    const root = document.documentElement;
    const frame = document.querySelector<HTMLElement>('.site-frame');
    const targets = frame ? [root, frame] : [root];

    previewSnapshots = targets.map((element) => {
      const props = element === root ? [...PREVIEW_COLOR_PROPS, 'color-scheme'] : [...PREVIEW_COLOR_PROPS];
      return {
        element,
        values: props.map((prop) => ({
          prop,
          value: element.style.getPropertyValue(prop),
          priority: element.style.getPropertyPriority(prop)
        }))
      };
    });
    previewActive = true;

    return () => {
      for (const { element, values } of previewSnapshots) {
        for (const { prop, value, priority } of values) {
          if (value) {
            element.style.setProperty(prop, value, priority);
          } else {
            element.style.removeProperty(prop);
          }
        }
      }
      previewSnapshots = [];
      previewActive = false;
    };
  });

  $effect(() => {
    if (typeof document === 'undefined' || authState !== 'authenticated' || !previewActive) return;

    const trimmedBg = bgColor.trim();
    const entries: Array<[string, string]> = [
      ['--page-bg', trimmedBg],
      ['--text', textColor.trim()],
      ['--secondary', secondaryColor.trim()],
      ['--accent', linkColor.trim()]
    ];

    for (const [prop, rawValue] of entries) {
      if (!isValidHex(rawValue)) continue;
      for (const { element } of previewSnapshots) {
        element.style.setProperty(prop, rawValue);
      }
    }

    if (isValidHex(trimmedBg)) {
      const luminance = relativeLuminance(trimmedBg);
      if (luminance !== null) {
        document.documentElement.style.setProperty('color-scheme', luminance < 0.35 ? 'dark' : 'light');
      }
    }
  });

  $effect(() => {
    if (status !== 'success' || !message) return;
    const timer = setTimeout(() => {
      status = 'idle';
      message = '';
    }, 5000);
    return () => clearTimeout(timer);
  });

  const isJsonResponse = (res: Response) =>
    /^application\/json\b/i.test((res.headers.get('content-type') || '').trim());

  const applyResultQuery = () => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('saved') === '1') {
      status = 'success';
      message = 'Saved. Redeploying…';
    } else if (params.has('error')) {
      status = 'error';
      message = params.get('error') || 'Save failed.';
    }
  };

  onMount(async () => {
    bgColor = settings.colors.background;
    textColor = settings.colors.text;
    secondaryColor = settings.colors.secondary;
    linkColor = settings.colors.link;

    const params = new URLSearchParams(window.location.search);
    loginMessage = params.get('loginError') || '';
    loginStatus = 'checking';

    try {
      const response = await fetch(sessionEndpoint, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin'
      });
      if (response.status === 404 || response.status === 405 || !isJsonResponse(response)) {
        authState = 'unavailable';
        loginStatus = 'idle';
        return;
      }
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.authenticated) {
        authState = 'authenticated';
        loginStatus = 'idle';
        loginMessage = '';
        applyResultQuery();
        return;
      }
      authState = 'login';
      loginStatus = loginMessage ? 'error' : 'idle';
      if (!loginMessage && response.status >= 500) {
        loginStatus = 'error';
        loginMessage = result.error || 'Settings login is unavailable.';
      } else if (!loginMessage && params.has('error')) {
        loginStatus = 'error';
        loginMessage = params.get('error') || 'Sign in again.';
      }
    } catch {
      authState = 'login';
      loginStatus = 'error';
      loginMessage = 'Unable to check the settings session.';
    }
  });

  const handleLogin = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;

    loginStatus = 'submitting';
    loginMessage = '';

    try {
      const response = await fetch(loginEndpoint, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new FormData(form),
        credentials: 'same-origin'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.authenticated) {
        throw new Error(result.error || 'Unable to sign in.');
      }
      form.reset();
      authState = 'authenticated';
      loginStatus = 'idle';
      status = 'idle';
      message = '';
    } catch (error) {
      loginStatus = 'error';
      loginMessage = error instanceof Error ? error.message : 'Unable to sign in.';
    }
  };

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;

    status = 'saving';
    message = 'Saving settings…';
    const submittedVersion = editVersion;

    try {
      const response = await fetch(saveEndpoint, {
        method: 'POST',
        body: new FormData(form)
      });
      const isJson = isJsonResponse(response);
      const result = isJson ? await response.json().catch(() => null) : null;
      if (response.status === 401) {
        authState = 'login';
        loginStatus = 'error';
        loginMessage = result?.error || 'Your settings session has expired. Sign in again.';
        status = 'idle';
        message = '';
        return;
      }
      if (!response.ok || !result || (!result.commit && !result.message)) {
        throw new Error(
          result?.error ||
          (isJson
            ? `Save failed with HTTP ${response.status}`
            : 'Settings API returned an unexpected non-JSON response. Online saving requires Cloudflare Pages Worker.')
        );
      }
      status = 'success';
      message = result.message || 'Saved. Redeploying…';
      if (editVersion === submittedVersion) formDirty = false;
    } catch (error) {
      status = 'error';
      message = error instanceof Error ? error.message : 'Save failed.';
    }
  };
</script>

<svelte:head>
  <title>Settings | {data.config.title}</title>
  <meta name="robots" content="noindex" />
  <meta name="description" content={`Editable site settings for ${data.config.title}`} />
</svelte:head>

<article class="settings-page">
  <h1>Settings</h1>
  {#if authState === 'checking'}
    <section class="settings-checking" aria-live="polite">
      <p class="settings-note">Checking settings availability…</p>
    </section>
  {:else if authState === 'unavailable'}
    <section class="settings-unavailable" aria-labelledby="settings-unavailable-title">
      <h2 id="settings-unavailable-title">Settings editor unavailable on this host</h2>
      <p class="settings-note">
        Editing at <code>/settings/</code> requires Cloudflare Pages with <code>_worker.js</code>
        and the <code>GITHUB_REPOSITORY</code>, <code>GITHUB_TOKEN</code>, and
        <code>SETTINGS_PASSWORD</code> environment variables configured.
      </p>
      <p class="settings-help">
        On static hosts such as GitHub Pages, edit <code>site.config.json</code> directly and rebuild the site.
      </p>
    </section>
  {:else if authState === 'login'}
    <section class="settings-login" aria-labelledby="settings-login-title">
      <h2 id="settings-login-title">Admin sign in</h2>
      <form method="post" action={loginEndpoint} onsubmit={handleLogin}>
        <label>
          Admin password
          <input
            name="settingsPassword"
            type="password"
            autocomplete="current-password"
            required
          />
        </label>
        {#if loginMessage}
          <p class="settings-login-error" role="alert">{loginMessage}</p>
        {/if}
        <button type="submit" disabled={loginStatus === 'submitting' || loginStatus === 'checking'}>
          {loginStatus === 'submitting' || loginStatus === 'checking' ? 'Checking…' : 'Continue'}
        </button>
      </form>
      <p class="settings-help">Your password is checked securely and is not stored in this browser.</p>
    </section>
  {:else}
    {#if message}
      <div
        class={['settings-toast', { success: status === 'success', error: status === 'error' }]}
        role={status === 'error' ? 'alert' : 'status'}
      >
        <span>{message}</span>
        {#if status !== 'saving'}
          <button
            type="button"
            class="settings-toast-close"
            aria-label="Dismiss notification"
            onclick={() => {
              status = 'idle';
              message = '';
            }}
          >×</button>
        {/if}
      </div>
    {/if}
    <p class="settings-note">
      Site-level settings are committed to <code>site.config.json</code> on the <code>main</code> branch;
      Cloudflare Pages deploys the updated site automatically after commit.
      Apple Notes index tables remain responsible for navigation and content structure.
    </p>

    <form
      class="settings-form"
      method="post"
      action={saveEndpoint}
      onsubmit={handleSubmit}
      oninput={markDirty}
      onchange={markDirty}
    >
      <section>
        <h2>General Settings</h2>
        <div class="settings-fields-grid">
          <label>
            Site title
            <input name="site.title" value={settings.site.title} required />
          </label>
          <label>
            Site author
            <input name="site.author" value={settings.site.author} required />
          </label>
          <label class="settings-field-full">
            Site description
            <input name="site.description" value={settings.site.description} required />
          </label>
          <label class="settings-field-full">
            Site domain
            <input name="site.domain" value={settings.site.domain} type="url" required />
          </label>
          <label>
            Emoji as a logo
            <input name="site.logoEmoji" value={settings.site.logoEmoji} required />
          </label>
          <label>
            Site language
            <input
              name="site.lang"
              value={settings.site.lang || 'en'}
              placeholder="en or zh-CN"
            />
          </label>
        </div>
        <label class="checkbox-row">
          <input name="site.rtl" type="checkbox" checked={settings.site.rtl} />
          Right-to-left text
        </label>
      </section>

      <section>
        <h2>Social Settings</h2>
        <div class="settings-fields-grid">
          <label>
            Twitter username
            <input
              name="social.twitter"
              value={settings.social.twitter.replace('https://twitter.com/', '')}
              placeholder="username"
            />
          </label>
          <label>
            Instagram username
            <input
              name="social.instagram"
              value={settings.social.instagram.replace('https://instagram.com/', '')}
              placeholder="username"
            />
          </label>
          <label>
            GitHub username
            <input
              name="social.github"
              value={settings.social.github.replace('https://github.com/', '')}
              placeholder="username"
            />
          </label>
          <label>
            YouTube link
            <input
              name="social.youtube"
              value={settings.social.youtube}
              type="url"
              placeholder="https://youtube.com/@channel"
            />
          </label>
          <label>
            Mastodon link
            <input
              name="social.mastodon"
              value={settings.social.mastodon}
              type="url"
              placeholder="https://instance.social/@handle"
            />
          </label>
          <label>
            Public email
            <input
              name="social.email"
              value={settings.social.email}
              type="email"
              placeholder="name@example.com"
            />
          </label>
        </div>
      </section>

      <section>
        <div class="settings-section-head">
          <h2>Customization Settings</h2>
          {#if !isDefaultPalette}
            <button type="button" class="settings-reset-link" onclick={resetDefaultColors}>
              Reset to default
            </button>
          {/if}
        </div>

        <div class="palette-presets" role="radiogroup" aria-label="Color palette presets">
          {#each PALETTE_PRESETS as preset (preset.id)}
            <label class={['palette-option', { selected: activePresetId === preset.id }]}>
              <input
                type="radio"
                name="palettePreset"
                value={preset.id}
                checked={activePresetId === preset.id}
                onchange={() => applyPreset(preset)}
              />
              <span class="palette-swatches" aria-hidden="true">
                <span style:background={preset.colors.background}></span>
                <span style:background={preset.colors.text}></span>
                <span style:background={preset.colors.secondary}></span>
                <span style:background={preset.colors.link}></span>
              </span>
              <span class="palette-meta">
                <strong>{preset.label}</strong>
                <small>{preset.note}</small>
              </span>
            </label>
          {/each}
        </div>

        <div class="settings-fields-grid">
          <div class="settings-color-field">
            <label for="color-bg">Background color</label>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker-swatch"
                value={toPickerHex(bgColor, DEFAULT_PALETTE.background)}
                oninput={(e) => (bgColor = e.currentTarget.value)}
                aria-label="Pick background color"
              />
              <input
                id="color-bg"
                name="colors.background"
                bind:value={bgColor}
                pattern={hexPattern}
                autocomplete="off"
                spellcheck="false"
                required
              />
            </div>
          </div>
          <div class="settings-color-field">
            <label for="color-text">Text color</label>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker-swatch"
                value={toPickerHex(textColor, DEFAULT_PALETTE.text)}
                oninput={(e) => (textColor = e.currentTarget.value)}
                aria-label="Pick text color"
              />
              <input
                id="color-text"
                name="colors.text"
                bind:value={textColor}
                pattern={hexPattern}
                autocomplete="off"
                spellcheck="false"
                required
              />
            </div>
          </div>
          <div class="settings-color-field">
            <label for="color-secondary">Secondary text color</label>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker-swatch"
                value={toPickerHex(secondaryColor, DEFAULT_PALETTE.secondary)}
                oninput={(e) => (secondaryColor = e.currentTarget.value)}
                aria-label="Pick secondary text color"
              />
              <input
                id="color-secondary"
                name="colors.secondary"
                bind:value={secondaryColor}
                pattern={hexPattern}
                autocomplete="off"
                spellcheck="false"
                required
              />
            </div>
          </div>
          <div class="settings-color-field">
            <label for="color-link">Link color</label>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker-swatch"
                value={toPickerHex(linkColor, DEFAULT_PALETTE.link)}
                oninput={(e) => (linkColor = e.currentTarget.value)}
                aria-label="Pick link color"
              />
              <input
                id="color-link"
                name="colors.link"
                bind:value={linkColor}
                pattern={hexPattern}
                autocomplete="off"
                spellcheck="false"
                required
              />
            </div>
          </div>
        </div>

        <div class="settings-live-preview" aria-label="Live palette preview">
          <p class="preview-title">Sample heading</p>
          <p class="preview-meta">2026-12-27 · Preview only — save to commit to site.config.json</p>
          <p class="preview-body">
            Reading preview with <code class="preview-code">inline code</code> and
            <a class="preview-link" href="#preview" onclick={(e) => e.preventDefault()}>accented links</a>.
          </p>
          <blockquote class="preview-quote">Changes apply across the whole site after Cloudflare Pages rebuilds.</blockquote>
        </div>
        {#if contrastRatio !== null && contrastRatio < 4.5}
          <p class="settings-help" role="status">
            Text contrast ratio is {contrastRatio.toFixed(1)}:1 (WCAG AA recommends at least 4.5:1 for body text).
          </p>
        {/if}
      </section>

      <section>
        <h2>Navigation &amp; note display</h2>
        <input type="hidden" name="features.usePositiveToggles" value="1" />
        <div class="settings-toggles">
          <label class="checkbox-row">
            <input name="features.qrCode" type="checkbox" checked={settings.features.qrCode} />
            Show QR code link
          </label>
          <label class="checkbox-row">
            <input name="features.tags" type="checkbox" checked={settings.features.tags} />
            Show tags link
          </label>
          <label class="checkbox-row">
            <input name="features.archive" type="checkbox" checked={settings.features.archive} />
            Show archive link
          </label>
          <label class="checkbox-row">
            <input name="features.folderName" type="checkbox" checked={settings.features.folderName} />
            Show folder name on the notes page
          </label>
          <label class="checkbox-row">
            <input name="features.previousNext" type="checkbox" checked={settings.features.previousNext} />
            Show previous and next links on each note's page
          </label>
          <label class="checkbox-row">
            <input name="features.footer" type="checkbox" checked={settings.features.footer} />
            Show footer on each note's page
          </label>
          <label class="checkbox-row">
            <input name="features.metadata" type="checkbox" checked={settings.features.metadata} />
            Show metadata on each note's page
          </label>
        </div>
      </section>

      <div class="settings-actions">
        <button type="submit" disabled={status === 'saving'}>
          {status === 'saving' ? 'Saving…' : 'Save settings'}
        </button>
        {#if status === 'saving'}
          <span class="settings-help">Committing changes to site.config.json…</span>
        {:else if formDirty}
          <span class="settings-help">Unsaved changes</span>
        {:else if activePresetId === 'custom'}
          <span class="settings-help">Using a custom palette</span>
        {/if}
      </div>
    </form>
  {/if}
</article>
