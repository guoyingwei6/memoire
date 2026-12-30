<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

# Memoire

**Turn your Apple Notes into a calm static website.**

Write on iPhone or Mac and publish public Apple Notes straight to GitHub via the standalone `Memoire-Sync` Shortcut. Cloudflare Pages (or optional GitHub Pages) builds and serves your site at the edge.

<p align="center">
  <a href="https://guoyingwei6.github.io/memoire/"><strong>Live Demo</strong></a>
  ·
  <a href="https://github.com/new?template_owner=guoyingwei6&amp;template_name=memoire&amp;visibility=private"><strong>Create Private Repository</strong></a>
  ·
  <a href="https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut"><strong>Download Shortcut</strong></a>
  ·
  <a href="#quick-start"><strong>Quick start</strong></a>
  ·
  <a href="#personalize"><strong>Personalize</strong></a>
  ·
  <a href="#docs"><strong>Docs</strong></a>
</p>

## Preview

<p align="center">
  <img src="./docs/images/notes-to-site.jpg" alt="From Apple Notes folder and native index tables to the rendered Memoire home page" width="860">
</p>
<p align="center">
  <img src="./docs/images/photo-section.jpg" alt="Memoire Photo gallery section" width="860">
</p>

## Highlights

- **Standalone Apple Notes sync:** write on iPhone or Mac and push directly to GitHub with `Memoire-Sync` — no always-on Mac required, with silent network-error banners, batched note conversion, `memoire-sync-blobs.json` resume cache, and automatic `409`/`422` retry.
- **Root `index` allowlist:** control navigation and public folders via the root `menu | url | type` native table and editable `root_folder`, with `_`-prefixed drafts and folders kept local.
- **Rich notes and media:** Markdown, tables, `::moire-gallery` grids (`1920px` JPEG, EXIF stripped, GIF kept within `15 MB`), `<= 15 MB` allowlisted non-SVG attachments, native tags, and right-swipe pin.
- **Native metadata and casual note lock:** configure pages with `name | value` tables (no `---` frontmatter) and optional build-time AES-256-GCM body locking on private repositories.
- **Online `/settings/` workbench:** discreetly opened from your footer author name, with `site.lang`, 5 Montaigne/Memoire color presets, paired pickers, live preview, `Sign out`, and positive toggles saving to `site.config.json`.
- **Fast static delivery:** prerendered HTML, content-addressed cached WebP (`<= 1920w`), on-demand `/search.json` (`noindex` on `/search/`), RSS with CORS, percent-encoded CJK Sitemap routes, CSP / baseline security headers, SWR caching, and 404.

## Quick start

### 1. Create a private repository & deploy

