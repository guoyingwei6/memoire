<p align="center">
  <a href="./configuration.md">English</a> · <strong>简体中文</strong>
</p>

# 通过 Apple Notes 配置网站

> 当前实现说明：站点级设置保存在 `site.config.json` 中，可以通过 `/settings/` 编辑。默认的 `Memoire-Sync` 快捷指令（iPhone/Mac，Cherri v3.0.0）与可选的 macOS 导出器共用同一份根 `index` 笔记（`menu | url/link | type` 允许列表）以及三级 `name | value` 元数据表格——**不使用 `---` 纯文本 frontmatter 块**，以免与正文水平分割线冲突。

名为 `index` 的公开根笔记是内容控制入口。它可以包含首页正文和可见导航。`site.config.json` 保存站点身份、颜色、社交链接和默认显示开关。如果菜单存在但内容无效，构建会直接停止，而不是悄悄扩大公开发布的内容范围。

Cloudflare 构建设置不会被当作配置数据库。Cloudflare 只负责解析、构建并部署由 `Memoire-Sync`（默认）或可选 macOS 导出器推送到 `main` 分支的 `notes-export/**` 快照。

## 唯一的根 index

在根 `index` 笔记中加入下列表格（第二列表头支持 `url` 或 `link`）：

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

- `menu` 是页面上显示的名称。开头的 emoji 会成为图标；如果没有 emoji，则使用圆点。
- `link`（或 `url`）接受安全的站内路径，或不含凭据的 HTTPS URL。
- `type` 留空表示 Sidebar。`header` 会把项目放入顶部导航。`footer` 会将项目放入页脚（同时兼容较早的 Montaigne index 表）。示例站点的 `About` 行使用 `type: footer`（且 `About me` 设置了 `showInFooter: yes`），因此仅显示在页脚而不出现在 Sidebar；新页面可以通过 `showInFooter` 元数据进入页脚。

这三列同时构成 `Memoire-Sync` 与可选 macOS 导出器的允许列表。对于每个安全的本地内容链接，两个导出器都会提取并规范化 **URL 第一段**（`segments[0]`）作为要匹配的 Apple Notes 文件夹名（而不是 `menu` 显示文字或后续路径段）。例如，`/about/about-me/` 匹配文件夹 `About`，`/projects/field-notes/` 匹配文件夹 `Projects`。

Home、Tags、Archive、Search、QR 以及 XML/文本端点都是自动生成的路由，不会被视为 Notes 文件夹。HTTPS 链接只用于导航。不需要 `source` 或 `path` 列、锚点笔记或文件夹级 `index` 笔记。

`Memoire-Sync` 使用配置的 `root_folder` 执行单次本地 `filterNotes` 扫描，仅读取该根文件夹下唯一 `index` 笔记中的允许列表，并**按规范化文件夹显示名称匹配，不校验父文件夹层级**。因此请保持公开栏目文件夹名与私密文件夹名不同（经 Unicode NFC、转小写及空格/下划线转连字符规范化后也不能重名），否则其他位置的同名私密文件夹可能会被匹配或触发冲突报错。可选的 macOS JXA 导出器则只读取已配置公开父文件夹的直接子文件夹并严格匹配规范化名称。

有效的根菜单表是必需且权威的来源：只有匹配其中安全本地链接的栏目会被导出并显示在 Sidebar/Header 导航中。如果根 `index` 缺少菜单表、存在多个菜单表或不包含有效公开栏目链接，`Memoire-Sync` 与 `scripts/notes/build-content-from-export.mjs` 都会失败关闭并停止，**不会**回退到自动文件夹发现。

配置表本身会在首页 Markdown 渲染前被移除。

## 站点设置

使用 `/settings/` 修改站点级设置。该表单会把 `site.config.json` 写入 `main` 分支，随后 Cloudflare Pages 会重新部署网站。

可编辑的站点设置包括：

- 标题、作者、描述、域名、Logo emoji 和从右到左文字；
- Twitter、Instagram、GitHub、YouTube、Mastodon 和公开邮箱；
- 背景色、文字颜色、次要文字颜色和链接颜色（内置五套预设、一键恢复默认、取色器与 Hex 双控件及实时预览）；
- QR、Tags、Archive、文件夹名称、上一篇/下一篇、页脚和元数据显示开关。

这些设置特意不从 Apple Notes 根 `index` 笔记中读取。这样可以避免以后 Notes 同步覆盖通过网页保存的设置。

