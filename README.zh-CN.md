<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

# Memoire

**把 Apple Notes 变成一处安静的静态个人网站。**

在 iPhone 或 Mac 上写作，通过独立快捷指令 `Memoire-Sync` 将公开笔记直推 GitHub，再由 Cloudflare Pages（或可选的 GitHub Pages）完成构建与边缘分发。

<p align="center">
  <a href="https://guoyingwei6.github.io/memoire/"><strong>在线演示</strong></a>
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
  <img src="./docs/images/homepage.jpg" alt="Memoire 首页" width="820">
</p>
<p align="center">
  <img src="./docs/images/photo-section.jpg" alt="Memoire Photo 相册栏目" width="820">
</p>

## 核心特性

- **独立双端同步：** 在 iPhone 或 Mac 上写作并用 `Memoire-Sync` 直推 GitHub，无需常驻开机的 Mac。
- **根 `index` 白名单：** 由根 `menu | url | type` 表格和顶部可编辑 `root_folder` 控制导航与公开栏目，`_` 前缀草稿仅留本地。
- **富文本与媒体：** 支持 Markdown、表格、`::moire-gallery` 网格（`1920px` JPEG、去 EXIF、保留 GIF）、`<= 15 MB` 白名单附件、原生标签与右滑置顶。
- **原生配置表与加密锁：** 使用原生 `name | value` 表格（不使用 `---` frontmatter）和构建期 AES-256-GCM 单篇笔记密码保护。
- **在线 `/settings/` 工作台：** 密码保护的设置页内置 5 套蒙田 / Memoire 配色预设、双控件取色器与实时预览，直接保存至 `site.config.json`。
- **静态极速分发：** 预渲染静态 HTML、带缓存的响应式 WebP、搜索（`/` 或 `⌘K`）、RSS、百分号编码中文 Sitemap 路由与 404。

## 快速开始

### 1. 使用模板并部署

点击 GitHub 上的 **Use this template** 创建自己的仓库（若计划使用密码锁笔记或 `_` 草稿，请选择 **Private** — `notes-export/public-notes.json` 以明文保存原始笔记内容）。

将新仓库连接到 **Cloudflare Pages**：

```text
Production branch: main
Build command: pnpm verify
Build output directory: build
Root directory: repository root
```

配置 `GITHUB_REPOSITORY`（`<your-username>/memoire`），并添加仅服务端可见的 Secret：`GITHUB_TOKEN`（含 `Contents: Read and write` 的 Fine-grained PAT）与 `SETTINGS_PASSWORD`，即可启用 `/settings/`。

若使用**公开仓库**且不含加密笔记或私密草稿，也可改为设置仓库变量 `ENABLE_GITHUB_PAGES=true` 通过 **GitHub Pages** 部署。详情见 [Cloudflare Pages 部署](./docs/cloudflare-pages.zh-CN.md)。

### 2. 准备 Apple Notes

创建名为 `Memoire` 的父文件夹，内含根 `index` 笔记及对应子文件夹（如 `Blog`、`Photo`）。根 `menu | url | type` 表格同时定义网站导航与同步白名单：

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

`Memoire-Sync` 仅按规范化后的文件夹显示名匹配，不校验父文件夹层级，因此请将公开栏目名与私密文件夹区分开（例如避免同时存在公开和私密的 `Blog` 文件夹）。

### 3. 安装并运行 `Memoire-Sync`

在 iPhone 或 Mac 上从 GitHub Releases 下载 [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut)（如需使用 Cherri v3.0.0 本地构建签名，也可运行 `pnpm shortcut:build`）。

打开快捷指令并填写顶部变量：

- `github_token`：限定目标仓库、具 `Contents: Read and write` 权限的 Fine-grained PAT
- `github_owner`：你的 GitHub 用户名或组织名
- `github_repo`：默认 `memoire`
- `root_folder`：默认 `Memoire`

手动运行一次 `Memoire-Sync`。首次同步覆盖示例站点时，若公开笔记数量减少超过 50% 或任一非空示例栏目被移除/清空，请确认一次性内容骤降保护提示，即可在单次提交中替换示例笔记并自动清理全部 6 张示例图片。

## 自定义与个性化

- **改名、新增或删除栏目：** 直接修改 `Memoire` 下的子文件夹与根 `index` 的 `menu | url | type` 表格。每条 `url` 的首段路径匹配规范化文件夹名（如 `| ✍️Essays | /essays | sidebar |` 对应文件夹 `Essays`），无需改代码或重建快捷指令。
- **自定义相册栏目：** 在任意栏目文件夹内新增 `index` 笔记并写入 `| layout | grid |`，即可启用网格列表与相册详情布局。
- **修改根文件夹名：** 在 Apple Notes 中重命名 `Memoire`，再更新 `Memoire-Sync` 顶部的 `root_folder`。
- **站点信息与配色：** 在 `/settings/`（或直接编辑 `site.config.json`）修改标题、作者、域名、社交链接、功能开关与 5 套蒙田 / Memoire 配色预设并实时预览。

## 常用命令

```sh
pnpm dev              # 生成构建期内容并启动本地开发服务
pnpm shortcut:build   # 构建并本地签名 Memoire-Sync.shortcut
pnpm test             # 运行内容与安全测试
pnpm check            # 运行 Svelte 与 TypeScript 检查
pnpm verify           # 依次执行 test、check、build 与产物验证
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [Apple Notes → GitHub 同步](./docs/apple-notes-github-sync.zh-CN.md) | `Memoire-Sync` 安装、媒体策略、安全保护与 LaunchAgent 回退 |
| [内容与配置](./docs/configuration.zh-CN.md) | 根 `index`、栏目、`name \| value` 元数据表、slug、别名与草稿 |
| [Cloudflare Pages 部署](./docs/cloudflare-pages.zh-CN.md) | 构建参数、Secret、`/settings/`、可选 GitHub Pages 与缓存 |
| [发布清单与对账](./docs/publish-manifest.zh-CN.md) | 孤儿媒体清理、对账报告与生成文件归属 |
| [Montaigne 功能对照](./docs/montaigne-parity.zh-CN.md) | 设计来源、兼容范围与历史取舍 |

## 致谢

- **[Montaigne](https://montaigne.io)** — 启发了以 Apple Notes 文件夹和 `index` 配置表发布安静极简网站的设计，项目名亦源自蒙田《随笔集》中的 *« mémoire de papier »*。
- **[Moire](https://github.com/omniomo/moire)** — 启发早期架构的开源 Apple Notes + SvelteKit 项目。
- **[Cherri](https://github.com/electrikmilk/cherri)** — 驱动独立苹果快捷指令 `Memoire-Sync` 的编译语言。

## 许可证

GPL-3.0。
