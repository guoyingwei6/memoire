<p align="center">
  <strong>English</strong> · <a href="./configuration.zh-CN.md">简体中文</a>
</p>

# Configure the site from Apple Notes

> Current implementation note: site-level settings are stored in
> `site.config.json` and edited from `/settings/`. Both the default
> `Memoire-Sync` Shortcut (iPhone/Mac, Cherri v3.0.0) and the optional macOS
> exporter read the same root `index` note (`menu | url/link | type` allowlist)
> and the same three-level `name | value` metadata tables—never `---` plain-text
> frontmatter blocks, which conflict with Markdown horizontal rules.

The public root note named `index` is the content control surface. It can hold
the Home page body and the visible navigation. `site.config.json` stores site
identity, colors, social links and default display switches. A present but
invalid menu stops the build instead of silently widening the visible
publication surface.

Cloudflare build settings are intentionally not a settings database. Cloudflare
only parses, builds and deploys the `notes-export/**` snapshot pushed to `main`
by `Memoire-Sync` (default) or the optional macOS exporter.

## The one root index

Add this table to the root `index` note (`url` or `link` is accepted as the
second column header):

```markdown
| menu | link | type |
| --- | --- | --- |
| 🏠 Home | / | |
| 📒 Blog | /blog/ | |
| 🎞️ Photo | /photo/ | |
| 🏷️ Tags | /tags/ | |
| 🧰 Archive | /archive/ | |
| About | /about/about-me/ | |
```

- `menu` is the visible label. An initial emoji becomes its icon; a bullet is
  used when no emoji is present.
- `link` (or `url`) accepts a safe site-local path or a credential-free HTTPS
  URL.
- An empty `type` means Sidebar. `header` puts the item in the top navigation.
  `footer` places the item in the footer (retained for compatibility with
  older Montaigne index tables). The starter `About` row uses `type: footer`
  (and `About me` sets `showInFooter: yes`), so it renders in the footer
  rather than the Sidebar; new pages can enter the footer through
  `showInFooter` metadata.

The same three columns also form the export allowlist for both `Memoire-Sync`
and the optional macOS exporter. For each safe local content link, both
exporters extract and normalize the **first URL segment** (`segments[0]`) as
the Apple Notes folder name to match (not the `menu` label or later path
segments). For example, `/about/about-me/` matches folder `About` and
`/projects/field-notes/` matches folder `Projects`.

Home, Tags, Archive, Search, QR and XML/text endpoints are generated routes and
are not treated as Notes folders. HTTPS links are navigation only. No `source`
or `path` columns, anchor notes or folder-level `index` notes are required.

`Memoire-Sync` runs a single local `filterNotes` scan using the configured
`root_folder`, reads only that root folder's unique `index` allowlist, and
matches Notes folders by normalized display name **without verifying their
parent folder**. Keep public section folder names distinct from private folders
(after Unicode NFC, lowercase and space/underscore-to-hyphen normalization),
because an identically named private folder elsewhere in Apple Notes can match
or cause a collision error. The optional macOS JXA exporter reads only direct
child folders of the configured public parent folder and matches normalized
names strictly.

A valid root menu table is mandatory and authoritative: only sections matching
its safe local links are exported and shown in Sidebar/Header navigation. Both
`Memoire-Sync` and `scripts/notes/build-content-from-export.mjs` fail closed
if the root `index` menu table is missing, duplicated or contains no valid
public section links—they do **not** fall back to automatic folder discovery.

The configuration table itself is removed before the Home page Markdown renders.

## Site settings

Use `/settings/` for site-level settings. The form writes `site.config.json`
on the `main` branch and Cloudflare Pages redeploys the site.

The editable site settings are:

- title, author, description, domain, logo emoji and right-to-left text;
- Twitter, Instagram, GitHub, YouTube, Mastodon and public email;
- background, text, secondary text and link colors (with five built-in presets,
  one-click reset, paired pickers/Hex inputs and live preview);
- QR, Tags, Archive, folder-name, previous/next, footer and metadata display.