根节点上的 `showChildren=no` 只会隐藏首页的子项列表；它不会阻止子文件夹发布，也不会隐藏明确写入 Sidebar 的行。

## 文件夹与笔记元数据

在文件夹可选的 `index` 笔记或普通笔记中使用原生 Apple Notes 的 `name | value` 表格。不要使用 `---` 纯文本 frontmatter 块，以免与 Markdown 水平分割线冲突。配置行会从最终文章中移除。显示属性按以下顺序继承：

```text
普通笔记 > 文件夹 index > 根 index > site.config.json 默认值
```

同一个属性名在一篇笔记中只能出现一次。重复行会使构建停止，避免含义不明确的设置悄悄回退到更宽泛的默认值。

本分支已经接入的核心属性：

- `pinned`：将笔记置于其文件夹列表的最前面。`Memoire-Sync` 支持读取 Apple Notes 右滑原生置顶（在 `public-notes.json` 中写入可选字段 `pinned: true`，构建时转为 frontmatter 的 `pinned: yes`）。若正文 `name | value` 表格显式写了 `| pinned | no |`，构建时会以表格值为准覆盖原生置顶。
- `showInMenu`：从文件夹列表中隐藏普通笔记或子文件夹，但不移除其直接 URL。
- `showInFooter`：把公开页面加入页脚，并从自动生成的集合列表中移除。根菜单中的明确项目仍然保持显示。
- `showChildren`：显示或隐藏集合的子项列表。
- `showNestedNotes`：纳入所有后代，而不只纳入直接子项。
- `sortBy`：`create`、`update` 或 `title`。
- `layout`：`list`、`timeline`、`feed`、`grid` 或 `table`。
- `previewProps`：以逗号分隔的元数据键，用于文件夹预览或表格列。
- `showBreadcrumbs`、`showNoteNavigation`、`showNoteFooter`、`showNoteMetadata`。
- `date`：覆盖显示和排序所用的创建日期；`tags`：以逗号分隔的标签，与 Apple Notes 原生标签和 hashtag 行合并生成 Tags 页面。
- `slug`：用同一文件夹中的一个安全路径段替换由普通笔记文件名生成的 URL，例如 `stable-note`。值可以使用 Unicode 字母和数字，以及点、下划线、波浪号和连字符。空值、集合 `index` 笔记或其他 URL 标点会使构建停止。
- `aliases`：为笔记增加以逗号分隔的替代 URL。`old-title` 这样的裸值会生成同级 URL；`/old/blog/title/` 这样的绝对值会生成对应站内 URL。每个别名都会成为指向规范笔记 URL 的静态永久重定向。外部 URL、自动生成端点、不安全路径段和冲突都会使构建停止。Montaigne 记录了这个属性，但没有规定精确的列表语法；这里使用明确语法，以确保纯 GitHub 实现的结果确定一致。

`pinned`、`showInMenu`、`showInFooter`、`showChildren`、`sortBy`、`layout` 和 `previewProps` 等身份与集合控制项只作用于所在笔记/index。站点身份、颜色、社交链接和默认显示开关属于 `/settings/` / `site.config.json`。

文件夹 `index` 是可选的。没有它，文件夹仍会发布，并按默认设置列出其中的笔记。在已经获得授权的文件夹中创建新的普通笔记，不需要修改 index，也不需要修改导出器。

## 时区与 URL 编码

- **日期与归档（`Asia/Shanghai`）**：`src/lib/date.js` 会让纯日期 `YYYY-MM-DD` 保持原日历日（UTC），将不带时区的日期时间默认按 `+08:00` 解析，并统一以 `Asia/Shanghai` 格式化完整时间戳和计算 `YYYY-MM` 归档分组。
- **Canonical、RSS 与 Sitemap URL**：`src/lib/feed-policy.js` 中的 `absoluteFeedUrl` 会对路径执行 RFC-3986 百分号编码并保留项目子路径，保证含中文等 CJK slug 的 canonical 链接、RSS 条目和 Sitemap 地址一致可用。

## 链接预览（白名单规则）

`src/lib/server/markdown.js` 仅对符合固定白名单的独立裸 HTTPS URL 渲染嵌入或卡片，不会在构建期或运行期抓取任意外部网页；带自定义链接文字的链接仍保持为普通安全超链接。

