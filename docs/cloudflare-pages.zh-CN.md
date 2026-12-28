<p align="center">
  <a href="./cloudflare-pages.md">English</a> · <strong>简体中文</strong>
</p>

# Cloudflare Pages 部署

默认的 `Memoire-Sync` 快捷指令（iPhone/Mac）和可选的 macOS Apple Notes 导出器都只将 `notes-export/**` 推送到你的仓库（`<your-username>/memoire`）的 `main` 分支。

| 仓库 | 分支 | 公开地址 |
| --- | --- | --- |
| `<your-username>/memoire` | `main` | `https://example.com`（你的自定义域名或 Pages 域名） |

## Cloudflare Pages 设置

Memoire 站点使用以下设置：

- Production branch：`main`
- Build command：`pnpm verify`
- Build output directory：`build`
- Root directory：仓库根目录
- Node.js 版本：`22`（`.node-version` 已设为 `22` 供平台自动识别；`package.json` 要求 `engines.node` 为 `^22.17.0 || >=24`）
- `VITE_SITE_URL`：不需要；站点域名由 `/settings/` 和 `site.config.json` 控制
- `BASE_PATH`：不设置（用于自定义域名或根路径 Pages 站点）
- `GITHUB_TOKEN`：具 `Contents: Read and write` 权限的 fine-grained GitHub token
- `SETTINGS_PASSWORD`：登录 `/settings/` 时所需的管理员密码
- `GITHUB_REPOSITORY`：`/settings/` **必填**，设为 `<your-username>/memoire`（`static/_worker.js` 无默认回退仓库，未设置会返回 HTTP `501` `Missing GITHUB_REPOSITORY.`）
- `GITHUB_BRANCH`：`main`（默认）

`GITHUB_TOKEN` 和 `SETTINGS_PASSWORD` 是 Cloudflare 仅服务端可见的环境变量。不要将它们提交到仓库、前端代码或 URL 中。设置 API 仍然只能修改所配置分支上的 `site.config.json`。

`pnpm verify` 仅执行**一次** `pnpm run notes:prepare`，随后依次运行测试、类型检查、构建与产物校验：

```sh
pnpm run notes:prepare && pnpm test && pnpm run check:only && pnpm run build:only && pnpm test:build
```

单独运行 `pnpm check` 或 `pnpm run build` 时，仍会通过 `precheck` / `prebuild` 触发 `pnpm run notes:prepare`。`notes:prepare` 执行：

```sh
node scripts/notes/build-content-from-export.mjs --in notes-export/public-notes.json --content content --clean true && node scripts/images/generate-responsive-media.mjs --content content
```

这意味着 Cloudflare 会在 SvelteKit 静态构建前根据已提交的 `notes-export/public-notes.json` 快照一次性重新生成 `content/**` 与响应式 WebP 衍生图。

`.github/workflows/verify.yml` 与 `.github/workflows/pages.yml` 均会向 `pnpm verify` 传入 `MEMOIRE_REPO_PRIVATE: ${{ github.event.repository.private }}`。当 `MEMOIRE_REPO_PRIVATE=false`（公开仓库）时，若任一生效笔记包含密码或锁定设置，`scripts/notes/build-content-from-export.mjs` 会中止构建。使用共享 `locked: yes` 笔记（`MOIRE_NOTES_PASSWORD`）的私有仓库还应将 `MOIRE_NOTES_PASSWORD` 添加到 GitHub 仓库的 Actions Secrets，以便 `.github/workflows/verify.yml` 在 CI 中正常通过。

## 部署边界

Cloudflare Pages 直接监听 `<your-username>/memoire` 的 `main` 分支；成功推送后会开始一次新的 Cloudflare 构建。`.github/workflows/verify.yml` 在推送和 PR 时仅运行 `pnpm verify`，不执行部署。

### 可选 GitHub Pages 工作流

`.github/workflows/pages.yml` 为**公开仓库**（不含密码锁笔记或 `_` 草稿）提供可选的 GitHub Pages 静态部署（GitHub Pages 不运行 `static/_worker.js`，因此 `/settings/` 会进入只读交互预览模式，支持实时试调配色并一键复制 `site.config.json`）：

1. 打开 `Settings -> Pages -> Build and deployment -> Source: GitHub Actions`。
2. 打开 `Settings -> Secrets and variables -> Actions -> Variables`，添加 `ENABLE_GITHUB_PAGES=true`。
3. 打开 `Actions -> Deploy GitHub Pages`，手动点击一次 `Run workflow`（或向 `main` 推送一次提交）。
4. GitHub Pages 上的 `/settings/` 会进入只读交互预览模式（可在线试调配色并一键复制 `site.config.json` 提交到 Git；浏览器直接写回仓库需使用 Cloudflare Pages）。

