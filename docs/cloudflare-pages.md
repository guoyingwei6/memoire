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

`pnpm verify` executes `pnpm run notes:prepare` **once**, followed by tests,
type checks, build, and build-output assertions:

```sh
pnpm run notes:prepare && pnpm test && pnpm run check:only && pnpm run build:only && pnpm test:build
```

Running `pnpm check` or `pnpm run build` standalone still invokes
`pnpm run notes:prepare` via `precheck` / `prebuild`. `notes:prepare` runs:

```sh
node scripts/notes/build-content-from-export.mjs --in notes-export/public-notes.json --content content --clean true && node scripts/images/generate-responsive-media.mjs --content content
```

That means Cloudflare regenerates `content/**` and responsive WebP derivatives
from the committed `notes-export/public-notes.json` snapshot once before
SvelteKit builds the static site.

Both `.github/workflows/verify.yml` and `.github/workflows/pages.yml` pass
`MEMOIRE_REPO_PRIVATE: ${{ github.event.repository.private }}` to `pnpm verify`
and cache `.cache/moire-responsive-media` via `actions/cache@v6`
(`MOIRE_MEDIA_CACHE_DIR`). When `MEMOIRE_REPO_PRIVATE=false` (Public
repository), `scripts/notes/build-content-from-export.mjs` aborts the build if
any active note contains password or lock settings. Private repositories using
shared `locked: yes` notes (`MOIRE_NOTES_PASSWORD`) should add
`MOIRE_NOTES_PASSWORD` to GitHub repository Actions secrets so both
`.github/workflows/verify.yml` and `.github/workflows/pages.yml` pass in CI.

## Deployment boundary

Cloudflare Pages listens directly to `main` in `<your-username>/memoire`; a
successful push starts a new Cloudflare build. `.github/workflows/verify.yml`
runs `pnpm verify` on pushes and pull requests without deploying.

### Optional GitHub Pages workflow

`.github/workflows/pages.yml` provides an optional static deployment to GitHub
Pages for **public** repositories without password-locked notes or `_` drafts
(note that GitHub Pages does not run `static/_worker.js`, so `/settings/` opens
in read-only interactive preview mode with live theme preview, one-click
`Copy site.config.json`, and `Download site.config.json`):

1. Open `Settings -> Pages -> Build and deployment -> Source: GitHub Actions`.
2. Open `Settings -> Secrets and variables -> Actions -> Variables` and add
   `ENABLE_GITHUB_PAGES=true`.
3. Open `Actions -> Deploy GitHub Pages` and click `Run workflow` once (or push
   a commit to `main`).
4. On GitHub Pages, `/settings/` opens in read-only interactive preview mode
   (test presets/colors live and copy or download `site.config.json` to commit
   in Git; direct browser saving requires Cloudflare Pages).

On each push to `main` (or manual `workflow_dispatch`), the workflow sets
`site.domain` and `BASE_PATH` automatically for project or user Pages sites in
the CI working copy, runs `pnpm verify` with `MEMOIRE_REPO_PRIVATE` and
`MOIRE_NOTES_PASSWORD`, and publishes `build/`.

## Browser cache & security headers

Both `static/_headers` and the Advanced Mode Worker (`static/_worker.js`) apply
baseline security headers:

```text
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
```

`static/_headers` also removes `! Access-Control-Allow-Origin` by default under
`/*`, sets a Content Security Policy (`Content-Security-Policy` allowing `'self'`,
inline styles/scripts required by SvelteKit/SSR theming, `data:`/`https:` images
and media, and YouTube, Spotify, Apple Music, Apple Podcasts, and Apple TV embed
frames), grants `Access-Control-Allow-Origin: *` on `/feed.xml`, `/rss.xml`,
`/*/feed.xml`, and `/*/rss.xml`, and configures `stale-while-revalidate` caching
for feeds (`900s`), `/search.json` (`300s`), `/sitemap.xml` and `/robots.txt`
(`3600s`), and `/favicon.svg` / `/icon.svg` (`86400s`). Under
`/media/attachments/*`, framing is relaxed to `X-Frame-Options: SAMEORIGIN`
(`object-src 'self'; frame-ancestors 'self'`) so inline PDF attachment previews
render while external framing remains blocked.

