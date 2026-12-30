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

<p align="center">
  <img src="./images/apple-notes-index.jpg" alt="Apple Notes folder tree and root index note with native 3-column menu table and 2-column metadata table" width="820">
</p>

The left sidebar holds the `Memoire` parent folder and its public section
subfolders (`Blog`, `Photo`, `Music`, `Video`, `About`); unrelated iCloud
folders outside `Memoire` stay local. Click the **Table** button in the toolbar
to insert the native 3-column `menu | url | type` table and optional 2-column
`name | value` metadata table (do not paste plain-text `|` pipes) — both
configuration tables are stripped automatically before the Home page image and
body text render.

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

Click your **author name in the page footer** (the discreet Montaigne-style
entry) to open `/settings/` for site-level settings. The form writes
`site.config.json` on the `main` branch and Cloudflare Pages redeploys the site.

The editable site settings are:

- title, author, description, domain (`site.domain`), optional language
  (`site.lang`, BCP 47 tag, default `en`, e.g. `zh-CN`), logo emoji and
  right-to-left text;
- Twitter, Instagram, GitHub, YouTube, Mastodon and public email;
- background, text, secondary text and link colors (with five built-in presets,
  one-click reset, paired pickers/Hex inputs and live preview);
- QR, Tags, Archive, folder-name, previous/next, footer and metadata display
  using positive toggle labels (for example, `Show QR code link`,
  `Show tags link`, `Show archive link`).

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

## Collection layouts and grid gallery

Section pages support five `layout` modes: `list` (default for most sections),
`grid`, `timeline`, `feed` and `table`.

### When the 2-column grid gallery triggers

1. **Automatic default on `/photo/`:** any section whose route resolves to
   `/photo/` (for example, an Apple Notes folder named `Photo` mapped to
   `/photo` or `/photo/` in the root `index` table) automatically uses
   `layout: grid` with no folder `index` note required. To turn it off, add an
   `index` note inside `Photo` with a native 2-column `name | value` table
   setting `| layout | list |` (or `timeline`, `feed` or `table`).
2. **Explicit `| layout | grid |` on any other folder:** custom section folders
   (such as `Gallery`, `Albums` or `Travel`) default to `list`. Add an optional
   `index` note inside that folder with a native `name | value` table containing
   `| layout | grid |` (the value also inherits from the root `index` via
   `ordinary note > folder index > root index > site.config.json defaults`):

```markdown
| name | value |
| --- | --- |
| layout | grid |
```

### How grid cards are rendered

- **Responsive columns:** 2 columns on desktop and 1 column on viewports
  `<= 640px`.
- **Cover thumbnail (`4:3`):** the **first local image** outside code blocks
  is cropped to a `4:3` cover thumbnail (`object-fit: cover`). Notes without
  images render as text-only bordered cards.
- **Photo count vs. text summary:** image-only notes (no body text summary)
  display `1 photo` or `N photos` beside the date. If the note contains body
  text, the card shows the text summary below the title and date instead of the
  photo count.
- **Locked notes:** build-time media extraction is skipped for `locked` notes,
  so they omit both the cover thumbnail and photo count and display only the
  `🔒` badge, title and lock notice.

### Difference from in-note multi-photo galleries (`::moire-gallery`)

Section-level `layout: grid` arranges **notes as cards** on a section index
page. Inside **any individual note** (in `Photo`, `Blog` or any other
section), placing **2 or more images consecutively in the same Apple Notes
paragraph/line without non-whitespace text or paragraph breaks between them**
automatically groups them into a `::moire-gallery` 2-column inline photo grid
(collapsing to 1 column at `<= 640px`) with click-to-zoom Lightbox navigation.
Pressing Return or putting text between images stacks each image vertically as
a full-width block.

## Time zone and URL encoding

- **Dates and archives (`Asia/Shanghai`)**: `src/lib/date.js` keeps date-only
  `YYYY-MM-DD` values on their literal calendar day (UTC), interprets naive
  date-time strings as `+08:00`, and formats full timestamps and `YYYY-MM`
  archive buckets in `Asia/Shanghai`.
- **Canonical, RSS and sitemap URLs**: `absoluteFeedUrl` in
  `src/lib/feed-policy.js` resolves routes with RFC-3986 percent-encoding while
  preserving project subpaths, ensuring consistent canonical links, RSS items
  and sitemap entries for CJK slugs.