每次推送到 `main`（或手动触发 `workflow_dispatch`）时，工作流会在 CI 工作区自动配置项目或用户 Pages 的 `site.domain` 与 `BASE_PATH`，携带 `MEMOIRE_REPO_PRIVATE` 运行 `pnpm verify` 并发布 `build/`。

## 浏览器缓存与安全响应头

`static/_headers` 与 Advanced Mode Worker（`static/_worker.js`）都会添加以下基线安全响应头：

```text
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
```

同时为 `/_app/immutable/*`（Worker 中仅针对成功响应）添加以下缓存响应头：

```text
Cache-Control: public, max-age=31536000, immutable
```

SvelteKit 会为这些构建产物使用包含内容哈希的文件名，其中包括 CSS、JavaScript 和打包的媒体文件，因此新部署会产生新的 URL。HTML、设置 API 响应和不带指纹的静态资源继续使用 Cloudflare 的常规策略，不会缓存一年。

## 构建校验与静态性能

- **验证流水线（`pnpm verify`）**：仅执行一次 `notes:prepare`，随后依次运行 `pnpm test`、`pnpm run check:only`、`pnpm run build:only` 与 `pnpm test:build`。`scripts/test-build-output.js` 会验证 `search.json`、检查 `_headers` 中的 `X-Content-Type-Options: nosniff`、确认 `sitemap.xml` 排除 `/search/`，并校验 `og:image` meta 标签为合法 `https://` URL 且无重复 `BASE_PATH`。
- **按需加载 `/search.json`**：`/search/` 输出 `<meta name="robots" content="noindex" />`（不包含在 `sitemap.xml` 中），改为按需拉取 `/search.json`，避免把完整索引内嵌进页面 HTML。
- **25 MiB 单文件上限**：`scripts/test-build-output.js` 会校验 `build/` 中每个文件不超过 Cloudflare Pages 的 `25 MiB`（`25 * 1024 * 1024` 字节）单文件限制。
- **不入库的构建期 `content/`**：`content/` 已加入 `.gitignore`，每次构建前由 `notes:prepare` 从 `notes-export/public-notes.json` 重新生成，避免生成的 Markdown、WebP 图片和协调报告膨胀 Git 历史。
- **按需 Worker 路由（`static/_routes.json`）**：仅将 `/api/settings*` 交由 Pages Worker 处理；预渲染 HTML、Feed、Sitemap、媒体与其他静态资源全部由 Cloudflare CDN 边缘直接返回。
- **长期不可变缓存（`static/_headers`）**：为带内容哈希的 `/_app/immutable/*` 资源设置一年 `immutable` 浏览器缓存，并附带 `X-Content-Type-Options` 与 `Referrer-Policy` 基线安全响应头。
- **带缓存的响应式 WebP 媒体**：`scripts/images/generate-responsive-media.mjs` 会将候选宽度（`640`、`960`、`1280`、`1920` px）过滤为小于 `originalWidth` 的档位（小图则回退为 `[originalWidth]`），在移除 Sharp `{ unlimited: true }` 选项后通过 `node_modules/.cache/imagetools/moire-responsive-media-v1`（可通过 `MOIRE_MEDIA_CACHE_DIR` 覆盖）下的 `.meta.json` 缓存复用未变动图片；对于 32 位小写十六进制 MD5 文件名，缓存按 `sourceSize` 匹配而不校验 `sourceMtimeMs`，避免 CI 检出重置时间戳导致重复转码。`src/lib/server/content.ts` 会排除 `/content/media/*.{avif,heic,heif,jpeg,jpg,png,webp}` 原始位图和 `/content/responsive-media/**` 的直接拷贝，因此 `build/` 只打包 WebP 衍生图而不包含原始位图；`scripts/test-build-output.js` 会显式断言 `build/` 中不含 `.heic`/`.heif` 文件。
- **客户端悬停预加载**：`src/app.html` 在 `<body>` 上启用了 `data-sveltekit-preload-data="hover"`，加快站内链接切换。
- **`inert` 图片灯箱**：打开文章图片灯箱时，`<main class="site-frame">` 会设为 `inert` 并锁定页面滚动，支持 `Escape`、`ArrowLeft`、`ArrowRight` 与左右滑动切换，关闭后自动把焦点归还给原图片链接。

## 网页设置（`/settings/`）

