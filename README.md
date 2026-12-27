<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

# Memoire

**Turn your Apple Notes into a calm static website.**

Write on iPhone or Mac and publish public Apple Notes straight to GitHub via the standalone `Memoire-Sync` Shortcut. Cloudflare Pages (or optional GitHub Pages) builds and serves your site at the edge.

<p align="center">
  <a href="https://guoyingwei6.github.io/memoire/"><strong>Live Demo</strong></a>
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
  <img src="./docs/images/homepage.jpg" alt="Memoire home page" width="820">
</p>
<p align="center">
  <img src="./docs/images/photo-section.jpg" alt="Memoire Photo gallery section" width="820">
</p>

## Highlights

- **Standalone Apple Notes sync:** write on iPhone or Mac and push directly to GitHub with `Memoire-Sync` — no always-on Mac required.
- **Root `index` allowlist:** control navigation and public folders via the root `menu | url | type` table and editable `root_folder`, with `_`-prefixed drafts kept local.
- **Rich notes and media:** Markdown, tables, `::moire-gallery` grids (`1920px` JPEG, EXIF stripped, GIF preserved), `<= 15 MB` allowlisted attachments, native tags, and right-swipe pin.
- **Native metadata and note lock:** configure pages with `name | value` tables (no `---` frontmatter) and build-time AES-256-GCM password protection.
- **Online `/settings/` workbench:** password-protected editor with 5 Montaigne/Memoire color presets, paired pickers, and live preview saving directly to `site.config.json`.
- **Fast static delivery:** prerendered HTML, cached responsive WebP, Search (`/` or `⌘K`), RSS, percent-encoded CJK Sitemap routes, and 404.

## Quick start

### 1. Use this template & deploy

Click **Use this template** on GitHub to create your own repository (choose **Private** if you plan to use password-locked notes or `_` drafts — `notes-export/public-notes.json` stores raw note text).

Connect the new repository to **Cloudflare Pages**:

```text
Production branch: main
Build command: pnpm verify
Build output directory: build
Root directory: repository root
```

Add `GITHUB_REPOSITORY` (`<your-username>/memoire`), plus server-only secrets `GITHUB_TOKEN` (Fine-grained PAT with `Contents: Read and write`) and `SETTINGS_PASSWORD` to enable `/settings/`.

For **public** repositories without locked notes or private drafts, you can optionally deploy to **GitHub Pages** instead by setting the repository variable `ENABLE_GITHUB_PAGES=true`. See [Cloudflare Pages deployment](./docs/cloudflare-pages.md) for details.

### 2. Prepare Apple Notes

Create a folder named `Memoire` containing a root `index` note and matching subfolders (for example `Blog` and `Photo`). Its `menu | url | type` table defines both navigation and the sync allowlist:

```markdown
| menu | url | type |
| --- | --- | --- |
| 🏠Home | / | sidebar |
| 📒Blog | /blog | sidebar |
| 🎞️Photo | /photo | sidebar |
| 🏷️Tags | /tags | sidebar |
| 🧰Archive | /archive | sidebar |
| 🧑‍💻About | /about/about-me | sidebar |
```

`Memoire-Sync` matches folders by normalized display name without verifying the parent folder, so keep public section folder names distinct from private folders (for example, avoid a private `Blog` folder alongside your public `Blog` folder).

### 3. Install & run `Memoire-Sync`

Download [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut) from GitHub Releases on iPhone or Mac (or build and sign locally with `pnpm shortcut:build` if you prefer Cherri v3.0.0).

Open the Shortcut and fill in the top variables:

- `github_token`: Fine-grained PAT scoped to your repo with `Contents: Read and write`
- `github_owner`: your GitHub username or organization
- `github_repo`: defaults to `memoire`
- `root_folder`: defaults to `Memoire`

Run `Memoire-Sync` once. On your first sync over the starter demo, if your public note count drops by more than 50% or any non-empty starter section is removed or emptied, confirm the one-time drop-protection prompt to replace the demo notes and automatically prune all 6 starter images in a single commit.

## Personalize

- **Rename, add, or remove sections:** update the subfolders under `Memoire` and the root `index` `menu | url | type` table. Each `url`'s first path segment matches the normalized folder name (for example, `| ✍️Essays | /essays | sidebar |` matches folder `Essays`). Zero code edits or shortcut rebuilds.
- **Custom photo galleries:** any section folder gets the grid layout and photo article view by adding a folder `index` note with a `name | value` row: `| layout | grid |`.
- **Rename the root folder:** rename `Memoire` in Apple Notes and update `root_folder` at the top of `Memoire-Sync`.
- **Site identity and theme:** edit title, author, domain, social links, feature toggles, and 5 Montaigne/Memoire color presets with live preview at `/settings/` (or directly in `site.config.json`).

## Commands

```sh
pnpm dev              # Prepare content and start the local dev server
pnpm shortcut:build   # Build and locally sign Memoire-Sync.shortcut
pnpm test             # Run content and security tests
pnpm check            # Run Svelte and TypeScript checks
pnpm verify           # Run test, check, build, and build-output checks
```

## Docs

| Document | Topic |
| --- | --- |
| [Apple Notes → GitHub sync](./docs/apple-notes-github-sync.md) | `Memoire-Sync` install, media policy, safety guards, and LaunchAgent fallback |
| [Configuration](./docs/configuration.md) | Root `index`, sections, `name \| value` metadata tables, slugs, aliases, and drafts |
| [Cloudflare Pages](./docs/cloudflare-pages.md) | Build settings, secrets, `/settings/`, optional GitHub Pages, and caching |
| [Publish manifest](./docs/publish-manifest.md) | Orphan media cleanup, reconciliation reports, and generated-file ownership |
| [Montaigne parity](./docs/montaigne-parity.md) | Design origin, compatibility notes, and historical tradeoffs |

## Acknowledgments

- **[Montaigne](https://montaigne.io)** — inspiration for publishing Apple Notes folders and `index` configuration tables as a calm minimal site, and Montaigne's *Essais* name origin (*« mémoire de papier »*).
- **[Moire](https://github.com/omniomo/moire)** — original open-source Apple Notes + SvelteKit project that inspired the early architecture.
- **[Cherri](https://github.com/electrikmilk/cherri)** — compiler language powering the standalone `Memoire-Sync` Apple Shortcut.

## License

GPL-3.0.
