<p align="center">
  <a href="./publish-manifest.md">English</a> · <strong>简体中文</strong>
</p>

# 受管理的发布清单

> 当前状态：默认的 `Memoire-Sync` 快捷指令已经会在同一次 Git Data API 原子提交中，依据上一份快照的引用记录以 `sha: null` 删除孤立的 `notes-export/media/**` 文件。另一方面，`scripts/notes/build-content-from-export.mjs` 在构建期写入的 `content/.moire-manifest.json` 与 `content/.moire-reconcile.json` 仍是非破坏性的所有权报告，不会自动删除仓库文件。

Apple Notes 导出是一条单向发布工作流，但生成的网站仍应能够识别已经删除、重命名或移动的已发布笔记。因此，Memoire 保留 `content/.moire-manifest.json` 作为机器写入的所有权记录。它不是 Apple Notes 设置，作者永远不需要手动编辑它。

## 保护隐私的格式

```json
{
  "version": 1,
  "root": "sha256-of-the-fixed-public-root-binding",
  "files": [
    {
      "path": "blog/example.md",
      "kind": "markdown",
      "digest": "sha256-of-the-generated-file"
    },
    {
      "path": "media/example.jpg",
      "kind": "media",
      "digest": "sha256-of-the-generated-file"
    }
  ]
}
```

清单不包含笔记正文、凭据或原始私有 Notes 标识符。`root` 严格是 `normalizeFolderKey(root.name) || root.id || 'moire-public-root'` 的小写 SHA-256 摘要，绝不直接保存原始值。路径均相对于 `content/`。它们必须经过 Unicode 规范化，即使忽略大小写也必须唯一，并且不得包含绝对路径前缀、空路径段、`.`/`..`、反斜杠、查询参数、片段或控制字符。清单不能声明自己归其所有。`markdown` 条目必须以 `.md` 结尾；`media` 条目必须位于 `media/` 或 `media/attachments/` 下，并使用 `src/lib/sync/publish-manifest.js` 允许的图片、音频、视频、文档或压缩包扩展名。这可以防止伪造或过期的清单把删除权限扩大到不相关的仓库文件。

## 快照清理与构建期协调的区别

两层机制职责彼此独立：

- **`Memoire-Sync` 快照提交（`notes-export/**`）**：对比上一份已提交快照与当前本地扫描结果，并通过单次 Git Data API 树提交原子更新（`sync(notes): ...`）。上一份快照曾引用、但当前已不再被任何公开笔记引用的 `notes-export/media/**` 文件会在同次提交中以 `sha: null` 删除；未在上一份快照中记录的手工文件不会被误删。
- **构建期清单（`scripts/notes/build-content-from-export.mjs`）**：在 `pnpm run notes:prepare` 阶段运行（无论快照来自 `Memoire-Sync` 还是可选的 macOS 导出器），在 `content/` 下生成非破坏性报告：

1. 读取 `notes-export/public-notes.json`。
2. 解析唯一固定的公开根，并解析其中唯一有效的 `index` 菜单。
3. 生成允许列表中的全部 Markdown 和媒体文件，然后计算生成字节的 SHA-256 摘要。
4. 读取并严格验证上一份清单。清单不存在表示首次运行；清单格式错误、版本不受支持或根指纹不同都会使构建停止。
5. 写入下一份 `content/.moire-manifest.json`。
6. 写入 `content/.moire-reconcile.json`，其中包括：
   - `upsert`：新增或发生变化的生成文件；
   - `unchanged`：字节完全相同的生成文件；
   - `remove`：上一份清单中存在、但下一份清单中不存在的文件；
   - `relocate`：类型和摘要相同的 remove/upsert 配对，通常是重命名或移动候选项。

构建期清单步骤特意在此停止，本身不会删除任何仓库内容。注意：`pnpm run notes:prepare` 会向 `build-content-from-export.mjs` 传入 `--clean true`；该参数会重新生成新清单（`previousManifest = null`），同时读取现有清单中的 markdown 条目，仅清理 `content/index.md`、当前生效栏目目录、旧清单纳管的 markdown 文件、未再引用的 `content/media/*`（媒体文件按 `size` + `mtime` 增量同步），以及 `notes-export/media/` 中已不存在的孤儿 `content/responsive-media/*.webp` 衍生图。

如果以后启用基于该清单的自动清理，必须使用以下顺序：

1. 读取并验证两份清单。
2. 只删除上一份有效清单中存在、但下一份清单中不存在的路径。路径本来就不存在视为幂等成功；其他任何仓库文件都没有删除资格。
3. 最后写入新清单并报告完成。

## 未来使用 GitHub Contents API 的顺序

如果发布器以后改用直接的 GitHub Contents API 写入（而非 `Memoire-Sync` 当前使用的原子 Git Data API 快照提交），应使用同样的安全顺序：

1. 解析唯一固定的公开根，并解析其中唯一有效的 `index` 菜单。
2. 解析允许列表中的每个 FolderEntity，收集全部笔记，并在第一次写入 GitHub 之前在本地验证所有目标路径。
3. 将当前处理的全部 Markdown 和媒体转换为确定性字节，并计算 SHA-256 摘要。
4. 读取并严格验证上一份清单。清单不存在表示首次运行；清单格式错误、版本不受支持或根指纹不同都会使同步停止。
5. 上传新增或发生变化的媒体，再上传新增或发生变化的 Markdown。
6. 只删除上一份有效清单中存在、但下一份清单中不存在的路径。路径本来就不存在视为幂等成功；其他任何仓库文件都没有删除资格。
7. 最后写入新清单并报告完成。

最后写入清单，可以让网络中断后的重试保持安全。该协议能够实现最终收敛，但不能保证单次提交的原子性：GitHub Contents API 每次请求都会创建一个提交。改用 Git Data API 可以在不改变所有权规则的前提下让完整批次具备原子性。

## 上线门槛

纯验证与协调规则位于 `src/lib/sync/publish-manifest.js`，并有确定性单元测试。规则本身不会删除任何内容。`build-content-from-export.mjs` 仅使用这些规则写入构建期清单与报告（`content/` 本身不入库）。远端孤立媒体 `notes-export/media/**` 的清理已在 `Memoire-Sync` 中生效；若要把构建期清单的 remove 候选项改为仓库级删除，仍然需要所有者另行决定。