They also apply this cache header to `/_app/immutable/*` (for successful
responses in the Worker):

```text
Cache-Control: public, max-age=31536000, immutable
```

SvelteKit gives those build assets, including CSS, JavaScript and bundled
media, content-hashed names, so a new deployment receives new URLs. HTML,
settings API responses and non-fingerprinted assets keep their normal
Cloudflare policy and are not cached for one year.

## Build verification & static performance

- **Verification pipeline (`pnpm verify`)**: runs `notes:prepare` once, then
  `pnpm test`, `pnpm run check:only`, `pnpm run build:only`, and
  `pnpm test:build`. `scripts/test-build-output.js` verifies `search.json`,
  checks `_headers` for security, CSP, and RSS CORS rules, confirms
  `sitemap.xml` excludes `/search/`, verifies no orphaned demo assets remain in
  `build/`, and checks `og:image` meta tags for valid `https://` URLs without
  duplicate `BASE_PATH`.
- **On-demand `/search.json`**: `/search/` renders `<meta name="robots" content="noindex" />`
  (excluded from `sitemap.xml`) and fetches `/search.json` on demand rather than
  embedding the entire index in the page HTML.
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
  `/_app/immutable/*` bundles with a one-year `immutable` cache lifetime and
  baseline security, CSP, RSS CORS, and SWR cache headers.
- **Cached responsive WebP media**: `scripts/images/generate-responsive-media.mjs`
  (`CACHE_VERSION = 3`) filters candidate widths (`640`, `960`, `1280`, `1920`
  px) to those `<= originalWidth` (emitting `1920w` WebP for `1920px` exported
  photos, recording `.gif` dimensions without static WebP conversion, and
  skipping unreferenced media when `.md` files exist) using `.meta.json` caches
  under `node_modules/.cache/imagetools/moire-responsive-media-v1` (overridable
  via `MOIRE_MEDIA_CACHE_DIR`, set to `.cache/moire-responsive-media` in CI).
  For 32-character lowercase hex MD5 stems, cache lookup matches on `sourceSize`
  without requiring `sourceMtimeMs`, avoiding redundant re-encoding across CI
  checkouts. `src/lib/server/content.ts` excludes raw raster originals in
  `/content/media/*.{avif,heic,heif,jpeg,jpg,png,webp}` and
  `/content/responsive-media/**` from direct copying so `build/` ships WebP
  derivatives without original raster photos; `scripts/test-build-output.js`
  explicitly asserts zero `.heic`/`.heif` outputs in `build/`.
- **Client hover preload**: `src/app.html` sets
  `data-sveltekit-preload-data="hover"` on `<body>` for faster internal link
  navigation.
- **`inert` image lightbox**: opening an article image marks
  `<main class="site-frame">` as `inert`, locks scroll, supports `Escape`,
  `ArrowLeft`, `ArrowRight` and swipe navigation, zoom toggle, error retry, and
  restores focus to the triggering link when closed.

## Web settings (`/settings/`)

Click your **author name in the page footer** (the discreet Montaigne-style
entry) to open `/settings/`. It saves only `site.config.json` on the configured
branch through the Cloudflare Pages Function at `/api/settings`.

When `/api/settings/session` returns HTTP `404`, `405`, or a non-JSON response
(such as on GitHub Pages where `static/_worker.js` does not run), `/settings/`
opens in read-only interactive preview mode: visitors can test the 5 color
presets, pickers, contrast check, and display switches live and click
`Copy site.config.json` or `Download site.config.json` for Git. Direct browser
saving still requires Cloudflare Pages (`GITHUB_REPOSITORY`, `GITHUB_TOKEN`, and
`SETTINGS_PASSWORD`).