These settings are intentionally not read from the Apple Notes root `index` note.
This avoids a conflict where a future Notes sync would override settings saved
from the web page.

`showChildren=no` on the root hides the Home page's child listing; it does not
stop child folders from publishing or hide explicit Sidebar rows.

## Folder and note metadata

Place a native Apple Notes `name | value` table in a folder's optional `index`
note or in an ordinary note. Do not use `---` plain-text frontmatter blocks,
because they conflict with Markdown horizontal rules. Configuration rows are
removed from the rendered article. Display properties inherit in this order:

```text
ordinary note > folder index > root index > site.config.json defaults
```

Each property name may appear only once in a note. Duplicate rows stop the build
so an ambiguous setting cannot silently fall back to a broader default.

Core properties connected in this branch:

- `pinned`: place a note first inside its folder. Native Apple Notes right-swipe
  **Pinned** is supported by `Memoire-Sync`, which records `pinned: true` in
  `public-notes.json` (emitted as `pinned: yes` in build-time frontmatter). An
  explicit `| pinned | no |` row in the note's `name | value` table overrides
  native pinning.
- `showInMenu`: hide an ordinary note or child folder from its folder listing
  without removing its direct URL.
- `showInFooter`: add a public page to the footer and remove it from automatic
  collection listings. An explicit root-menu row remains explicit.
- `showChildren`: show or hide a collection's child listing.
- `showNestedNotes`: include descendants rather than only direct children.
- `sortBy`: `create`, `update` or `title`.
- `layout`: `list`, `timeline`, `feed`, `grid` or `table`.
- `previewProps`: comma-separated metadata keys displayed in folder
  previews/table columns.
- `showBreadcrumbs`, `showNoteNavigation`, `showNoteFooter`, `showNoteMetadata`.
- `date`: override the displayed/ordering creation date; `tags`: comma-separated
  tags merged with native Apple Notes tags and hashtag lines to build Tags pages.
- `slug`: replace an ordinary note's filename-derived URL with one safe segment
  inside the same folder, for example `stable-note`. Values may use Unicode
  letters and numbers plus dots, underscores, tildes and hyphens. Empty values,
  collection `index` notes and other URL punctuation stop the build.
- `aliases`: add comma-separated alternative URLs for a note. A bare value such
  as `old-title` creates a sibling URL; an absolute value such as
  `/old/blog/title/` creates that site-local URL. Each alias becomes a static
  permanent redirect to the canonical note. External URLs, generated endpoints,
  unsafe segments and collisions stop the build. Montaigne documents the
  property but not its exact list grammar; this explicit grammar keeps the
  GitHub-only result deterministic.

Identity and collection controls such as `pinned`, `showInMenu`, `showInFooter`,
`showChildren`, `sortBy`, `layout` and `previewProps` are local to that
note/index. Site identity, colors, social links and default display switches
belong to `/settings/` / `site.config.json`.

A folder `index` is optional. Without it, the folder still publishes and lists
its notes using defaults. Creating a new ordinary note inside an already
authorized folder requires no index edit and no exporter change.

## Time zone and URL encoding

- **Dates and archives (`Asia/Shanghai`)**: `src/lib/date.js` keeps date-only
  `YYYY-MM-DD` values on their literal calendar day (UTC), interprets naive
  date-time strings as `+08:00`, and formats full timestamps and `YYYY-MM`
  archive buckets in `Asia/Shanghai`.
- **Canonical, RSS and sitemap URLs**: `absoluteFeedUrl` in
  `src/lib/feed-policy.js` resolves routes with RFC-3986 percent-encoding while
  preserving project subpaths, ensuring consistent canonical links, RSS items
  and sitemap entries for CJK slugs.

## Link previews (allowlist)

`src/lib/server/markdown.js` converts bare standalone HTTPS URLs into embeds or
cards only when they match a fixed allowlist. Arbitrary URLs are never fetched
or scraped at build time or runtime, and links with custom anchor text remain
ordinary safe hyperlinks.