Use the [**Create Private Repository**](https://github.com/new?template_owner=guoyingwei6&template_name=memoire&visibility=private) link to create your own repo from this template. GitHub's built-in green **Use this template** button defaults to **Public**, so use the link above or switch visibility to **Private** manually — Cloudflare Pages hosts **Private** repositories for free (and keeps raw snapshots out of public view).

Connect the new repository to **Cloudflare Pages**:

```text
Production branch: main
Build command: pnpm verify
Build output directory: build
Root directory: repository root
```

Add `GITHUB_REPOSITORY` (`<your-username>/memoire`), plus server-only secrets `GITHUB_TOKEN` (Fine-grained PAT with `Contents: Read and write`) and `SETTINGS_PASSWORD` to enable `/settings/`.

After the first deploy, replace `https://example.com` with your real domain (`site.domain`) and optionally set `site.lang` (default `en`, e.g. `zh-CN`) either in `/settings/` (**click your author name in the page footer** — the discreet Montaigne-style entry to `/settings/`) or directly in `site.config.json`.

**Optional GitHub Pages** (for **public** repositories without locked notes or `_` drafts only):

1. Open `Settings -> Pages -> Build and deployment -> Source: GitHub Actions`.
2. Open `Settings -> Secrets and variables -> Actions -> Variables` and add `ENABLE_GITHUB_PAGES=true`.
3. Open `Actions -> Deploy GitHub Pages` and click `Run workflow` once (or push a commit to `main`).
4. On GitHub Pages, `/settings/` opens in read-only interactive preview mode (test presets/colors live and copy `site.config.json` to commit in Git; direct browser saving requires Cloudflare Pages).

See [Cloudflare Pages deployment](./docs/cloudflare-pages.md) for details.

### 2. Prepare Apple Notes

Start with one section and one note:

1. Create a parent folder named `Memoire` in Apple Notes.
2. Inside `Memoire`, create a subfolder named `Blog` and add one ordinary note.
3. Inside `Memoire`, create a root note named `index`. **Tap the Table button in Apple Notes to create a native 3-column table** (do **not** paste Markdown `|` pipe characters or `---` separator lines as plain text), and fill it in like this:

| menu | url | type |
| --- | --- | --- |
| 🏠Home | / | sidebar |
| 📒Blog | /blog | sidebar |

You can add more sections (such as `Photo`, `Tags`, `Archive`, or `About`) anytime. Empty menu sections stay hidden until they contain a note.

> **Folder-matching & preview warning:** `Memoire-Sync` matches folders by normalized name without checking parent hierarchy, so keep public section folder names distinct from private folders (for example, avoid a private `Blog` folder alongside your public `Blog` folder). On your first sync and whenever a new section appears, `Memoire-Sync` shows a confirmation preview listing target repository visibility, sections, note counts, and sample titles.

### 3. Install & run `Memoire-Sync`

Download [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut) from GitHub Releases on iPhone or Mac (or build and sign locally with `pnpm shortcut:build` if you prefer Cherri v3.0.0).

Open the Shortcut and fill in the top variables:

- `github_token`: Fine-grained PAT scoped to your repo with `Contents: Read and write`
- `github_owner`: your GitHub username or organization
- `github_repo`: defaults to `memoire`
- `root_folder`: defaults to `Memoire`

Run `Memoire-Sync` once. Review the confirmation preview (and drop-protection prompt when replacing the starter demo) and confirm to publish your notes and prune the 6 starter images in a single commit. Confirming updates only the remote GitHub snapshot and does not delete notes in Apple Notes.

> **Optional tip (iOS automation):** After your first manual sync works, you can add an iOS Personal Automation triggered **When Notes closes** to run `Memoire-Sync` automatically (`notify_on_noop` defaults to `false` and `silent_network_errors` defaults to `true` so no-op runs exit silently and transient network errors show a non-blocking banner). With `enable_local_precheck` enabled by default, it hashes allowlisted public notes locally and exits immediately with **0 network requests** if only private notes changed—only contacting GitHub and committing when public notes change (Cloudflare Pages Free includes 500 builds/month). Existing `Memoire-Sync` users should re-run `pnpm shortcut:build` once on Mac (or re-import the next release) to pick up the batched converter, `1x1` GIF stripping, `memoire-sync-blobs.json` resume cache, and `409`/`422` auto-retry.

> **Password lock notice:** Single-note password locking is a **lightweight casual/fun gate** for personal blogging (for example, putting a passcode on everyday photos), **not** high-security encryption for sensitive secrets. Keep your repository **Private**, use a proper native `name | value` table, and note that standalone static media/attachment URLs have no server-side access control. See [Note password protection](./docs/configuration.md#note-password-protection).

## Personalize

- **Rename, add, or remove sections:** update the subfolders under `Memoire` and the root `index` native `menu | url | type` table. Each `url`'s first path segment matches the normalized folder name (for example, `| ✍️Essays | /essays | sidebar |` matches folder `Essays`). Zero code edits or shortcut rebuilds.
- **Photo & grid galleries:** a folder at `/photo/` uses the 2-column card grid automatically (first image as `4:3` cover, plus `N photos` count on image-only notes); any other section folder enables the same grid by adding a folder `index` note with `| layout | grid |`. Inside any note, placing 2+ photos in the same paragraph without text renders an inline 2-column photo grid. See [Grid gallery layout](./docs/configuration.md#collection-layouts-and-grid-gallery).
- **Rename the root folder:** rename `Memoire` in Apple Notes and update `root_folder` at the top of `Memoire-Sync`.
- **Site identity and theme:** click your author name in the footer to open `/settings/` (or edit `site.config.json` directly) to update title, author, `site.domain`, `site.lang`, social links, feature toggles, and 5 Montaigne/Memoire color presets with live preview.

## Commands

```sh
pnpm dev              # Prepare content and start the local dev server
pnpm shortcut:build   # Build and locally sign Memoire-Sync.shortcut
pnpm test             # Run content and security tests
pnpm check            # Run notes:prepare, Svelte, and TypeScript checks
pnpm verify           # Run notes:prepare once, test, check:only, build:only, and test:build
```

## Docs

| Document | Topic |
| --- | --- |
| [Apple Notes → GitHub sync](./docs/apple-notes-github-sync.md) | `Memoire-Sync` install, media policy, safety guards, and LaunchAgent fallback |
| [Configuration](./docs/configuration.md) | Root `index`, sections, `name \| value` metadata tables, password lock, slugs, and drafts |
| [Cloudflare Pages](./docs/cloudflare-pages.md) | Build settings, secrets, `/settings/`, optional GitHub Pages, headers, and caching |
| [Publish manifest](./docs/publish-manifest.md) | Orphan media cleanup, reconciliation reports, and generated-file ownership |
| [Montaigne parity](./docs/montaigne-parity.md) | Design origin, compatibility notes, and historical tradeoffs |

## Acknowledgments

- **[Montaigne](https://montaigne.io)** — inspiration for publishing Apple Notes folders and `index` configuration tables as a calm minimal site, and Montaigne's *Essais* name origin (*« mémoire de papier »*).
- **[Moire](https://github.com/omniomo/moire)** — original open-source Apple Notes + SvelteKit project that inspired the early architecture.
- **[Cherri](https://github.com/electrikmilk/cherri)** — compiler language powering the standalone `Memoire-Sync` Apple Shortcut.

## License

GPL-3.0.
