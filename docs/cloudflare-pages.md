<p align="center">
  <strong>English</strong> · <a href="./cloudflare-pages.zh-CN.md">简体中文</a>
</p>

# Cloudflare Pages deployment

The default `Memoire-Sync` Shortcut (iPhone/Mac) and the optional macOS Apple
Notes exporter both push only `notes-export/**` to `main` in your repository
(`<your-username>/memoire`).

| Repository | Branch | Public URL |
| --- | --- | --- |
| `<your-username>/memoire` | `main` | `https://example.com` (your custom or Pages domain) |

## Cloudflare Pages settings

Use these settings for your Memoire site:

- Production branch: `main`
- Build command: `pnpm verify`
- Build output directory: `build`
- Root directory: repository root
- Node.js version: `22` (`.node-version` is set to `22` for automatic detection; `package.json` requires `engines.node` `^22.17.0 || >=24`)
- `VITE_SITE_URL`: not required; site domain is controlled by `/settings/` and `site.config.json`
- `BASE_PATH`: unset (for custom domains or root Pages sites)
- `GITHUB_TOKEN`: fine-grained GitHub token with `Contents: Read and write`
- `SETTINGS_PASSWORD`: admin password required to sign in to `/settings/`
- `GITHUB_REPOSITORY`: **required** for `/settings/`, set to `<your-username>/memoire` (there is no default fallback repository in `static/_worker.js`; omitting it returns HTTP `501` `Missing GITHUB_REPOSITORY.`)
- `GITHUB_BRANCH`: `main` (default)

`GITHUB_TOKEN` and `SETTINGS_PASSWORD` are Cloudflare server-only environment
variables. Do not commit them to the repository, frontend code or URLs. The
settings API writes only `site.config.json` on the configured branch.

`pnpm verify` runs tests and type checks before the build. Both `precheck` and
`prebuild` execute `pnpm run notes:prepare`:

```sh
node scripts/notes/build-content-from-export.mjs --in notes-export/public-notes.json --content content --clean true && node scripts/images/generate-responsive-media.mjs --content content
```

That means Cloudflare regenerates `content/**` and responsive WebP derivatives
from the committed `notes-export/public-notes.json` snapshot before SvelteKit
builds the static site.

## Deployment boundary

Cloudflare Pages listens directly to `main` in `<your-username>/memoire`; a
successful push starts a new Cloudflare build. `.github/workflows/verify.yml`
runs `pnpm verify` on pushes and pull requests without deploying.

### Optional GitHub Pages workflow

`.github/workflows/pages.yml` provides an optional static deployment to GitHub
Pages for **public** repositories without password-locked notes or `_` drafts
(note that GitHub Pages does not run `static/_worker.js`, so `/settings/` is
unavailable there). To enable it on your repository created from the template,
set the repository variable `ENABLE_GITHUB_PAGES=true`. On each push to `main`
(or manual `workflow_dispatch`), the workflow sets `site.domain` and `BASE_PATH`
automatically for project or user Pages sites in the CI working copy, runs
`pnpm verify`, and publishes `build/`.

## Browser cache policy

Both `static/_headers` and the Advanced Mode Worker (`static/_worker.js`) apply
this header to `/_app/immutable/*` (for successful responses in the Worker):

```text
Cache-Control: public, max-age=31536000, immutable
```

SvelteKit gives those build assets, including CSS, JavaScript and bundled
media, content-hashed names, so a new deployment receives new URLs. HTML,
settings API responses and non-fingerprinted assets keep their normal
Cloudflare policy and are not cached for one year.

## Build verification & static performance

- **Verification pipeline (`pnpm verify`)**: runs
  `pnpm test && pnpm check && pnpm run build && pnpm test:build`, covering unit
  tests, `svelte-check`, static site generation and build-output assertions.
- **25 MiB asset limit**: `scripts/test-build-output.js` fails the build if any
  file in `build/` exceeds Cloudflare Pages' `25 MiB` (`25 * 1024 * 1024` bytes)
  single-file limit.
- **Untracked build-time `content/`**: `content/` is listed in `.gitignore` and
  rebuilt cleanly on every run from `notes-export/public-notes.json`, keeping
  generated Markdown, WebP outputs and reconciliation reports out of Git.
- **Selective Worker routing (`static/_routes.json`)**: routes only
  `/api/settings*` to the Pages Worker. Prerendered HTML, feeds, sitemap, media
  and static assets are served directly from the Cloudflare CDN edge.