- **懒加载 iframe**：YouTube（`youtube-nocookie.com/embed/...`）、Apple Music（`music.apple.com`、`embed.music.apple.com`）、Spotify（`open.spotify.com`）、Apple Podcasts（`podcasts.apple.com`、`embed.podcasts.apple.com`）以及 Apple TV（`tv.apple.com`、`embed.tv.apple.com`）。
- **服务与地图卡片**：Apple Maps（`maps.apple.com`）、Google Maps（`maps.google.com`、`google.com`、`goo.gl`）、Bilibili（`*.bilibili.com`、`b23.tv`）、小红书（`*.xiaohongshu.com`、`xhslink.com`）、GitHub（`github.com/<owner>/<repo>`）以及 DOI（`doi.org`、`dx.doi.org`）。

## 草稿

在 Apple Note 标题前添加 `_`，即可阻止它进入公开快照。`Memoire-Sync` 会同时跳过以 `_` 开头的笔记标题和文件夹；可选的 macOS 导出器会在写入 `notes-export/public-notes.json` 之前跳过 `_` 前缀笔记。因此远程构建不会为其创建页面、媒体、Tags/Archive 条目、订阅条目或 Sitemap 条目。

这是一条发布规则，并不是对曾经发布过的内容实施访问控制。如果某篇笔记或附件已经存在于 Git 历史中，后续快照将其移除并不会抹除这段历史。

## 仓库回退设置与 Pages 基础路径

`site.config.json` 保存站点身份、颜色、社交链接、默认显示开关和回退菜单。日常的内容结构变化大多应在 Apple Notes 根笔记中完成；网站外观变化大多应在 `/settings/` 中完成。

公开域名与 SvelteKit 基础路径彼此独立：

- 自定义域名或用户 Pages 站点：使用空的 `BASE_PATH` 构建。
- 位于 `/memoire` 的项目 Pages 站点：使用 `BASE_PATH=/memoire` 构建。

修改 `/settings/` 中的站点域名会更新规范 URL、订阅、Sitemap 和 QR 输出。它不会自行配置 DNS、GitHub Pages 或 Cloudflare 自定义域名绑定。

## 笔记密码保护

> **安全提醒：** `notes-export/public-notes.json` 会以**明文**保存笔记原始 `body` 与 `markdown`（包括写入笔记 `name | value` 表格中的 `password` 值）。请务必将仓库保持为**私有**；只有构建生成的静态 HTML 产物会在构建期使用 AES-256-GCM 加密。改用 `locked: yes` 配合环境变量 `MOIRE_NOTES_PASSWORD` 可避免在快照里写入统一密码，但私有快照中的笔记正文仍为明文。

在单篇笔记中加一个 `name | value` 配置表，设置 `password` 字段，即可为该笔记启用密码锁定：

```markdown
| name | value |
| --- | --- |
| password | 你的密码 |
```

也接受中文字段名 `密码`。被锁定的笔记将：

- 在构建时将正文 HTML 用 **AES-256-GCM**（PBKDF2 密钥派生）加密，密文存入页面
- 显示锁定提示和密码输入框，读者在浏览器端输入正确密码后解密并渲染内容
- 仍然出现在章节列表中（标题可见、摘要显示为锁定提示），但**不**进入搜索索引、RSS 订阅和站点地图
- 原文和密码值不会以明文形式出现在任何构建产物里

如果想用统一密码而不是在每篇笔记里写密码，可以在 Apple Notes 中添加：

```markdown
| name | value |
| --- | --- |
| locked | yes |
```

并在 Cloudflare Pages 的环境变量中设置 `MOIRE_NOTES_PASSWORD=你的统一密码`（本地构建则在 `pnpm build` 前 `export MOIRE_NOTES_PASSWORD=...`）。

## 自适应配色与交互强调色

站点链接色（`/settings/` 中的链接色，对应 CSS 变量 `--accent`）会用于：

- 左侧导航悬停与当前栏目高亮
- 页面标题、列表/表格/Feed 标题悬停
- 页脚工具链接、作者链接悬停、选区高亮与聚焦轮廓

为在浅色和深色主题（含 `Night · Warm Ink`）下都保持清晰对比度，`src/themes/global.css` 通过 `color-mix` 推导派生令牌，而不是写死灰阶：

- `--accent-ink`：`color-mix(in srgb, var(--accent) 55%, var(--text))`
- `--border-strong`：`color-mix(in srgb, var(--text) 52%, transparent)`（配合 `--border-subtle` 与 `--divider`）
- `--surface-subtle` 与 `--surface-elevated` 由 `--text` 与 `--page-bg` 混合生成
- 搜索与设置页输入框占位文字显式使用 `color: var(--secondary)` 且 `opacity: 1`，在浅色纸面与深色主题下都保持清晰可读。
