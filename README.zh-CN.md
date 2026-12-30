<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

# Memoire

**把 Apple Notes 变成一处安静的静态个人网站。**

在 iPhone 或 Mac 上写作，通过独立快捷指令 `Memoire-Sync` 将公开笔记直推 GitHub，再由 Cloudflare Pages（或可选的 GitHub Pages）完成构建与边缘分发。

<p align="center">
  <a href="https://guoyingwei6.github.io/memoire/"><strong>在线演示</strong></a>
  ·
  <a href="https://github.com/new?template_owner=guoyingwei6&amp;template_name=memoire&amp;visibility=private"><strong>创建私有仓库</strong></a>
  ·
  <a href="https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut"><strong>下载快捷指令</strong></a>
  ·
  <a href="#快速开始"><strong>快速开始</strong></a>
  ·
  <a href="#自定义与个性化"><strong>自定义与个性化</strong></a>
  ·
  <a href="#文档"><strong>文档</strong></a>
</p>

## 预览

<p align="center">
  <img src="./docs/images/notes-to-site.jpg" alt="从本地 Apple Notes 文件夹与原生 index 表格到 Memoire 静态网站首页" width="860">
</p>
<p align="center">
  <img src="./docs/images/photo-section.jpg" alt="Memoire Photo 相册栏目" width="860">
</p>

## 核心特性

- **独立双端同步：** 在 iPhone 或 Mac 上写作并用 `Memoire-Sync` 直推 GitHub，无需常驻开机的 Mac；支持静默网络错误横幅、批量单次转换、`memoire-sync-blobs.json` 断点续传与 `409`/`422` 自动重试。
- **根 `index` 白名单：** 由根 `menu | url | type` 原生表格和顶部可编辑 `root_folder` 控制导航与公开栏目，`_` 前缀草稿与文件夹仅留本地。
- **富文本与媒体：** 支持 Markdown、表格、`::moire-gallery` 网格（`1920px` JPEG、去 EXIF、保留 `<= 15 MB` GIF）、`<= 15 MB` 非 SVG 白名单附件、原生标签与右滑置顶。
- **原生配置表与轻量密码锁：** 使用原生 `name | value` 表格（不使用 `---` frontmatter），支持在私有仓库上使用构建期 AES-256-GCM 单篇正文锁。
- **在线 `/settings/` 工作台：** 点击页脚作者名即可隐蔽进入，支持 `site.lang`、5 套蒙田 / Memoire 配色预设、双控件取色器、实时预览、退出登录（`Sign out`）与正向语义开关，直接保存至 `site.config.json`。
- **静态极速分发：** 预渲染静态 HTML、内容寻址缓存 WebP（最高 `1920w`）、按需加载 `/search.json`（`/search/` 标 `noindex`）、带 CORS 的 RSS、百分号编码中文 Sitemap、CSP / 安全响应头、SWR 缓存与 404。

## 快速开始

### 1. 创建私有仓库并部署