- **On-demand search index**: `/search/` carries
  `<meta name="robots" content="noindex" />`, is excluded from `sitemap.xml`,
  and fetches the prerendered static `/search.json` index on demand instead of
  embedding all entries directly into the search page HTML.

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
  (`maps.google.*`, `maps.app.goo.gl`, and `/maps` paths on `google.*` or
  `goo.gl`), Bilibili (`*.bilibili.com`, `b23.tv`), Xiaohongshu
  (`*.xiaohongshu.com`, `xhslink.com`), GitHub (`github.com/<owner>/<repo>`),
  and DOI (`doi.org`, `dx.doi.org`).

## Drafts

Prefix an Apple Note title with `_` to keep it out of the public snapshot.
`Memoire-Sync` skips both `_`-prefixed note titles and `_`-prefixed folders;
the optional macOS exporter (`scripts/notes/export-macos-notes.mjs`) likewise
skips `_`-prefixed note titles and `_`-prefixed child folders before writing
`notes-export/public-notes.json` (unless drafts are explicitly included).
Remote builds therefore create no page, media, Tags/Archive entry, feed item
or Sitemap entry for them.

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

> **Lightweight casual/fun gate — not high-security encryption:** Single-note
> password protection is designed as a lightweight casual/fun gate for hobby
> personal blogs (for example, keeping everyday photos behind a simple passcode
> from casual browsing). It is **not** high-assurance secrecy and does not
> guarantee protection against brute-force cracking or offline guessing. Do not
> store highly sensitive private information, credentials, or secrets in Notes
> synced to GitHub.

### Three technical boundaries

1. **Private repository required:** `notes-export/public-notes.json` stores raw
   note `body` and `markdown` — including any inline `password` value written
   in a note's `name | value` table — in **plaintext** inside Git history. Keep
   the repository **Private**. `Memoire-Sync` checks repository visibility via
   `GET /repos/{owner}/{repo}`, and GitHub Actions (`MEMOIRE_REPO_PRIVATE`)
   blocks password/lock notes when the repository is **Public**. Using
   `locked: yes` with `MOIRE_NOTES_PASSWORD` avoids storing the shared password
   in the snapshot, though the note body itself remains plaintext in the
   private snapshot.
2. **Native `name | value` table required (fail-closed):** Place lock keys
   (`password`, `密码`, `locked`, `锁定`, `private`) inside a native 2-column
   table with a `name | value` header row (plus a delimiter row for Markdown
   pipe tables) and a non-empty password value. A missing header row, mismatched
   cell count on a lock row, or empty password **fails closed** and aborts sync
   or build rather than rendering plaintext. Password cell values preserve
   special Markdown characters (`**`, `__`, `` ` ``, `[...](...)`) verbatim.
3. **Encryption scope:** Build-time **AES-256-GCM** (with PBKDF2 key
   derivation) encrypts an envelope containing the article HTML body plus its
   `tags`, `wordCount`, `readingMinutes`, and `imageCount`. In public build
   outputs, locked notes clear `tags` and custom `properties`, are excluded from
   `/tags/`, `/archive/`, `/search.json`, RSS feeds, and `sitemap.xml`, and
   display a `🔒` indicator alongside the title and lock notice in section
   listings. Bottom metadata, tags, and previous/next navigation stay hidden
   until unlocked (once unlocked, metadata and body are cached in memory for the
   current browser tab). **Standalone static image and attachment URLs have no
   server-side access control.**

Add a native `name | value` configuration table to an ordinary note with a
`password` field to lock that note:

```markdown
| name | value |
| --- | --- |
| password | your-password |
```

Chinese field name `密码` is also accepted. A locked note will:

- encrypt its rendered article HTML body along with `tags`, `wordCount`,
  `readingMinutes`, and `imageCount` at build time with **AES-256-GCM** (PBKDF2
  key derivation) and store only ciphertext in the article HTML
- show a lock prompt; readers decrypt and restore the body, tags, and metadata
  in the browser after entering the correct password (cached in memory for the
  current tab)
- stay visible in section listings with a `🔒` indicator (title plus the lock
  notice as summary), with `tags` and custom `properties` cleared and excluded
  from `/tags/`, `/archive/`, `/search.json`, RSS feeds, and `sitemap.xml`
- omit the article body plaintext and password value from the generated article
  HTML (while standalone static media and attachment files remain directly
  addressable without server-side access control)

To use one shared password instead of writing it into every note, add:

```markdown
| name | value |
| --- | --- |
| locked | yes |
```

and set Cloudflare Pages environment variable
`MOIRE_NOTES_PASSWORD=your-shared-password` (or
`export MOIRE_NOTES_PASSWORD=...` before a local `pnpm build`). Private
repositories using shared `locked: yes` notes should also add
`MOIRE_NOTES_PASSWORD` to GitHub repository Actions secrets so
`.github/workflows/verify.yml` passes in CI.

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