- **Lazy-loaded iframes**: YouTube (`youtube-nocookie.com/embed/...`), Apple
  Music (`music.apple.com`, `embed.music.apple.com`), Spotify
  (`open.spotify.com`), Apple Podcasts (`podcasts.apple.com`,
  `embed.podcasts.apple.com`), and Apple TV (`tv.apple.com`,
  `embed.tv.apple.com`).
- **Service and map cards**: Apple Maps (`maps.apple.com`), Google Maps
  (`maps.google.com`, `google.com`, `goo.gl`), Bilibili (`*.bilibili.com`,
  `b23.tv`), Xiaohongshu (`*.xiaohongshu.com`, `xhslink.com`), GitHub
  (`github.com/<owner>/<repo>`), and DOI (`doi.org`, `dx.doi.org`).

## Drafts

Prefix an Apple Note title with `_` to keep it out of the public snapshot.
`Memoire-Sync` skips both `_`-prefixed note titles and `_`-prefixed folders;
the optional macOS exporter skips `_`-prefixed notes before writing
`notes-export/public-notes.json`. Remote builds therefore create no page, media,
Tags/Archive entry, feed item or Sitemap entry for them.

This is a publication rule, not access control for content that was previously
published. If a note or attachment already exists in Git history, removing it
from a later snapshot does not erase that history.

## Repository fallback and Pages base path

`site.config.json` stores site identity, colors, social links, default display
switches and a fallback menu. Most daily content-structure changes should happen
in the root Apple Note. Most site-appearance changes should happen in
`/settings/`.

The public domain and SvelteKit base path remain separate:

- Custom domain or user Pages site: build with an empty `BASE_PATH`.
- Project Pages site at `/memoire`: build with `BASE_PATH=/memoire`.

Changing the `/settings/` site domain updates canonical URLs, feeds, Sitemap and
QR output. It does not configure DNS, GitHub Pages or Cloudflare custom-domain
bindings itself.

## Note password protection

> **Security warning:** `notes-export/public-notes.json` stores raw note `body`
> and `markdown`—including any `password` value written in a note's
> `name | value` table—in **plaintext** inside the repository. Always keep the
> repository **private**. Only the built static HTML output is encrypted with
> AES-256-GCM at build time. Using `locked: yes` with `MOIRE_NOTES_PASSWORD`
> avoids storing the shared password in the snapshot, though the note body
> itself remains plaintext in the private snapshot.

Add a `name | value` configuration table to an ordinary note with a `password`
field to lock that note:

```markdown
| name | value |
| --- | --- |
| password | your-password |
```

Chinese field name `密码` is also accepted. A locked note will:

- encrypt its rendered HTML at build time with **AES-256-GCM** (PBKDF2 key
  derivation) and store only ciphertext in the page
- show a lock prompt; readers decrypt and render the body in the browser after
  entering the correct password
- stay visible in section listings (title plus the lock notice as summary) while
  being excluded from search indexes, RSS feeds, and the sitemap
- never ship the plaintext body or password value in static build output

To use one shared password instead of writing it into every note, add:

```markdown
| name | value |
| --- | --- |
| locked | yes |
```

and set Cloudflare Pages environment variable
`MOIRE_NOTES_PASSWORD=your-shared-password` (or
`export MOIRE_NOTES_PASSWORD=...` before a local `pnpm build`).

## Adaptive colors and accent UI

The site link color from `/settings/` (CSS variable `--accent`) drives:

- sidebar navigation hover and the current section highlight
- page title hover, plus list/table/feed title hover
- footer utility links, author link hover, selection highlights and focus rings

To preserve contrast across both light and dark palettes (including
`Night · Warm Ink`), `src/themes/global.css` derives UI tokens with `color-mix`
rather than hardcoded grays:

- `--accent-ink`: `color-mix(in srgb, var(--accent) 55%, var(--text))`
- `--border-strong`: `color-mix(in srgb, var(--text) 52%, transparent)` (paired
  with `--border-subtle` and `--divider`)
- `--surface-subtle` and `--surface-elevated` mixed from `--text` and
  `--page-bg`
- Search and Settings input placeholders explicitly use `color: var(--secondary)`
  with `opacity: 1` so placeholder contrast stays readable on both light and
  dark backgrounds.
