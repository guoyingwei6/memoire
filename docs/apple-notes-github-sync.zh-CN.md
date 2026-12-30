<p align="center">
  <a href="./apple-notes-github-sync.md">English</a> · <strong>简体中文</strong>
</p>

# Apple Notes 到 GitHub 的同步

本文档说明 Memoire（`<your-username>/memoire`，`main` 分支）的同步架构、配置规则与发布保护机制。

默认推荐的单源发布方式是独立 Cherri v3.0.0 快捷指令 `Memoire-Sync`，可在 iPhone 和 Mac 上直接将 Apple Notes 同步到 GitHub。原有的 macOS 10 分钟 LaunchAgent 脚本保留作为可选回退方案。

## 同步架构（默认推荐：`Memoire-Sync`）

```text
iPhone / Mac 上的 Apple Notes
  -> Memoire-Sync（Cherri v3.0.0 独立快捷指令，单次 filterNotes 本地扫描与白名单隔离）
  -> 端侧静态图压缩 / <= 15 MB 附件上传 / 孤儿媒体清理
  -> GitHub Git Data API（单次原子提交 "sync(notes): ..."，仅写入 notes-export/**）
  -> GitHub main 分支
  -> Cloudflare Pages（或可选 GitHub Pages）运行 pnpm verify
  -> scripts/notes/build-content-from-export.mjs 重新生成 content/**
```

GitHub 和 Cloudflare 无法直接读取 Apple Notes。启用 `Memoire-Sync` 后，iPhone 或 Mac 都可独立完成增量扫描与原子提交，无需依赖一台常驻开机的 Mac。

