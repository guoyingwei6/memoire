<p align="center">
  <strong>English</strong> · <a href="./apple-notes-github-sync.zh-CN.md">简体中文</a>
</p>

# Apple Notes to GitHub Sync

This document describes the sync architecture, configuration rules, and publishing safeguards for Memoire (`<your-username>/memoire`, `main` branch).

The recommended single-source publishing path is the standalone Cherri v3.0.0 Shortcut `Memoire-Sync`, which syncs Apple Notes directly to GitHub from iPhone or Mac. The legacy macOS 10-minute LaunchAgent scripts remain available as an optional fallback.

## Sync Architecture (Default: `Memoire-Sync`)

```text
Apple Notes on iPhone / Mac
  -> Memoire-Sync (standalone Cherri v3.0.0 Shortcut, single filterNotes scan & allowlist isolation)
  -> client-side static image compression / <= 15 MB attachment upload / orphan media cleanup
  -> GitHub Git Data API (single atomic commit "sync(notes): ...", writes only notes-export/**)
  -> GitHub main branch
  -> Cloudflare Pages (or optional GitHub Pages) runs pnpm verify
  -> scripts/notes/build-content-from-export.mjs regenerates content/**
```

GitHub and Cloudflare cannot read Apple Notes directly. With `Memoire-Sync`, either iPhone or Mac runs incremental scans and atomic commits on its own without requiring an always-on Mac.