点击 [**创建私有仓库**](https://github.com/new?template_owner=guoyingwei6&template_name=memoire&visibility=private) 基于模板创建自己的仓库。GitHub 自带的绿色 **Use this template** 按钮默认创建 **Public（公开）** 仓库，请优先使用上方直链或手动切为 **Private（私有）** — Cloudflare Pages 免费支持托管 **Private** 仓库，可避免原始快照公开暴露。

将新仓库连接到 **Cloudflare Pages**：

```text
Production branch: main
Build command: pnpm verify
Build output directory: build
Root directory: repository root
```

配置 `GITHUB_REPOSITORY`（`<your-username>/memoire`），并添加仅服务端可见的 Secret：`GITHUB_TOKEN`（含 `Contents: Read and write` 的 Fine-grained PAT）与 `SETTINGS_PASSWORD`，即可启用 `/settings/`。

首次部署后，请通过 `/settings/`（**点击页脚中的作者名** — 蒙田风格的隐蔽设置入口）或直接编辑 `site.config.json`，将 `https://example.com` 替换为你的真实域名（`site.domain`），并按需设置站点语言（`site.lang`，默认 `en`，例如 `zh-CN`）。

**可选 GitHub Pages**（仅限不含密码锁笔记或 `_` 草稿的**公开仓库**）：

1. 打开 `Settings -> Pages -> Build and deployment -> Source: GitHub Actions`。
2. 打开 `Settings -> Secrets and variables -> Actions -> Variables`，添加 `ENABLE_GITHUB_PAGES=true`。
3. 打开 `Actions -> Deploy GitHub Pages`，手动点击一次 `Run workflow`（或向 `main` 推送一次提交）。
4. GitHub Pages 上的 `/settings/` 会进入只读交互预览模式（可在线试调配色并一键复制 `site.config.json` 提交到 Git；浏览器直接写回仓库需使用 Cloudflare Pages）。

详情见 [Cloudflare Pages 部署](./docs/cloudflare-pages.zh-CN.md)。

### 2. 准备 Apple Notes

先从 1 个栏目 + 1 篇笔记开始：

1. 在 Apple Notes 中新建父文件夹 `Memoire`。
2. 在 `Memoire` 下新建子文件夹 `Blog`，放入 1 篇普通笔记。
3. 在 `Memoire` 下新建根笔记 `index`。**点击备忘录工具栏的「表格」按钮创建原生 3 列表格**（请勿把 Markdown 的 `|` 竖线或 `---` 分隔行作为纯文本粘贴），填写如下内容：

| menu | url | type |
| --- | --- | --- |
| 🏠Home | / | sidebar |
| 📒Blog | /blog | sidebar |

后续随时可按需增加 `Photo`、`Tags`、`Archive`、`About` 等栏目；空栏目在包含笔记前会自动隐藏。

> **文件夹匹配与预览提醒：** `Memoire-Sync` 仅按规范化文件夹名匹配，不校验父文件夹层级，因此请保持公开栏目名与私密文件夹名区分开（例如避免在别处同时存在名为 `Blog` 的私密文件夹）。首次同步以及每次新增栏目时，`Memoire-Sync` 会弹出确认预览，列出目标仓库可见性、栏目、笔记数量和示例标题。

### 3. 安装并运行 `Memoire-Sync`

在 iPhone 或 Mac 上从 GitHub Releases 下载 [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut)（如需使用 Cherri v3.0.0 本地构建签名，也可运行 `pnpm shortcut:build`）。

打开快捷指令并填写顶部变量：

- `github_token`：限定目标仓库、具 `Contents: Read and write` 权限的 Fine-grained PAT
- `github_owner`：你的 GitHub 用户名或组织名
- `github_repo`：默认 `memoire`
- `root_folder`：默认 `Memoire`

手动运行一次 `Memoire-Sync`。首次同步覆盖示例站点时，核对预览与内容骤降保护提示并确认，即可在单次提交中替换示例笔记并自动清理全部 6 张示例图片。确认操作仅更新远端 GitHub 快照，不会删除 Apple Notes 中的笔记。

> **可选提示（iOS 自动化）：** 首次手动同步成功后，可按需设置 iOS 个人自动化「当备忘录关闭时」自动运行 `Memoire-Sync`（`notify_on_noop` 默认 `false`、`silent_network_errors` 默认 `true`，无变化静默退出，瞬态网络故障以非阻塞横幅提示）。默认开启 `enable_local_precheck`，会在本机对白名单公开笔记计算指纹；仅修改私密笔记时 **0 网络请求直接秒退**，仅在公开笔记有变动时才请求 GitHub 并提交（Cloudflare Pages Free 每月含 500 次构建额度）。已有 `Memoire-Sync` 用户升级时需在 Mac 上执行一次 `pnpm shortcut:build` 并重新导入（或导入后续 Release 包），以启用批量转换、`1x1` GIF 预剥离、`memoire-sync-blobs.json` 断点续传与 `409`/`422` 自动重试。

> **密码锁提示：** 单篇笔记密码锁只是面向个人博客的**轻量趣味/防误看开关**（例如给日常照片加个口令），**不是**用于保护高敏感机密的高强度加密。请保持仓库为 **Private（私有）**、使用规范的原生 `name | value` 表格，并注意独立静态图片/附件 URL 无服务端访问控制。详情见 [单篇笔记密码锁](./docs/configuration.zh-CN.md#单篇笔记密码锁)。

## 自定义与个性化

- **改名、新增或删除栏目：** 直接修改 `Memoire` 下的子文件夹与根 `index` 原生 `menu | url | type` 表格。每条 `url` 的首段路径匹配规范化文件夹名（如 `| ✍️Essays | /essays | sidebar |` 对应文件夹 `Essays`），无需改代码或重建快捷指令。
- **相册与网格画廊：** 路径为 `/photo/` 的栏目默认自动启用双列卡片网格（自动提取首图作 `4:3` 封面，纯图片笔记显示 `N photos` 张数）；其他任意栏目只需在文件夹内新增 `index` 笔记并写入原生表格 `| layout | grid |` 即可开启（单篇笔记内同一段落连续放 2 张及以上图片也会自动并排成双列画廊）。详见 [栏目布局与网格画廊](./docs/configuration.zh-CN.md#栏目布局与网格画廊)。
- **修改根文件夹名：** 在 Apple Notes 中重命名 `Memoire`，再更新 `Memoire-Sync` 顶部的 `root_folder`。
- **站点信息与配色：** 点击页脚作者名进入 `/settings/`（或直接编辑 `site.config.json`）修改标题、作者、`site.domain`、`site.lang`、社交链接、功能开关与 5 套蒙田 / Memoire 配色预设并实时预览。

## 常用命令

```sh
pnpm dev              # 生成构建期内容并启动本地开发服务
pnpm shortcut:build   # 构建并本地签名 Memoire-Sync.shortcut
pnpm test             # 运行内容与安全测试
pnpm check            # 执行 notes:prepare、Svelte 与 TypeScript 检查
pnpm verify           # 仅执行一次 notes:prepare，再运行 test、check:only、build:only 与 test:build
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [Apple Notes → GitHub 同步](./docs/apple-notes-github-sync.zh-CN.md) | `Memoire-Sync` 安装、媒体策略、安全保护与 LaunchAgent 回退 |
| [内容与配置](./docs/configuration.zh-CN.md) | 根 `index`、栏目、`name \| value` 元数据表、密码锁、slug 与草稿 |
| [Cloudflare Pages 部署](./docs/cloudflare-pages.zh-CN.md) | 构建参数、Secret、`/settings/`、可选 GitHub Pages、安全头与缓存 |
| [发布清单与对账](./docs/publish-manifest.zh-CN.md) | 孤儿媒体清理、对账报告与生成文件归属 |
| [Montaigne 功能对照](./docs/montaigne-parity.zh-CN.md) | 设计来源、兼容范围与历史取舍 |

## 致谢

- **[Montaigne](https://montaigne.io)** — 启发了以 Apple Notes 文件夹和 `index` 配置表发布安静极简网站的设计，项目名亦源自蒙田《随笔集》中的 *« mémoire de papier »*。
- **[Moire](https://github.com/omniomo/moire)** — 启发早期架构的开源 Apple Notes + SvelteKit 项目。
- **[Cherri](https://github.com/electrikmilk/cherri)** — 驱动独立苹果快捷指令 `Memoire-Sync` 的编译语言。

## 许可证

GPL-3.0。