| 阶段 | 负责什么 | 不负责什么 |
| --- | --- | --- |
| `Memoire-Sync` 快捷指令（默认，iPhone / Mac） | 通过单次 `filterNotes` 本地扫描定位顶部 `root_folder` 内唯一的根 `index` 菜单白名单，仅保留白名单内公开栏目（列表外目录、`_` 前缀草稿/目录以及含 `/`、`\` 或名为 `.`/`..` 的无关本地文件夹在端侧丢弃，不上传 GitHub）；端侧压缩静态图（最长边 `1920px` JPEG 质量 `0.85`、去 EXIF，保留 GIF 原文件）并上传白名单内 `<= 15 MB` 附件；维护 `note-routes.json`；单次原子提交（仅写 `notes-export/**`）并清理上一快照遗留的孤儿媒体 | 站点构建、HTML 渲染 |
| GitHub | 保存文本快照（`public-notes.json`）、独立媒体（`notes-export/media/**`）、路由别名表（`note-routes.json`）、代码与发布历史 | 直接读取 Apple Notes、重复跟踪生成的 `content/**` |
| Cloudflare Pages | 运行 `pnpm verify` 远程生成 `content/**`（兼容可选 `markdown` 与 `pinned` 字段）、按缓存生成响应式 WebP、SvelteKit 静态构建与 CDN 边缘直出（`_routes.json` 仅将 `/api/settings*` 交由 Worker 处理） | 修改 Apple Notes |

## 公开范围与栏目白名单

快捷指令通过顶部可编辑变量 `root_folder` 指定 Apple Notes 中的公开父文件夹（默认 `Memoire`），不绑定任何父或子文件夹 UUID，也不读取 `NoteStore.sqlite`：

```text
Memoire
├── index
├── Blog
├── Photo
├── Music
├── Video
└── About
```

根目录中名为 `index` 的笔记（不区分大小写）提供首页正文和菜单表格。菜单表格同时决定网站导航和允许同步的直接子文件夹白名单。表格支持 `| menu | url | type |`（也兼容 `link` 列名）：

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

- **单次扫描与白名单隔离**：`Memoire-Sync` 仅执行一次 `filterNotes` 本地扫描，在本地依据 `root_folder` 定位唯一一篇 `index` 笔记（不区分大小写；若匹配数量不为 `1` 则中止并报错），以其 `menu | url | type` 表中每条安全本地 `url`（或 `link`）列规范化后的**首段路径**（`segments[0]`，例如 `/about/about-me` 匹配 `About` 文件夹）作为严格上传白名单。白名单之外的文件夹均在设备端本地丢弃，不会上传到 GitHub；也不绑定任何父/子文件夹 UUID，不读取 `NoteStore.sqlite`。
- **命名区分要求**：由于 iOS/macOS 快捷指令扫描笔记时只能读取文件夹显示名（`meta.folder`），无法校验其父级归属，因此**公开栏目文件夹名在规范化（折叠大小写、空格和下划线，例如 `My_Blog` 与 `My Blog` 都会匹配 `/my-blog`）后必须与私有文件夹名保持区分**（不要在私有位置再建同名或规范化后冲突的文件夹，例如再建名为 `Blog` 的私有文件夹），否则其中的笔记会被一并匹配并发布。无关本地文件夹若名为 `.` / `..` 或含 `/`、`\` 会在设备端本地跳过。
- 保留路由（如 `archive`、`tags`、`search`、`qr`、`settings`、`feed-xml`、`rss-xml`、`robots-txt`、`sitemap-xml`）会自动跳过，不当作 Notes 文件夹。
- 根 `index` 菜单表缺失/无效，或白名单中的栏目存在非法目录名（如 `.`/`..` 或含 `/`、`\`）及规范化后重名时，快捷指令会中止并报错。
- **改名与调整栏目无需重建快捷指令**：在 Apple Notes 中改名父文件夹时，只需在 iPhone 或 Mac 的 `Memoire-Sync` 顶部更新 `root_folder`，无需运行构建命令，也不会破坏既有文章 URL 或别名；新增、删除或重排栏目同样只需调整 `root_folder` 下的子文件夹和根 `index` 的 `menu | url | type` 表格，无需重建。
- **草稿规则**：标题以 `_` 开头的笔记和名称以 `_` 开头的文件夹会在设备端本地跳过，不会写入 `notes-export/public-notes.json` 或上传到 GitHub。

## 属性配置、原生置顶与标签

页面级属性支持三级 `name | value` 原生表格配置，覆盖顺序为：

```text
单篇笔记 > 文件夹 index > 根 index > site.config.json 默认值
```

常用属性包括 `layout`、`sortBy`、`pinned`、`slug`、`aliases`、`password`、`locked`、`showInMenu`、`showInFooter`、`showChildren`、`showNestedNotes`、`previewProps`、`date`、`tags` 等（完整说明见 [内容与配置参考](./configuration.zh-CN.md)）。

- **不使用 `---` 纯文本 frontmatter 块**：为了避免与正文中的水平分割线（`---`）冲突，本项目不解析笔记开头的 `--- ... ---` 纯文本块，所有页面级元数据均写在 Apple Notes 原生 `name | value` 表格中。
- **Apple Notes 原生置顶**：在 iPhone 或 Mac 上右滑置顶笔记后，`Memoire-Sync` 会读取置顶状态并写入可选字段 `pinned: true`（构建时转为 `pinned: yes`）。若该笔记正文的 `name | value` 表格中显式配置了 `| pinned | no |`，构建时会以表格值为准覆盖原生置顶。
- **Apple Notes 原生标签**：直接读取备忘录标签（去掉前导 `#`），写入快照 `tags` 数组并在构建期汇总至 Tags 页面。

## 端侧媒体压缩、附件策略与增量匹配

### 图片与图库

- 在 Base64 编码及传入 WebKit 桥接前，`Memoire-Sync` 会在端侧原生将内联 `data:image/...` 载荷替换为轻量 `1x1` GIF 占位符（`data:image/gif;base64,R0lGODlhAQABAAAAACw=`），避免多图笔记在 WebKit 中发生 OOM 崩溃，同时保持 `DATA_IMAGE_RE`（`/data:image\//i`）占位计数 100% 一致。
- 静态图片（JPEG、PNG、HEIC、HEIF、WebP、AVIF、TIFF、BMP 等）在端侧处理：当宽或高超过 `1920px` 时等比缩放最长边至 `1920px`，再转为 JPEG（质量 `0.85`）并去除 EXIF 元数据。
- GIF 图片保留原文件字节与动图特性，不转码为 JPEG，且单文件上限同样为 `15 MB`（`15728640` 字节）；超出时弹窗提示优化或改用外部链接并中止同步。
- 媒体按内容 32 位小写 MD5 命名与去重，存放于 `notes-export/media/<32位MD5>.<ext>`。
- 正文 `body` HTML 中所有 `<img>` 均改写为 `moire-media://media/<32位MD5>.<ext>`，不再嵌入 `data:image/` Base64 字符串。
- 连续多张且不含非空文字的图片块，在融合后的 `markdown` 中输出为 `::moire-gallery` 区块，单张图片输出 `![](moire-media://media/<32位MD5>.<ext>)`。

### 非图片附件

- 常见非图片扩展名（`@isKnownFileExt`，含 `.md`、`.json`、`.yaml`、`.xml`、`.html`、`.rtf`、`.svg`、源码与压缩包）会直接跳过 `getImages(att)` 图片探测逻辑。
- 实际允许上传的扩展名列表（`@isAllowedUploadExt`）仍严格与 `src/lib/server/content.ts` 中 `assetModules` 一致：`pdf`、`m4a`、`mp3`、`aac`、`wav`、`ogg`、`oga`、`mp4`、`m4v`、`mov`、`webm`、`zip`、`csv`、`txt`、`doc`、`docx`、`xls`、`xlsx`、`ppt`、`pptx`、`key`、`numbers`、`pages`、`bin`（已移除 `.svg`），同步至 `notes-export/media/attachments/<32位MD5>.<ext>`。
- 未列入上传白名单的非图片扩展名（例如 `.svg`、`.md`、`.json`、`.rtf`）会在上传前直接拒绝并弹窗中止本次同步，避免 Cloudflare Pages 构建因未打包资源失败。
- 单文件大小上限为 `15 MB`（`15728640` 字节），同时适用于非图片附件与 GIF。超出上限时，快捷指令会弹窗提示改用外部链接并中止本次同步。
- 若读取到空文件 MD5（`d41d8cd98f00b204e9800998ecf8427e`），说明 iCloud 尚未将该附件下载到本地；快捷指令会弹窗提示先在备忘录 App 中打开对应笔记后再重试。

### 增量复用、内链与改名别名

- 全量笔记预检循环收集紧凑的分隔记录并在循环外一次合并，随后计算本地 MD5 指纹。
- 每次运行先调用 `GET /repos/{owner}/{repo}` 读取仓库可见性（`private`），再拉取分支引用与 `HEAD` 提交的完整 Git 树（若返回 `truncated === true` 则中止），并索引 `notes-export/media/**` 及 `public-notes.json`、`note-routes.json` 的 blob SHA。
- 读取 `notes-export/public-notes.json` 和 `notes-export/note-routes.json` 时通过 `GET /git/blobs/{sha}` 获取，避开 GitHub `/contents/` 接口的 `1 MB` 限制。
- 快照比较与匹配将 `created` / `modified` 时间戳统一按**整秒粒度**（`Math.floor(Date.parse(iso) / 1000)`）比对，避免 Mac 毫秒级与 iOS 整秒级时间戳来回触发重传或误报时间回退。菜单 URL 会安全 `decodeURIComponent` 百分号编码的中文路径（同时拦截编码后的路径穿越），自定义 `slug` 统一执行 NFC 规范化。
- 与上一份快照匹配时，优先按 `(sectionKey, createdSec, name)` 匹配，其次按唯一的 `createdSec` 追踪改名或跨栏目移动；若本地匹配到的笔记修改时间（整秒）早于远端记录，会中止并提示等待 iCloud 同步完成，避免回滚远端较新内容。对于根 `index` 笔记，修改时间回退检查仅在继续同一份 `shortcuts-cherri` 根笔记（规范化 `root_folder` 名称与 `createdSec` 均匹配）时执行，因此首次从示例站点迁移允许本地 `index` 时间戳更早。
- 当存在变动笔记（`todoCount > 0`）时，`Memoire-Sync` 会在上传**任何**媒体或附件 blob 之前，通过**单次批量** `note-processor.js` WebKit 调用一次性转换全部变动笔记（每篇仅执行一次 `DOMParser` 与单趟实体解码）。若表格包含锁定键（`password`、`密码`、`locked`、`锁定`、`private`）但缺少有效的 `name | value` 表头行（管道表还需分隔行及匹配列数），或密码为空，立即中止同步。密码单元格原样保留特殊 Markdown 字符。若在**公开仓库**中检测到密码/锁定设置，`lockedPublicSlot` 会在零 blob 上传、零 Git 提交的前提下中止同步（详见 [单篇笔记密码锁](./configuration.zh-CN.md#单篇笔记密码锁)）。
- 当未变动笔记的整秒级 `modified`、`name`、`pinned`、`tags` 均一致，且其引用的媒体与附件均存在于远端 Git 树中时，直接复用旧记录（并保留远端原始时间戳精度），不重复上传。
- 已上传的 blob SHA 会持久化到 `iCloud Drive/Shortcuts/memoire-sync-blobs.json`（缺失时不弹窗、不报错），多图上传中断后再次运行可断点续传；单轮每新上传 25 个 blob 会自动 `wait(1)` 秒规避 GitHub 二级限流。分支 `PATCH` 成功后重置为 `"{}"`（若 `POST /git/trees` 报告过期/缺失 SHA 也会自动清空）。
- 笔记改名或移动时，会保留原有的 `id` / `uuid`，并将旧规范路径追加至 `notes-export/note-routes.json` 的 `aliases` 字段，维持旧 URL 重定向。
- **内部笔记链接边界**：构建脚本在 `note.markdown` 路径下仍会解析 `[文本](applenotes:note/...)` / `[文本](x-coredata://...)` 内链，但仅当目标笔记已携带真实 UUID/PK（例如从 Mac 导出器迁移而来的既有笔记）时才可解析。仅通过 Apple 快捷指令新建并同步的新笔记不暴露 Notes UUID，无法作为 `applenotes:` 内链目标。

## 原子提交与安全保护

- **单次原子提交与独立快照 Blob**：通过 Git Data API（`POST /git/blobs` -> `POST /git/trees` -> `POST /git/commits` -> `PATCH /git/refs/heads/<branch>`）在单个提交中完成变更（提交信息格式 `sync(notes): <summary>`），仅写入 `notes-export/**`（`public-notes.json`、`note-routes.json`、新增媒体/附件），不会改动 `site.config.json` 或其他仓库文件。`public-notes.json` 变动时会先作为独立 Git blob 上传，再以 `__MOIRE_PUBLIC_NOTES_BLOB_SHA__` 占位符写入树结构，避免在 `POST /git/trees` 中内联多 MB JSON。
- **`409`/`422` 非快进冲突自动重试**：当 `PATCH /git/refs/heads/<branch>` 失败（例如并发 `/settings/` 提交）时，`Memoire-Sync` 会自动重新拉取 `ref -> commit -> tree`，重跑 `index_tree` 与 `build_commit`（复用已上传的 blob SHA，含 `public-notes.json`）并自动重试 1 次；若远端 `public-notes.json` 或 `note-routes.json` 本身被另一设备并发修改，则会保留已上传 blob 缓存并安全暂停，绝不覆盖他人变更。
- **前置重名 URL 校验**：提交前，`snapshot-planner.js` 会检查同一栏目下规范化后的笔记路由是否重复（例如两篇笔记都解析为 `/blog/my-note/`），若冲突则直接中止并提示重命名其中一篇或在 `name | value` 表中指定自定义 `slug`。
- **孤儿媒体清理**：上一份快照曾引用、但本次已不再被任何公开笔记引用的 `notes-export/media/**` 文件，会在同一次 Git Tree 提交中以 `sha: null` 一并删除（未在上一份快照中记录的手工文件不会被误删）。
- **首次同步 / 新增栏目预览与骤降确认**：在首次 `shortcuts-cherri` 同步以及每次相较上一快照出现新栏目时，`Memoire-Sync` 会弹出确认预览，列出目标仓库可见性（`Private` 或 `Public`）、栏目、笔记数量和最多 2 个示例标题，并提醒核对未匹配到同名的私密文件夹。该提示与内容骤降保护（上一快照公开笔记数 `>= 2` 且下降超过 `50%`，或此前非空公开栏目整体消失）合并展示，并明确说明确认操作仅更新远端 GitHub 快照，不会删除 Apple Notes 中的笔记。传入快捷指令输入 `"auto"` 时，骤降确认会改为非阻塞横幅安全暂停而不会弹窗卡住。首次同步覆盖示例站点时，确认后即可在单次提交中替换示例笔记并自动清理全部 6 张示例图片。
- **静默无变化与瞬态网络错误横幅**：`notify_on_noop` 默认 `false`（无变化不打扰），`silent_network_errors` 默认 `true`，因此网络波动或 GitHub API 瞬态故障（`repoMeta`、`ref`、`commit`、`tree`、`blob`、`newTree`、`newCommit`、`patch`）默认以非阻塞横幅（`Sync paused: ...`）提示，适合配合 iOS 个人自动化「当备忘录关闭时」自动运行。传入快捷指令输入 `"manual"` 可强制对网络错误弹出模态 `alert()`，传入 `"auto"` 强制静默横幅，传入 `"force"` 跳过本地指纹预检。用户配置错误（缺少 Token/仓库、缺失或重复根 `index`、公开仓库含锁定笔记、不支持格式或 `> 15 MB` 附件）仍保持模态弹窗提示。

## 快照格式与向后兼容

`notes-export/public-notes.json` 保持向后兼容，同时支持 `Memoire-Sync` 写入的可选扩展字段：

| 字段 | 是否可选 | 说明 |
| --- | --- | --- |
| `exporter` | 可选 | 快捷指令写入 `"shortcuts-cherri"` |
| `root` / `sections` | 必填 | 根文件夹与按白名单导出的直接子栏目及笔记列表 |
| `note.body` | 必填 | HTML 正文；快捷指令输出使用 `moire-media://media/<32位MD5>.<ext>` 引用，不含 `data:image/` Base64 |
| `note.markdown` | 可选 | 快捷指令输出的融合 Markdown，合并 `Markdown Body`、锚定后的 HTML 表格、`::moire-gallery`、`![](moire-media://media/<32位MD5>.<ext>)` 及原始 `menu \| url \| type`、`name \| value` 管道表，并补回标题与缩进代码块围栏 |
| `note.pinned` | 可选 | Apple Notes 原生右滑置顶布尔值 |
| `note.tags` | 可选 | 不含前导 `#` 的原生标签数组 |
| `note.attachments` | 可选 | 附件元数据数组，兼容 `media/attachments/<32位MD5>.<ext>` |

构建脚本 `scripts/notes/build-content-from-export.mjs` 的兼容行为：

- 若 `note.markdown` 存在且非空，优先使用该融合 Markdown，解析其中 `moire-media://media/...`（含 `::moire-gallery` 内图片）复制到 `content/media/` 并替换为相对路径；否则继续走原有 `htmlToMarkdown(note.body, ...)` 路径。
- `slug` 提取同时支持 HTML 表格与 Markdown 管道表形式的 `name | value` 配置。
- 当非 `index` 笔记的 `note.pinned === true` 时，输出 frontmatter `pinned: yes`；`src/lib/server/content.ts` 会在表格未显式设置 `pinned` 时采纳该原生置顶值，若正文表格显式写了 `| pinned | no |`，则以表格为准。
- 转换器仍会生成 `content/.moire-manifest.json`（构建期 SHA-256 归属清单）与 `content/.moire-reconcile.json`（仅报告、不自动删除的差异对账文件）。

## 构建、签名与授权

### GitHub Fine-grained PAT

`Memoire-Sync` 需要访问你的仓库（`<your-username>/memoire`）并写入提交。创建 fine-grained personal access token 时：

- **Repository access**：必须包含目标仓库（`<your-username>/memoire`）。
- **Permissions**：`Contents` 设为 **`Read and write`**。

若运行快捷指令时 `GET /git/ref/heads/<branch>` 返回 `Not Found`，请优先核对仓库范围与 `Contents: Read and write` 权限。不要将 Token 或密码写入仓库、文档、日志或 URL。

### 从 GitHub Releases 安装（推荐）

绝大多数用户无需在本地安装 Cherri。直接从 GitHub Releases 在 iPhone 或 Mac 上下载公开签名的空白快捷指令（最新版本）：

- [`Memoire-Sync.shortcut`](https://github.com/guoyingwei6/memoire/releases/latest/download/Memoire-Sync.shortcut)

Release 包使用 `MEMOIRE_SKIP_LOCAL_CONFIG=1 MEMOIRE_SIGN_MODE=anyone node shortcuts/build.mjs` 编译签名：`github_token` 与 `github_owner` 留空，非敏感默认值（`github_repo="memoire"`、`github_branch="main"`、`root_folder="Memoire"`）保留。导入后在顶部填入 `github_token` 和 `github_owner`（如有自定义可一并调整 `github_repo` 与 `root_folder`），运行一次即可。

### 本地构建与签名

如需在安装了 Cherri v3.0.0（`~/.local/bin/cherri`）的 macOS 上本地编译并签名 `shortcuts/memoire-sync.cherri`，运行：

```sh
pnpm shortcut:build
```

该命令调用 `node shortcuts/build.mjs`，产物输出至 `shortcuts/dist/<名称>.shortcut`（默认为 `Memoire-Sync.shortcut`，本地迁移时自动对齐匹配到的快捷指令名或 `MEMOIRE_SHORTCUT_NAME`）：

- 本地签名使用 `/usr/bin/shortcuts sign --mode people-who-know-me`（可通过 `MEMOIRE_SIGN_MODE` 调整；仅当 `MEMOIRE_SKIP_LOCAL_CONFIG=1` 时允许 `anyone`），输出文件权限设为 `0600`（`AEA1` 头）。
- 本地构建不读取 `NoteStore.sqlite`，也不绑定任何父/子文件夹 UUID。`shortcuts/build.mjs` 按顺序读取本机 `Shortcuts.sqlite`（`Memoire-Sync` → `Moire-Blog-Sync`）以保留已有顶部配置，并将输出文件名与 `#define name` 自动对齐匹配源（可通过 `MEMOIRE_SHORTCUT_NAME` 覆盖）；可通过 `MEMOIRE_*` 环境变量覆盖（`MEMOIRE_GITHUB_TOKEN`、`MEMOIRE_GITHUB_OWNER`、`MEMOIRE_GITHUB_REPO`、`MEMOIRE_GITHUB_BRANCH`、`MEMOIRE_API_PROXY`、`MEMOIRE_BOT_NAME`、`MEMOIRE_BOT_EMAIL`、`MEMOIRE_ROOT_FOLDER`）。设置 `MEMOIRE_SKIP_LOCAL_CONFIG=1` 时完全跳过读取 `Shortcuts.sqlite` 并固定输出空白 `shortcuts/dist/Memoire-Sync.shortcut`。`root_folder` 默认填入 `Memoire`。
- 编译后，`shortcuts/build.mjs` 会为所有产出输出与涉及隐私授权的动作（含 `documentpicker.save` 与 `notification`）分配**确定性 MD5 派生 UUID v4**，同步重映射 `GroupingIdentifier` 与 `OutputUUID` 引用（拒绝原始重复 UUID），固定 `minClientVersion >= 2025`，并收敛缓存落盘分支，使 iOS/macOS 的 **「始终允许」** 授权跨运行与跨重编升级持续生效。
- 用户填写的 `root_folder` 在 Cherri 编译完成后直接以纯字面量文本写入 `WFTextActionText` 动作参数，不会在编译前插入源码，避免其中的特殊字符干扰编译或触发变量插值。
- `shortcuts/dist/` 已加入 `.gitignore`，避免含本地凭据与配置的签名包被提交到仓库。
- 若仅需生成不读取 `Shortcuts.sqlite` 与 `MEMOIRE_*` 配置环境变量的空白模板，运行以下命令（保留 `shortcuts/memoire-sync.cherri` 中的默认占位值：`github_token` 与 `github_owner` 留空，保留 `github_repo="memoire"`、`github_branch="main"`、`api_proxy`、`bot_name`、`bot_email`、`root_folder="Memoire"`）：

```sh
MEMOIRE_SKIP_LOCAL_CONFIG=1 MEMOIRE_SIGN_MODE=anyone node shortcuts/build.mjs
```

在 Linux 或其他不含 `/usr/bin/plutil` 与 `/usr/bin/shortcuts sign` 的环境中，可传入 `--verify-only`（或 `MEMOIRE_VERIFY_ONLY=1`）执行 Cherri 编译并回退至 Python 3 `plistlib` 完成结构与参数校验（跳过签名）：

```sh
MEMOIRE_SKIP_LOCAL_CONFIG=1 node shortcuts/build.mjs --verify-only
```

> **更新 `Memoire-Sync`：** 安装在 iPhone/Mac 上的快捷指令为本地签名副本，每当仓库 `shortcuts/` 更新时，请重新导入最新 GitHub Release 或在 Mac 上重跑一次 `pnpm shortcut:build`。重新导入时请选择 **「替换」**（不要选「保留两者」），以保留已授予的动作级「始终允许」权限与「当备忘录关闭时」个人自动化绑定。

切勿对外分享包含个人 Token 或本地配置的 `.shortcut` 文件。

### 快捷指令顶部配置项

| 配置项 | 说明 |
| --- | --- |
| `github_token` | 具 `Contents: Read and write` 权限的 fine-grained PAT |
| `github_owner` | GitHub 用户名或组织名 |
| `github_repo` | 默认 `memoire` |
| `github_branch` | 默认 `main` |
| `api_proxy` | 默认 `https://api.github.com`（仅允许 `https`，不含查询参数或片段） |
| `bot_name` / `bot_email` | Git 提交作者信息（默认 `github-actions[bot]`） |
| `root_folder` | Apple Notes 公开父文件夹名（默认 `Memoire`，零文件夹 UUID 绑定）。本地构建自动保留 `Shortcuts.sqlite` 中 `Memoire-Sync` 的自定义值，并支持 `MEMOIRE_ROOT_FOLDER` 覆盖；空白模板模式（`MEMOIRE_SKIP_LOCAL_CONFIG=1`）保留 `Memoire` 默认值。编译后按纯字面量文本写入，父文件夹改名只需改此处，无需重建 |
| `notify_on_noop` | 默认 `false`（无变化静默退出） |
| `enable_local_precheck` | 默认 `true`（将 `root_folder/index` 与白名单非草稿笔记的 MD5 指纹缓存到 `iCloud Drive/Shortcuts/memoire-sync-cache.txt`，仅改动私密笔记时 0 网络请求秒退；传入文本 `"force"` 可跳过预筛强制与远端对账） |
| `silent_network_errors` | 默认 `true`（瞬态网络与 GitHub API 故障默认以非阻塞横幅提示而非模态 `alert()`；传入 `"manual"` 可强制弹出模态弹窗，传入 `"auto"` 强制静默横幅并在骤降确认时安全暂停） |

### iPhone 自动化建议（可选）

1. 将 `Memoire-Sync.shortcut` 导入 iPhone 的快捷指令 App，先手动运行一次确认权限与首个提交正常。
2. 按需在「自动化」中新建个人自动化，触发条件选择 **「App」->「备忘录」->「已关闭」**，设为「立即运行」，动作选择运行 `Memoire-Sync`（可按需传入文本 `"auto"`，让骤降确认也以横幅安全暂停而不阻塞）。默认开启 `enable_local_precheck = true`，仅修改私密笔记时 **0 网络请求直接秒退**；仅在公开笔记有变动时才请求 GitHub 并提交（Cloudflare Pages Free 每月含 500 次构建额度）。
3. 保持 `notify_on_noop = false` 与 `silent_network_errors = true`，这样浏览备忘录未做改动或临时离线时不会弹窗打扰。

## 可选回退：macOS LaunchAgent

如果暂时不使用 `Memoire-Sync`，仍可保留并运行原有的 macOS 10 分钟定时同步器（`io.memoire.notes-sync`）。

> **防冲突提醒**：不要同时启用 `Memoire-Sync` 与 macOS LaunchAgent。一旦切换到快捷指令单源发布，请在 Mac 上立即执行：
>
> ```sh
> pnpm notes:agent:uninstall
> ```

### 安装与手动命令

在新 Mac 上初始化 LaunchAgent：

```sh
git clone https://github.com/<your-username>/memoire.git
cd memoire
node scripts/notes/setup-macos-sync.mjs --root "Memoire"
```

安装后由 `launchd` 在用户登录时及每 `StartInterval` 秒（默认 `600` 秒 / 10 分钟）调用一次以下命令。注意：`setup-macos-sync.mjs --root` 仅将 `--root` 传给首次导出；生成的 LaunchAgent plist（`scripts/notes/launchd/io.memoire.notes-sync.plist`）调用 `publish-macos-notes.mjs --push true` 时未传入 `--root`，因此除非修改 plist 或脚本默认值，定时运行会回退到 `MEMOIRE_NOTES_ROOT` 或 `publish-macos-notes.mjs` 中的默认根目录（`Memoire`）：

```text
<node 路径> scripts/notes/publish-macos-notes.mjs --push true
```

常用管理与手动发布命令：

```sh
pnpm notes:publish          # 仅在本地提交快照变化
pnpm notes:publish:push     # 有变化时提交并推送 origin/main
pnpm notes:agent:install    # 安装或重新加载 LaunchAgent
pnpm notes:agent:restart    # 重新载入 LaunchAgent
pnpm notes:agent:status     # 查看任务状态
pnpm notes:agent:uninstall  # 卸载 LaunchAgent
```

更改运行间隔、根目录覆盖或放宽数量下降阈值：

```sh
MEMOIRE_NOTES_INTERVAL=1800 pnpm notes:agent:install
MEMOIRE_NOTES_ROOT="Memoire" MEMOIRE_NOTES_INTERVAL=1800 node scripts/notes/setup-macos-sync.mjs
MOIRE_NOTES_MAX_DROP_RATIO=0.8 pnpm notes:publish:push
```

日志与诊断输出：

```sh
tail -n 100 logs/launchd.out.log
tail -n 100 logs/launchd.err.log
cat logs/notes-export-last.json
cat logs/notes-publish-last.json
```

### 回退链路保护与诊断

LaunchAgent 回退链路保留以下保护机制：

- **分支与暂存区门禁**：校验当前分支必须为 `main`，导出前后均拒绝无关暂存文件，提交时仅暂存 `notes-export/`（`public-notes.json`、`media/`、`note-routes.json`）。
- **草稿目录与 `.svg` 跳过**：可选的 `scripts/notes/export-macos-notes.mjs` 除跳过 `_` 前缀笔记标题外，也会跳过 `_` 前缀子文件夹（除非显式包含草稿），并排除 `.svg` 附件导出。
- **候选文件写入、替换与失败清理**：导出先写入候选快照 `logs/public-notes.candidate.json` 与候选路由表 `logs/note-routes.candidate.json`。若导出或健康状态检查失败（`exportDiagnostics.status !== "ok"`，或笔记/标签/附件/图片数量下降超过 `MOIRE_NOTES_MAX_DROP_RATIO` 阈值，默认 `0.5`），会自动清理本次新增媒体与候选文件，不影响现有快照。检查通过后，`note-routes.json` 与 `public-notes.json` 通过两次独立的 `renameSync` 调用分别替换（若第二次 `renameSync` 失败，不提供跨文件回滚），随后清理未引用媒体。
- **推送前 `remote/main..HEAD` 范围校验与补推**：推送前（默认开启远端同步）在导出前执行 `git fetch`，并在提交完成后（或补推未推送提交前）执行 `git pull --rebase origin main`（冲突时通过 `git rebase --abort` 安全中止），随后检查 `remote/main..HEAD` 范围内提交触及的所有文件均位于 `notes-export/` 下；若此前因断网残留仅涉及 `notes-export/` 的未推送提交，下一轮无新变更时会自动变基、复核并补推。
- **SQLite WAL 空闲预检与快捷指令对齐**：`export-macos-notes.mjs` 在 `logs/notes-export-state.json` 记录 `NoteStore.sqlite` / `-wal` 的 `mtime` 与大小，备忘录无变动时跳过启动 JXA（可用 `--force` 强制导出）；时间戳按整秒向下取整、媒体按 MD5 命名，并通过单次 `sqlite3 -readonly -json` 查询读取 `ZISPINNED` 保持与 `Memoire-Sync` 一致。
- **诊断文件说明**：`exportDiagnostics` 会随快照写入 `notes-export/public-notes.json`，完整的导出运行日志与运行态统计写入 `logs/notes-export-last.json`；`logs/notes-publish-last.json` 记录最近一次有变更发布的健康度、清理媒体数、提交号与推送状态，无变化（no-op）运行会直接退出且不更新该文件。若某轮失败，`launchd` 会在下一个间隔重试。