| Stage | Responsible for | Not responsible for |
| --- | --- | --- |
| `Memoire-Sync` Shortcut (default, iPhone / Mac) | Single `filterNotes` local scan locating the unique root `index` menu allowlist inside top `root_folder`; keeping only allowlisted public sections (out-of-list folders, `_`-prefixed drafts/folders, and unrelated local folders named `.`/`..` or containing `/`/`\` are dropped locally without uploading to GitHub); client-side static image compression (`1920px` max side JPEG quality `0.85`, EXIF stripped, GIF kept verbatim) and `<= 15 MB` allowlisted attachment upload; maintaining `note-routes.json`; single atomic commit (writing only `notes-export/**`) with orphan media cleanup | Site build, HTML rendering |
| GitHub | Storing the text snapshot (`public-notes.json`), standalone media (`notes-export/media/**`), route alias table (`note-routes.json`), source code, and commit history | Reading Apple Notes directly, tracking generated `content/**` |
| Cloudflare Pages | Running `pnpm verify` to regenerate `content/**` (supporting optional `markdown` and `pinned` fields), generating cached responsive WebP media, building the SvelteKit static site, and serving it at the CDN edge (`_routes.json` routes only `/api/settings*` to the Worker) | Modifying Apple Notes |

## Publication Scope and Section Allowlist

The Shortcut specifies the public parent folder in Apple Notes via its top editable variable `root_folder` (default `Memoire`). It binds zero parent or child folder UUIDs and never reads `NoteStore.sqlite`:

```text
Memoire
├── index
├── Blog
├── Photo
├── Music
├── Video
└── About
```

The root note named `index` (case-insensitive) supplies the home page body and the menu table. The menu table defines both site navigation and the allowlist of direct child folders eligible to sync. It supports `| menu | url | type |` (and also accepts `link` as the URL column name):

```markdown
| menu | url | type |
| --- | --- | --- |
| 🏠Home | / | sidebar |
| 📒Blog | /blog | sidebar |
| 🎞️Photo | /photo | sidebar |
| 🎧Music | /music | sidebar |
| 📺Video | /video | sidebar |
| 🏷️Tags | /tags | sidebar |
| 🧰Archive | /archive | sidebar |
| 🧑‍💻About | /about/about-me | sidebar |
```

- **Single scan and allowlist isolation**: `Memoire-Sync` runs a single local `filterNotes` scan, locates the unique `index` note under `root_folder` (case-insensitive; aborts with an error if the match count is not `1`), and uses the normalized **first path segment** (`segments[0]`, e.g., `/about/about-me` matches folder `About`) of each safe local `url` (or `link`) cell in its `menu | url | type` table as a strict upload allowlist. Folders outside the allowlist are dropped locally on the device and never uploaded to GitHub. No parent/child folder UUIDs are bound and `NoteStore.sqlite` is never read.
- **Folder naming collision rule**: Because iOS/macOS Shortcuts can inspect only a folder's display name (`meta.folder`) and cannot verify its parent folder, **public section folder names must stay distinct from private folder names after normalization** (case, spaces, and underscores collapse, so both `My_Blog` and `My Blog` match `/my-blog`). Do not keep a private folder with the same or normalized-colliding name (such as another private `Blog` folder), or its notes will match and publish as well. Unrelated local folders named `.` or `..`, or containing `/` or `\`, are skipped locally on the device.
- Reserved routes (`archive`, `tags`, `search`, `qr`, `settings`, `feed-xml`, `rss-xml`, `robots-txt`, `sitemap-xml`) are skipped automatically and are not treated as Notes folders.
- If the root `index` menu table is missing/invalid, or an allowlisted section has an illegal folder name (`.`/`..`, or containing `/` or `\`) or collides after normalization, the Shortcut aborts with an error.
- **No rebuild needed for renames or section changes**: When renaming the parent folder in Apple Notes, simply update `root_folder` at the top of `Memoire-Sync` on iPhone or Mac—no build step is required and existing note URLs/aliases stay intact. Adding, removing, or reordering sections likewise only requires updating the child folders under `root_folder` and the root `index` `menu | url | type` table.
- **Draft rule**: Notes whose title starts with `_` and folders whose name starts with `_` are skipped locally on the device and are neither written to `notes-export/public-notes.json` nor uploaded to GitHub.

## Properties, Native Pinned, and Tags

Page-level properties are configured with native `name | value` tables across three inheritance tiers:

```text
individual note > folder index > root index > site.config.json defaults
```

Common properties include `layout`, `sortBy`, `pinned`, `slug`, `aliases`, `password`, `locked`, `showInMenu`, `showInFooter`, `showChildren`, `showNestedNotes`, `previewProps`, `date`, and `tags` (see [Content and Configuration Reference](./configuration.md) for the full reference).

- **No `---` plain-text frontmatter blocks**: To avoid colliding with horizontal rules (`---`) inside article bodies, this project does not parse leading `--- ... ---` plain-text blocks. Put all page-level metadata in native Apple Notes `name | value` tables.
- **Apple Notes native Pinned**: When you right-swipe to pin a note on iPhone or Mac, `Memoire-Sync` reads that state and writes optional `pinned: true` (emitted as `pinned: yes` at build time). If the note body's `name | value` table explicitly sets `| pinned | no |`, the table value takes precedence and overrides the native pin.
- **Apple Notes native tags**: Native Notes tags are read directly (leading `#` stripped), stored in the snapshot `tags` array, and aggregated onto the Tags page during build.

## Client-Side Media Compression, Attachment Policy, and Incremental Matching

### Images and Galleries

- Before Base64 encoding or sending note HTML to the WebKit bridge, `Memoire-Sync` replaces inline `data:image/...` payloads natively with a lightweight `1x1` GIF placeholder (`data:image/gif;base64,R0lGODlhAQABAAAAACw=`), preventing multi-photo WebKit OOM crashes while keeping placeholder counting aligned with `DATA_IMAGE_RE` (`/data:image\//i`).
- Static images (JPEG, PNG, HEIC, HEIF, WebP, AVIF, TIFF, BMP, etc.) are processed on-device: when width or height exceeds `1920px`, the longer edge is scaled proportionally to `1920px`, then converted to JPEG (quality `0.85`) with EXIF metadata stripped.
- GIF images keep their original bytes and animation without transcoding to JPEG, and are capped at `15 MB` (`15728640` bytes); oversized GIFs abort the sync with a dialog recommending optimization or an external link.
- Media files are named and deduplicated by their lowercase 32-character MD5 hash under `notes-export/media/<32-char-md5>.<ext>`.
- All `<img>` tags in `body` HTML are rewritten to `moire-media://media/<32-char-md5>.<ext>`, eliminating embedded `data:image/` Base64 payloads.
- Consecutive image-only blocks with no non-whitespace text render as `::moire-gallery` sections in the fused `markdown` field; single images render as `![](moire-media://media/<32-char-md5>.<ext>)`.

### Non-Image Attachments

- Common non-image extensions (`@isKnownFileExt`, including `.md`, `.json`, `.yaml`, `.xml`, `.html`, `.rtf`, `.svg`, source code, and archives) bypass `getImages(att)` image detection.
- Only non-image extensions matching `assetModules` in `src/lib/server/content.ts` (`@isAllowedUploadExt`) are uploaded: `pdf`, `m4a`, `mp3`, `aac`, `wav`, `ogg`, `oga`, `mp4`, `m4v`, `mov`, `webm`, `zip`, `csv`, `txt`, `doc`, `docx`, `xls`, `xlsx`, `ppt`, `pptx`, `key`, `numbers`, `pages`, `bin` (`.svg` is excluded from allowed uploads). Accepted files are uploaded to `notes-export/media/attachments/<32-char-md5>.<ext>`.
- Non-image extensions outside that upload whitelist (such as `.svg`, `.md`, `.json`, `.rtf`) are rejected before upload and abort the sync with a dialog so Cloudflare Pages builds never fail on unbundled assets.
- The per-file limit is `15 MB` (`15728640` bytes), applying to both non-image attachments and GIFs. When exceeded, the Shortcut displays a dialog recommending an external link and aborts the sync.
- If an attachment hashes to the empty-file MD5 (`d41d8cd98f00b204e9800998ecf8427e`), iCloud has not downloaded it locally yet; the Shortcut prompts you to open the note in the Notes app and retry.

### Incremental Reuse, Internal Links, and Rename Aliases

- The all-notes precheck loop collects compact delimited metadata records in a single join pass outside the loop before computing the local MD5 fingerprint.
- Each run first checks repository visibility via `GET /repos/{owner}/{repo}` (reading `private`) before fetching the branch ref or uploading media blobs, then fetches the full Git tree at `HEAD` (aborting if `truncated === true`) and indexes blob SHAs for `notes-export/media/**`, `public-notes.json`, and `note-routes.json`.
- `notes-export/public-notes.json` and `notes-export/note-routes.json` are read via `GET /git/blobs/{sha}` to bypass the `1 MB` limit of GitHub's `/contents/` endpoint.
- Snapshot matching compares `created` / `modified` timestamps at **whole-second granularity** (`Math.floor(Date.parse(iso) / 1000)`) so Mac millisecond timestamps and iOS whole-second timestamps never ping-pong or falsely trip rollback checks. Menu URLs safely `decodeURIComponent` percent-encoded CJK segments (while still rejecting encoded traversal), and custom `slug` values are normalized with NFC.
- Matching first pairs notes by `(sectionKey, createdSec, name)`, then falls back to a unique `createdSec` to track renames or cross-section moves. If a locally matched note has an older modified second than the remote record, the Shortcut aborts and asks you to wait for iCloud sync so newer remote content is not rolled back. For the root `index` note, this timestamp rollback check applies only when continuing the same `shortcuts-cherri` root note (matching normalized `root_folder` name and `createdSec`), so first-sync migration from the starter demo allows an older local `index` timestamp.
- When dirty notes exist (`todoCount > 0`), `Memoire-Sync` converts **all** dirty notes in a single batched `note-processor.js` WebKit call (sharing one `DOMParser` instance per note and single-pass entity decoding) **before** uploading any media or attachment blobs. Any table containing lock keys (`password`, `密码`, `locked`, `锁定`, `private`) without a valid `name | value` header row (or delimiter row / matching cell count for pipe tables) or with an empty password aborts sync. Password cells preserve special Markdown characters verbatim. If any note uses password/lock settings on a **Public** repository, `lockedPublicSlot` aborts sync with zero blobs uploaded and no Git commit created (see [Note password protection](./configuration.md#note-password-protection)).
- When an unchanged note matches on whole-second `modified`, `name`, `pinned`, and `tags`, and all referenced media and attachments already exist in the remote Git tree, the prior record is reused without re-uploading (preserving the remote `created`/`modified` precision).
- Uploaded blob SHAs are persisted to `iCloud Drive/Shortcuts/memoire-sync-blobs.json` (read silently without prompting if absent) so interrupted multi-photo uploads resume without re-uploading completed blobs; every 25 newly uploaded blobs in one session pauses `1s` to respect GitHub secondary rate limits. The cache resets to `"{}"` after `PATCH /git/refs/heads/<branch>` succeeds (or clears automatically if `POST /git/trees` reports a stale/missing blob SHA).
- When a note is renamed or moved, its existing `id` / `uuid` is preserved and the previous canonical path is appended to `aliases` in `notes-export/note-routes.json` to keep old URLs redirecting.
- **Internal note link caveat**: The build script still resolves `[label](applenotes:note/...)` / `[label](x-coredata://...)` links on the `note.markdown` path, but only when the target note already carries a real UUID/PK (for example, legacy notes migrated from the Mac exporter). Notes created and synced solely via Apple Shortcuts do not expose Notes UUIDs and cannot serve as `applenotes:` internal link targets.

## Atomic Commits and Safeguards

- **Single atomic commit & standalone snapshot blob**: Changes are written in one commit (`sync(notes): <summary>`) via the Git Data API (`POST /git/blobs` -> `POST /git/trees` -> `POST /git/commits` -> `PATCH /git/refs/heads/<branch>`), touching only `notes-export/**` (`public-notes.json`, `note-routes.json`, and new media/attachments). When `public-notes.json` changes, it is uploaded as a standalone Git blob (`POST /git/blobs`) and injected via `__MOIRE_PUBLIC_NOTES_BLOB_SHA__` instead of inlining multi-MB JSON into `POST /git/trees`. `site.config.json` and all other repository paths are not modified.
- **Automatic `409`/`422` non-fast-forward retry**: If `PATCH /git/refs/heads/<branch>` fails (for example, due to a concurrent `/settings/` push), `Memoire-Sync` re-fetches `ref -> commit -> tree`, re-runs `index_tree` and `build_commit` (reusing already-uploaded blob SHAs including `public-notes.json`), and retries once. If `public-notes.json` or `note-routes.json` itself changed concurrently on another device, the Shortcut pauses safely without clobbering remote edits (keeping uploaded blob SHAs cached for the next run).
- **Upfront duplicate-URL check**: Before committing, `snapshot-planner.js` checks for duplicate normalized note URLs within the same section (for example, two notes resolving to `/blog/my-note/`) and aborts with an error asking you to rename one note or assign a custom `slug` in a `name | value` table.
- **Orphan media cleanup**: Any `notes-export/media/**` file referenced by the previous snapshot but no longer referenced by any public note is deleted in the same Git tree commit using `sha: null` (manual files not listed in the previous snapshot are left untouched).
- **First-sync / new-section preview & drop confirmation**: On your first `shortcuts-cherri` sync and whenever a new section appears compared with the previous snapshot, `Memoire-Sync` shows a confirmation preview listing target repository visibility (`Private` or `Public`), sections, note counts, and up to 2 sample titles, reminding you to verify no identically named private folder matched. It combines with drop protection (if the previous snapshot had `>= 2` public notes and the current count drops by `> 50%`, or any previously non-empty section disappears), and explicitly notes that confirming updates only the remote GitHub snapshot and does not delete notes in Apple Notes. When invoked with Shortcut input `"auto"`, drop confirmation pauses with a non-blocking notification instead of blocking behind a modal prompt. On your first sync over the starter demo, confirming replaces the demo notes and automatically prunes all 6 starter images in one commit.
- **Silent no-op and transient network error banners**: `notify_on_noop` defaults to `false` (no prompt when unchanged) and `silent_network_errors` defaults to `true`, so transient network or GitHub API failures (`repoMeta`, `ref`, `commit`, `tree`, `blob`, `newTree`, `newCommit`, `patch`) display a non-blocking banner (`Sync paused: ...`) instead of a modal alert—ideal for iOS Personal Automations triggered "When Notes closes". Pass Shortcut input `"manual"` to force modal `alert()` dialogs on network errors, `"auto"` to force non-blocking banners, or `"force"` to bypass local fingerprint precheck. Configuration mistakes (missing token/owner/repo, missing/duplicate root `index`, locked note on Public repo, unsupported format or `> 15 MB` attachment) still show modal alerts.

## Snapshot Format and Backward Compatibility

`notes-export/public-notes.json` stays backward compatible while accepting optional extension fields written by `Memoire-Sync`:

| Field | Optional | Description |
| --- | --- | --- |
| `exporter` | Optional | Shortcut writes `"shortcuts-cherri"` |
| `root` / `sections` | Required | Root folder and allowlisted direct child sections with their notes |
| `note.body` | Required | HTML body; Shortcut output uses `moire-media://media/<32-char-md5>.<ext>` references with no `data:image/` Base64 |
| `note.markdown` | Optional | Shortcut's fused Markdown combining `Markdown Body`, anchored HTML tables, `::moire-gallery`, `![](moire-media://media/<32-char-md5>.<ext>)`, and raw `menu \| url \| type` / `name \| value` pipe tables, with headings and indented code fences restored |
| `note.pinned` | Optional | Boolean from Apple Notes native right-swipe pin |
| `note.tags` | Optional | Array of native tags with leading `#` stripped |
| `note.attachments` | Optional | Attachment metadata array, compatible with `media/attachments/<32-char-md5>.<ext>` |

Compatibility behavior in `scripts/notes/build-content-from-export.mjs`:

- If `note.markdown` is present and non-empty, it is preferred: `moire-media://media/...` references (including images inside `::moire-gallery`) are copied into `content/media/` and rewritten to relative paths. Otherwise the script falls back to `htmlToMarkdown(note.body, ...)`.
- `slug` extraction accepts `name | value` settings from both HTML tables and Markdown pipe tables.
- When a non-`index` note has `note.pinned === true`, frontmatter `pinned: yes` is emitted; `src/lib/server/content.ts` applies the native pin when the table does not explicitly specify `pinned`, and honors `| pinned | no |` when set.
- The converter still emits `content/.moire-manifest.json` (build-time SHA-256 ownership manifest) and `content/.moire-reconcile.json` (report-only diff/reconciliation plan that does not auto-delete files).

## Build, Signing, and Authorization

### GitHub Fine-grained PAT

`Memoire-Sync` needs read/write access to your repository (`<your-username>/memoire`). When creating a fine-grained personal access token:

- **Repository access**: Must include your target repository (`<your-username>/memoire`).
- **Permissions**: Set `Contents` to **`Read and write`**.

If `GET /git/ref/heads/<branch>` returns `Not Found` when running the Shortcut, double-check the repository scope and `Contents: Read and write` permission first. Never write tokens or passwords into the repository, docs, logs, or URLs.

### Install from GitHub Releases (Recommended)

Most users do not need Cherri installed locally. Download the blank, publicly signed Shortcut (latest release) directly on iPhone or Mac from GitHub Releases:

- [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut)

Release packages are compiled with `MEMOIRE_SKIP_LOCAL_CONFIG=1 MEMOIRE_SIGN_MODE=anyone node shortcuts/build.mjs`: `github_token` and `github_owner` are empty, while non-sensitive defaults (`github_repo="memoire"`, `github_branch="main"`, `root_folder="Memoire"`) stay filled in. After importing, fill in `github_token` and `github_owner` (plus `github_repo` or `root_folder` if customized) at the top of the Shortcut and run it once.

### Local Build and Signing

To compile and sign `shortcuts/memoire-sync.cherri` locally on macOS with Cherri v3.0.0 installed (`~/.local/bin/cherri`), run:

```sh
pnpm shortcut:build
```

This runs `node shortcuts/build.mjs` and writes the output to `shortcuts/dist/<name>.shortcut` (`Memoire-Sync.shortcut` by default, or matched `configSource` / `MEMOIRE_SHORTCUT_NAME`):

- Local signing runs `/usr/bin/shortcuts sign --mode people-who-know-me` (override with `MEMOIRE_SIGN_MODE`; `anyone` is permitted only when `MEMOIRE_SKIP_LOCAL_CONFIG=1`), with output permissions set to `0600` (`AEA1` header).
- Local builds never read `NoteStore.sqlite` and bind zero parent/child folder UUIDs. `shortcuts/build.mjs` reads local `Shortcuts.sqlite` in order (`Memoire-Sync` → `Moire-Blog-Sync`) to preserve existing top-level values, aligns the output filename and `#define name` with the matched shortcut (override with `MEMOIRE_SHORTCUT_NAME`), and honors `MEMOIRE_*` environment variables (`MEMOIRE_GITHUB_TOKEN`, `MEMOIRE_GITHUB_OWNER`, `MEMOIRE_GITHUB_REPO`, `MEMOIRE_GITHUB_BRANCH`, `MEMOIRE_API_PROXY`, `MEMOIRE_BOT_NAME`, `MEMOIRE_BOT_EMAIL`, `MEMOIRE_ROOT_FOLDER`). When `MEMOIRE_SKIP_LOCAL_CONFIG=1`, it skips `Shortcuts.sqlite` completely and emits a blank `shortcuts/dist/Memoire-Sync.shortcut`. `root_folder` defaults to `Memoire`.
- After compilation, `shortcuts/build.mjs` assigns **deterministic MD5-derived UUID v4 values** to every action that produces output or triggers privacy prompts (including `documentpicker.save` and `notification`), remaps `GroupingIdentifier` and `OutputUUID` references (rejecting raw duplicate UUIDs), pins `minClientVersion >= 2025`, and consolidates cache writes so iOS/macOS **Always Allow** permissions persist across runs and future rebuilds.
- The `root_folder` value is patched directly into the compiled action's `WFTextActionText` parameter as literal text after Cherri compilation—never interpolated into Cherri source before compiling—so special characters cannot break compilation or trigger variable interpolation.
- `shortcuts/dist/` is listed in `.gitignore` so signed packages containing local credentials or configuration are not committed.
- To produce a blank template without reading `Shortcuts.sqlite` or `MEMOIRE_*` config environment variables, run the command below (it retains the default literal placeholders from `shortcuts/memoire-sync.cherri`: empty `github_token` and `github_owner`, and defaults `github_repo="memoire"`, `github_branch="main"`, `api_proxy`, `bot_name`, `bot_email`, `root_folder="Memoire"`):

```sh
MEMOIRE_SKIP_LOCAL_CONFIG=1 MEMOIRE_SIGN_MODE=anyone node shortcuts/build.mjs
```

On Linux (or anywhere without `/usr/bin/plutil` and `/usr/bin/shortcuts sign`), pass `--verify-only` (or `MEMOIRE_VERIFY_ONLY=1`) to compile with Cherri and validate the workflow plist via Python 3 `plistlib` without signing:

```sh
MEMOIRE_SKIP_LOCAL_CONFIG=1 node shortcuts/build.mjs --verify-only
```

> **Upgrading `Memoire-Sync`:** Because installed Shortcuts on iPhone/Mac are local signed copies, re-import the latest GitHub Release or re-run `pnpm shortcut:build` on Mac whenever `shortcuts/` updates. Choose **Replace** (not *Keep Both*) when importing so existing action-level **Always Allow** permissions and your **When Notes closes** personal automation binding stay intact.

Never share a `.shortcut` file that contains a personal token or local configuration.

### Top Shortcut Configuration Variables

| Variable | Description |
| --- | --- |
| `github_token` | Fine-grained PAT with `Contents: Read and write` |
| `github_owner` | GitHub username or organization |
| `github_repo` | Default `memoire` |
| `github_branch` | Default `main` |
| `api_proxy` | Default `https://api.github.com` (`https` only, no query string or fragment) |
| `bot_name` / `bot_email` | Git commit author identity (default `github-actions[bot]`) |
| `root_folder` | Apple Notes public parent folder name (default `Memoire`, zero folder UUIDs bound). Local builds preserve any custom value from `Memoire-Sync` in `Shortcuts.sqlite` and honor `MEMOIRE_ROOT_FOLDER`; blank template mode (`MEMOIRE_SKIP_LOCAL_CONFIG=1`) keeps the `Memoire` default. Patched post-compile as literal `WFTextActionText`, so renaming the parent folder only requires editing this field without rebuilding |
| `notify_on_noop` | Default `false` (exits silently when there are no changes) |
| `enable_local_precheck` | Default `true` (caches the MD5 fingerprint of `root_folder/index` and allowlisted non-draft notes in `iCloud Drive/Shortcuts/memoire-sync-cache.txt` so closing Notes without changing public notes exits with 0 network requests; pass `"force"` as Shortcut input to bypass and reconcile with GitHub) |
| `silent_network_errors` | Default `true` (shows a non-blocking banner on transient network / GitHub API errors instead of a modal `alert()`; pass Shortcut input `"manual"` to force modal alerts, or `"auto"` to force non-blocking banners and pause cleanly on drop confirmations) |

### iPhone Automation Setup (Optional)

1. Import `Memoire-Sync.shortcut` into the Shortcuts app on iPhone and run it once manually to confirm permissions and the first commit.
2. Optionally, in **Automation**, create a personal automation with trigger **App -> Notes -> Is Closed**, set it to **Run Immediately**, and choose `Memoire-Sync` as the action (optionally passing text `"auto"` as input so drop confirmations also pause with a banner instead of blocking). With `enable_local_precheck = true`, closing Notes after editing only private notes exits immediately with **0 network requests**; it only contacts GitHub and commits when public notes change (Cloudflare Pages Free includes 500 builds/month).
3. Keep `notify_on_noop = false` and `silent_network_errors = true` so browsing Notes without changes or temporary offline runs do not interrupt you with modal pop-ups.

## Optional Fallback: macOS LaunchAgent

If you are not using `Memoire-Sync`, you can still run the legacy macOS 10-minute LaunchAgent sync job (`io.memoire.notes-sync`).

> **Single-publisher warning**: Do not run `Memoire-Sync` and the macOS LaunchAgent at the same time. Once you switch to the Shortcut as your single publishing source, immediately uninstall the LaunchAgent on your Mac:
>
> ```sh
> pnpm notes:agent:uninstall
> ```

### Install and Manual Commands

Initialize the LaunchAgent on a new Mac:

```sh
git clone https://github.com/<your-username>/memoire.git
cd memoire
node scripts/notes/setup-macos-sync.mjs --root "Memoire"
```

Once installed, `launchd` runs the following at login and every `StartInterval` seconds (default `600` seconds / 10 minutes). Note that `setup-macos-sync.mjs --root` passes `--root` only to the initial export; the rendered LaunchAgent plist (`scripts/notes/launchd/io.memoire.notes-sync.plist`) invokes `publish-macos-notes.mjs --push true` without `--root`, so scheduled runs fall back to `MEMOIRE_NOTES_ROOT` or the default `rootFolder` (`Memoire`) in `publish-macos-notes.mjs` unless you edit the plist or the script default:

```text
<node path> scripts/notes/publish-macos-notes.mjs --push true
```

Common management and manual publish commands:

```sh
pnpm notes:publish          # commit snapshot changes locally only
pnpm notes:publish:push     # commit and push to origin/main when changed
pnpm notes:agent:install    # install or reload the LaunchAgent
pnpm notes:agent:restart    # reload the LaunchAgent
pnpm notes:agent:status     # inspect LaunchAgent status
pnpm notes:agent:uninstall  # uninstall the LaunchAgent
```

Adjust the run interval, root folder override, or drop threshold:

```sh
MEMOIRE_NOTES_INTERVAL=1800 pnpm notes:agent:install
MEMOIRE_NOTES_ROOT="Memoire" MEMOIRE_NOTES_INTERVAL=1800 node scripts/notes/setup-macos-sync.mjs
MOIRE_NOTES_MAX_DROP_RATIO=0.8 pnpm notes:publish:push
```

Logs and diagnostics:

```sh
tail -n 100 logs/launchd.out.log
tail -n 100 logs/launchd.err.log
cat logs/notes-export-last.json
cat logs/notes-publish-last.json
```

### Fallback Safeguards and Diagnostics

The LaunchAgent fallback keeps the following safeguards:

- **Branch and staging gates**: Requires the current branch to be `main`, refuses unrelated staged files before and after publishing, and stages only `notes-export/` (`public-notes.json`, `media/`, `note-routes.json`).
- **Draft folder & `.svg` skipping**: `scripts/notes/export-macos-notes.mjs` skips `_`-prefixed child folders (in addition to `_`-prefixed note titles) unless drafts are explicitly included, and excludes `.svg` attachments from exported snapshots.
- **Candidate staging, swap, and failure cleanup**: Exports first write to candidate files `logs/public-notes.candidate.json` and `logs/note-routes.candidate.json`. If export or health checks fail (`exportDiagnostics.status !== "ok"`, or note/tag/attachment/image counts drop past `MOIRE_NOTES_MAX_DROP_RATIO`, default `0.5`), newly written media and candidate files are cleaned up without modifying the existing snapshot. Once checks pass, `note-routes.json` and `public-notes.json` are swapped via two separate `renameSync` calls (there is no multi-file rollback if the second rename fails), followed by pruning unreferenced media.
- **Pre-push `remote/main..HEAD` check and offline retry**: Before exporting and pushing with remote sync enabled (the default), the script runs `git fetch` and `git pull --rebase origin main` (aborting cleanly via `git rebase --abort` on conflict), then verifies that every file touched by commits in `remote/main..HEAD` lies under `notes-export/`. If an earlier offline run left export-only commits unpushed, the next no-change run automatically rebases, re-checks, and pushes them.
- **SQLite WAL idle precheck & Shortcut parity**: `export-macos-notes.mjs` tracks `NoteStore.sqlite` / `-wal` `mtime` and size in `logs/notes-export-state.json` to skip spawning JXA when Notes is unchanged (bypass with `--force`), floors timestamps to whole seconds, names media by MD5, and reads `ZISPINNED` once via `sqlite3 -readonly -json` to stay aligned with `Memoire-Sync`.
- **Dedicated diagnostic files**: `exportDiagnostics` is attached to the snapshot object (`notes-export/public-notes.json`), while full export run logs and runtime statistics are written to `logs/notes-export-last.json`. `logs/notes-publish-last.json` records the last changed publish result (health summary, pruned file count, commit hash, and push status); no-op runs exit without updating `logs/notes-publish-last.json`. If a run fails, `launchd` retries at the next interval.