- **Immutable asset headers (`static/_headers`)**: serves fingerprinted
  `/_app/immutable/*` bundles with a one-year `immutable` cache lifetime.
- **Cached responsive WebP media**: `scripts/images/generate-responsive-media.mjs`
  filters candidate widths (`640`, `960`, `1280`, `1920` px) to those smaller
  than `originalWidth` (falling back to `[originalWidth]` for smaller images)
  and emits WebP derivatives using `.meta.json` caches under
  `node_modules/.cache/imagetools/moire-responsive-media-v1` (overridable via
  `MOIRE_MEDIA_CACHE_DIR`). `src/lib/server/content.ts` excludes raw raster
  originals in `/content/media/*.{avif,heic,heif,jpeg,jpg,png,webp}` and
  `/content/responsive-media/**` from direct copying so `build/` ships WebP
  derivatives without original raster photos; `scripts/test-build-output.js`
  explicitly asserts zero `.heic`/`.heif` outputs in `build/`.
- **Client hover preload**: `src/app.html` sets
  `data-sveltekit-preload-data="hover"` on `<body>` for faster internal link
  navigation.
- **`inert` image lightbox**: opening an article image marks
  `<main class="site-frame">` as `inert`, locks scroll, supports `Escape`,
  `ArrowLeft`, `ArrowRight` and swipe navigation, and restores focus to the
  triggering link when closed.

## Web settings (`/settings/`)

`/settings/` is an editable site settings page. It saves only
`site.config.json` on the configured branch through the Cloudflare Pages
Function at `/api/settings`.

Saving requires `GITHUB_REPOSITORY`, `GITHUB_TOKEN` and the admin password
stored in Cloudflare as `SETTINGS_PASSWORD`. After a successful sign-in, the
Worker creates an eight-hour HMAC-signed `HttpOnly`, `Secure`, `SameSite=Strict`
cookie (`memoire_settings_session`). The configured password is not stored in
the browser, `site.config.json`, or the static site bundle. Saves use the signed
session and do not ask for the password again until it expires.

The web form controls site-level settings:

- title, author, description, domain, logo emoji and right-to-left text;
- Twitter, Instagram, GitHub, YouTube, Mastodon and public email;
- background, text, secondary text and link colors;
- QR, Tags, Archive, folder-name, previous/next, footer and metadata display.

### Color presets and live preview

`/settings/` includes five built-in Montaigne/Memoire color presets:

| Preset | Note | Background | Text | Secondary | Link |
| --- | --- | --- | --- | --- | --- |
| `Warm Paper · Amber` | Default | `#fffef2` | `#000000` | `#555555` | `#DDA832` |
| `Warm Paper · Crimson` | Classic Moire | `#fffef2` | `#000000` | `#555555` | `#fa2f41` |
| `Montaigne · Pure Blue` | `montaigne.io` | `#ffffff` | `#000000` | `#555555` | `#1F64CC` |
| `Xuan Paper · Pine` | Botanical | `#f6f5ef` | `#1b211d` | `#5a645e` | `#2d6a4f` |
| `Night · Warm Ink` | Dark | `#151514` | `#eae7df` | `#9c998f` | `#e0ad45` |

- **One-click reset**: when the current palette differs from
  `Warm Paper · Amber`, a **Reset to default** button restores the default four
  colors.
- **Paired color controls**: each channel pairs a native `<input type="color">`
  swatch with a Hex text input accepting 3-, 4-, 6- or 8-digit hex values.
- **Live preview with adaptive `color-scheme`**: editing colors immediately
  updates `--page-bg`, `--text`, `--secondary` and `--accent` on the settings
  page. When background relative luminance falls below `0.35`, root
  `color-scheme` switches to `dark` (otherwise `light`) so native checkboxes
  and scrollbars adapt to dark palettes.

### Boundary with `Memoire-Sync`

Apple Notes `index` remains responsible for navigation and content structure.
`Memoire-Sync` writes only `notes-export/**` (and removes orphaned
`notes-export/media/**` tracked in the previous snapshot), while `/settings/`
writes only `site.config.json`, so there is zero file overlap between the two
paths. When using the optional macOS publish script
(`scripts/notes/publish-macos-notes.mjs`), it commits `notes-export/**` locally
and then runs `git pull --rebase origin main` before pushing (including when
retrying unpushed export commits) so settings commits made from the website do
not conflict with later snapshot pushes.