Saving requires `GITHUB_REPOSITORY` (trimmed, optional `https://github.com/`
prefix and `.git` suffix normalized), `GITHUB_TOKEN`, and the admin password
stored in Cloudflare as `SETTINGS_PASSWORD`.

- **Authentication & session:** domain-separated WebCrypto PBKDF2-SHA256
  (`100_000` iterations, constant-time comparison fallback) signs an eight-hour
  `HttpOnly`, `Secure`, `SameSite=Strict` cookie (`memoire_settings_session`).
  The password is never stored in the browser, `site.config.json`, or static
  assets.
- **Request hardening:** `64 KiB` body limit (`413`), per-`cf-connecting-ip`
  sliding-window login failure limit (`10` failures / `10 min` -> `429` with
  `Retry-After`), multi-cookie parsing, same-origin `POST /api/settings/logout`
  (`Sign out`), and fast JSON `404`/`405` on unknown `/api/settings/*` paths.
- **GitHub resilience:** `10s` API timeout with one `GET` retry on
  `502`/`503`/`504`. On `PUT` `409 Conflict`, the Worker refreshes the file SHA
  and retries once only if remote `site.config.json` content is unchanged;
  concurrent remote edits return `409` instead of being overwritten. On `401`,
  `/settings/` prompts inline re-login without discarding unsaved draft edits.

The web form controls site-level settings:

- title, author, description, domain (`site.domain`), optional language
  (`site.lang`, default `en`, e.g. `zh-CN`; omitted `site.lang` is preserved if
  unchanged), logo emoji and right-to-left text;
- Twitter, Instagram, GitHub, YouTube, Mastodon and public email;
- background, text, secondary text and link colors;
- QR, Tags, Archive, folder-name, previous/next, footer and metadata display
  using positive toggle labels (`Show QR code link`, `Show tags link`,
  `Show archive link`, etc., submitted with `features.usePositiveToggles=1`;
  `static/_worker.js` retains compatibility with legacy `hide*` keys).

`src/hooks.server.ts` injects `site.lang`, `dir` (`ltr`/`rtl`), and the computed
SSR `color-scheme` (`dark` when background luminance `< 0.35`, otherwise
`light`) plus theme custom properties directly onto `<html>` so `:root` acts as
the single source of truth. The settings page displays an unsaved-changes
indicator (binding `beforeunload` only while dirty to preserve `bfcache`), a
contrast warning when text vs. background contrast falls below `4.5`, and a
dismiss button (plus 5-second auto-dismiss) on success toasts.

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

## Updating from the template

Repositories created with **Create Private Repository** have independent Git
history and keep your personal data inside `notes-export/**` and
`site.config.json`. To pull engine improvements without touching your notes,
settings, or custom `README`:

```sh
git clone --depth 1 --branch main https://github.com/guoyingwei6/memoire.git /tmp/memoire-upstream
for dir in src scripts shortcuts; do rm -rf "./$dir" && cp -a "/tmp/memoire-upstream/$dir" "./$dir"; done
cp -a /tmp/memoire-upstream/.github/workflows/verify.yml .github/workflows/verify.yml
for f in .gitignore static/_worker.js static/_headers static/_routes.json .node-version moire.config.ts package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json vite.config.ts; do
  cp -a "/tmp/memoire-upstream/$f" "./$f"
done
pnpm install --frozen-lockfile && pnpm verify
```

Installed Shortcuts on iPhone/Mac are local signed copies, so re-import the
latest Release (or run `pnpm shortcut:build` on Mac) only when `shortcuts/`
changes, and choose **Replace** (not *Keep Both*) so existing **Always Allow**
permissions and automations stay intact. Private content repositories do not
need to copy template `README` updates or maintain engine changelogs.