点击页脚中的**作者名**（蒙田风格的隐蔽入口）即可进入 `/settings/`。它通过 `/api/settings` 的 Cloudflare Pages Function，只将设置保存到所配置分支上的 `site.config.json`。

当 `/api/settings/session` 返回 HTTP `404`、`405` 或非 JSON 响应（例如不运行 `static/_worker.js` 的 GitHub Pages）时，`/settings/` 会进入只读交互预览模式：访客可实时体验 5 套配色预设、取色器、对比度提示与显示开关，并点击 `Copy site.config.json` 一键复制配置提交至 Git。浏览器直接写回仓库仍依赖 Cloudflare Pages（需配置 `GITHUB_REPOSITORY`、`GITHUB_TOKEN` 与 `SETTINGS_PASSWORD`）。

保存时必须配置 `GITHUB_REPOSITORY`、`GITHUB_TOKEN` 以及以 `SETTINGS_PASSWORD` 存储在 Cloudflare 中的管理员密码。成功登录后，Worker 会创建一个有效期为八小时、经 HMAC 签名并带有 `HttpOnly`、`Secure`、`SameSite=Strict` 属性的 Cookie（`memoire_settings_session`）。配置的密码不会存储在浏览器、`site.config.json` 或静态站点构建产物中。在会话过期前，保存操作会使用已签名会话，不会再次要求输入密码。

网页表单可控制站点级设置：

- 标题、作者、描述、域名（`site.domain`）、可选语言（`site.lang`，默认 `en`，例如 `zh-CN`）、Logo emoji 和从右到左文字；
- Twitter、Instagram、GitHub、YouTube、Mastodon 和公开邮箱；
- 背景、正文、次要文字和链接颜色；
- 使用正向语义标签的二维码、Tags、Archive、文件夹名称、上一篇/下一篇、页脚和元数据显示开关（如 `Show QR code link`、`Show tags link`、`Show archive link` 等，表单随附 `features.usePositiveToggles=1`；`static/_worker.js` 仍兼容旧版 `hide*` 字段）。

`src/hooks.server.ts` 会在服务端将 `site.lang`、计算后的 SSR `color-scheme`（背景相对亮度 `< 0.35` 时为 `dark`，否则为 `light`）以及主题 CSS 变量直接注入 `<html>`，以 `:root` 作为唯一数据源。设置页同时提供未保存变更提示、正文与背景对比度低于 `4.5` 时的内联提示，以及成功提示的关闭按钮和 5 秒自动消失。

### 配色预设与实时预览

`/settings/` 内置五套 Montaigne/Memoire 配色预设：

| 预设 | 说明 | 背景 | 正文 | 次要文字 | 链接 |
| --- | --- | --- | --- | --- | --- |
| `Warm Paper · Amber` | 默认 | `#fffef2` | `#000000` | `#555555` | `#DDA832` |
| `Warm Paper · Crimson` | Classic Moire | `#fffef2` | `#000000` | `#555555` | `#fa2f41` |
| `Montaigne · Pure Blue` | `montaigne.io` | `#ffffff` | `#000000` | `#555555` | `#1F64CC` |
| `Xuan Paper · Pine` | Botanical | `#f6f5ef` | `#1b211d` | `#5a645e` | `#2d6a4f` |
| `Night · Warm Ink` | Dark | `#151514` | `#eae7df` | `#9c998f` | `#e0ad45` |

- **一键恢复默认**：当前配色与 `Warm Paper · Amber` 不同时，会显示 **Reset to default** 按钮，一键还原默认四色。
- **双控件色彩输入**：每项颜色同时提供原生 `<input type="color">` 取色器和 Hex 文本框（支持 3、4、6 或 8 位十六进制色值）。
- **实时预览与自适应 `color-scheme`**：调整颜色会即时更新当前页面的 `--page-bg`、`--text`、`--secondary` 和 `--accent`；当背景相对亮度低于 `0.35` 时，根元素 `color-scheme` 会切换为 `dark`（否则为 `light`），使深色模式下的原生复选框和滚动条同步适配。

### 与 `Memoire-Sync` 的文件边界

Apple Notes 的 `index` 仍然负责导航和内容结构。`Memoire-Sync` 只写入 `notes-export/**`（并删除上一份快照曾引用但当前已孤立的 `notes-export/media/**`），而 `/settings/` 只写入 `site.config.json`，两条链路不存在任何文件重叠。若使用可选的 macOS 发布脚本（`scripts/notes/publish-macos-notes.mjs`），它会在提交 `notes-export/**` 后、推送前运行 `git pull --rebase origin main`（重试未推送提交时亦然），避免网页保存的设置提交与后续快照推送产生冲突。
