# 05 新功能：下载图像

## 1. 需求

- **下载当前图像**：把当前预览的图像按原始文件下载，字节和文件名都不变。
- **多选后下载**：在图像列表中勾选多张，打包成一个 ZIP 下载。ZIP 内保留子目录结构，避免不同子目录下的同名文件冲突。
- 只下载图像本身，不含标注 JSON 和 Excel（那是“下载已标注数据”的用途，其行为不变）。
- 多选时只勾了 1 张，直接下载该图像文件，不打 ZIP。
- 单次上限：2000 张、合计 2 GiB。上限是后端常量，经 `/config` 下发给前端。
- 不做：断点续传、下载进度条、服务端缓存打包结果、快捷键。

## 2. 界面

### 2.1 下载当前图像

- 位置：预览区底栏 `.viewer-footer`。把现有的“删除当前图像”和新按钮一起放进 `<div class="viewer-footer-actions">`（flex，间距 8px），保持左中右三段布局：`[← 上一张]  [下载当前图像][删除当前图像]  [下一张 →]`。
- 按钮：

  ```html
  <button type="button" id="downloadImageButton" class="button button--ghost button--compact"
          title="下载当前图像的原始文件">下载当前图像</button>
  ```

  进行中文字为“正在下载…”，并设 `aria-busy="true"`。

### 2.2 多选模式

- 开关放在 `.sidebar-heading` 中 `#visibleCount` 的右侧：

  ```html
  <button type="button" id="multiSelectToggle" class="button button--subtle button--compact"
          aria-pressed="false">多选</button>
  ```

  开启后文字为“退出多选”，`aria-pressed="true"`。
- 开启后每行左侧出现复选框。`<button>` 内不能嵌套交互元素，所以多选模式下每行改为：

  ```html
  <div class="image-item-wrap">   <!-- 已勾选时追加 image-item-wrap--checked -->
    <label class="image-item-check"><input type="checkbox" aria-label="选择 {文件名}"></label>
    <button type="button" class="image-item" ...>（与普通模式完全相同）</button>
  </div>
  ```

  普通模式仍只渲染 `<button class="image-item">`，与旧版一致。
- 点复选框只改变勾选状态，不切换当前图像；点行（按钮）仍与以前一样打开图像。
- Shift + 点击复选框：把上一次点击的复选框（锚点）到本行之间的所有行（按当前列表顺序，含两端）设成本次点击后的状态。锚点不在当前列表中时按普通点击处理。每次点击后锚点更新为本行。
- 焦点在复选框上时，Q/W/E/R/D 单键快捷键不生效——这与旧版对所有 input 的处理一致，保持不变。

### 2.3 选择栏

多选模式下显示在 `.list-tools` 的末尾：

```html
<div class="selection-bar" id="selectionBar">
  <span id="selectionSummary" role="status" aria-live="polite">已选 3 张 · 12.4 MB</span>
  <button type="button" id="selectAllButton" class="button button--subtle button--compact">全选</button>
  <button type="button" id="clearSelectionButton" class="button button--subtle button--compact">清空</button>
  <button type="button" id="downloadSelectedButton" class="button button--secondary button--compact">下载所选</button>
</div>
```

- 摘要：未选择时为“未选择图像”；否则为 `已选 {n} 张 · {大小}`，大小是所选项 `size` 之和。超过上限时在末尾追加“（超过单次上限）”，并给摘要加 class `selection-summary--over`（警告色）。
- 大小格式（`domain/format.ts` 的 `formatBytes`）：按 1024 进位，单位 B / KB / MB / GB，保留 1 位小数，小数为 0 时去掉；B 显示整数。例：`512 B`、`1.5 KB`、`12.4 MB`、`2 GB`。
- “全选”：选中当前筛选结果中的全部图像，`title` 为 `选择当前筛选结果中的全部 {N} 张`。
- “清空”：取消全部勾选。
- “下载所选”：进行中文字为“正在打包…”。

### 2.4 样式

- 新样式写在相关组件的 `<style scoped>` 中，使用 `:root` 中已有的设计变量。
- 复选框列宽 16px，与状态圆点对齐。
- 已勾选行使用浅色背景（`--primary-soft` 系）；它与“当前图像”（`aria-selected="true"` 的边框样式）可以同时出现，互不覆盖。
- 在 ≤ 680px 布局下同样可用。

## 3. 前端行为

### 3.1 选择规则（`stores/selection.ts`）

- 状态：`active`、`ids`（`Set<string>`，存 `image_id`）、`anchorId`。
- **不变式：`ids` 始终是当前筛选结果的子集。** 筛选结果一变（搜索、状态筛选、数据筛查、实时同步、删除、保存后不再匹配），立即剔除不在结果中的 id。
- 退出多选模式时清空选择。切换文件夹、进入目录过期模式时，清空选择并退出多选模式。
- 下载完成后保留选择。
- 选择与当前图像、表单草稿完全独立：进入或退出多选都不影响当前图像。

### 3.2 下载流程（`stores/downloads.ts`、`stores/workspace.ts`）

- 同一时刻只有一个下载任务：`task: null | "export" | "current" | "selection"`。旧版 `state.downloading` 的所有用途（禁用删除、禁用切换文件夹、禁用导出）改为检查 `task !== null`。
- **下载单张**（下载当前图像，或多选时只勾了 1 张）：
  1. `GET /api/v1/image?image_id=…&download=true&directory_generation=…`；
  2. 失败：按第 3.4 节提示；409 `data_directory_changed` 由 http 层处理；
  3. 成功：读成 Blob；文件名从 `Content-Disposition` 解析（同时支持 `filename*=UTF-8''…` 和 `filename="…"`），解析不到时取 `image_id` 的最后一段；
  4. 若期间代际已变或页面已过期，丢弃结果，不保存文件；
  5. `saveBlob(blob, 文件名)`，提示成功。
- **下载所选**（勾选 ≥ 2 张）：
  1. 预检：张数 > `download_limits.max_images`，或大小之和 > `download_limits.max_bytes` → 提示“所选图像过多”，不发请求；
  2. `POST /api/v1/images/download?directory_generation=…`，请求头 `X-Requested-With: annotation-ui`，请求体 `{"image_ids": [...]}`，顺序与当前筛选结果中的顺序一致；
  3. 成功：读 Blob、文件名（解析不到时用 `{文件夹名}_{张数}张.zip`）、响应头 `X-Download-Count` 与 `X-Download-Skipped`；其余同单张。
- `saveBlob(blob, filename)`：`URL.createObjectURL` → 临时 `<a download>` → 点击 → 移除 → 60 秒后 `revokeObjectURL`。导出改为复用它。
- 后端未下发 `download_limits`（旧后端）时，前端用 2000 张、2 GiB 作为默认值。

### 3.3 守卫（实现时并入 04 文档第 1 节的守卫表）

| 控件 | 可用条件 |
| --- | --- |
| `#downloadImageButton` | 有当前图像 ∧ 无下载任务 ∧ ¬deleting ∧ ¬switchingFolder ∧ ¬stale ∧ ¬imageStateUncertain ∧ 已有代际 |
| `#multiSelectToggle` | ¬switchingFolder ∧ ¬stale ∧ 已有代际 |
| `#selectAllButton` | 多选模式 ∧ 筛选结果非空 |
| `#clearSelectionButton` | 多选模式 ∧ 已选 > 0 |
| `#downloadSelectedButton` | 多选模式 ∧ 已选 > 0 ∧ 无下载任务 ∧ ¬deleting ∧ ¬switchingFolder ∧ ¬stale ∧ 已有代际 |
| 行内复选框 | 多选模式 ∧ ¬switchingFolder ∧ ¬stale |

保存或读取标注期间允许下载。下载期间允许继续勾选（请求已带上 id 列表，不受影响）。

### 3.4 提示文案

| 场景 | 类型（时长） | 标题 | 内容 |
| --- | --- | --- | --- |
| 单张成功 | success（默认） | 下载已准备好 | `{文件名}` |
| 多张成功 | success（默认） | 下载已准备好 | `{文件名}（共 {count} 张）` |
| 部分图像被跳过 | warning（9000 ms） | 部分图像未包含 | `已打包 {count} 张；{skipped} 张已删除或仍在写入，详见压缩包内“未包含的文件.txt”。` |
| 超过上限（前端预检或 413） | warning（6500 ms） | 所选图像过多 | `一次最多下载 {max_images} 张、合计 {formatBytes(max_bytes)}，请减少选择后重试。` |
| `no_downloadable_images` | warning（8000 ms） | 下载未完成 | 服务端 `message` |
| 其他失败 | error（8000 ms） | 下载未完成 | 服务端 `message`；兜底 `下载失败（HTTP {status}）` |

## 4. 后端

### 4.1 常量与配置

现行实现位于 `backend/core/constants.py`（由原 `annotation_app/config.py` 迁入）：

```python
MAX_DOWNLOAD_IMAGES = 2000
MAX_DOWNLOAD_BYTES = 2 * 1024 ** 3
```

`GET /api/v1/config` 的响应增加：

```python
"download_limits": {"max_images": MAX_DOWNLOAD_IMAGES, "max_bytes": MAX_DOWNLOAD_BYTES}
```

### 4.2 单张：`GET /api/v1/image` 增加 `download: bool = Query(default=False)`

- 校验流程与现在完全相同：路径安全检查、就绪快照、`validate_image`、快照复制、复制后再核对代际。
- `download=true` 时：增加 `Content-Disposition`，文件名为 `image_path.name`，编码方式与 Starlette `FileResponse` 一致（`quote(name) != name` 时用 `attachment; filename*=utf-8''{quote(name)}`，否则 `attachment; filename="{name}"`）；`Cache-Control` 改为 `no-store`。
- `ImageSnapshotResponse` 增加可选的额外响应头参数。
- 不带 `download` 时行为完全不变。

### 4.3 批量：`POST /api/v1/images/download`

请求

- 请求头必须为 `X-Requested-With: annotation-ui`，否则 403，`{"code": "download_forbidden", "message": "图像只能由标注页面下载。"}`。
- 查询参数 `directory_generation: int = Query(ge=0)`，必填。
- 请求体（`models.py`）：

  ```python
  class DownloadImagesRequest(BaseModel):
      model_config = ConfigDict(extra="forbid")
      image_ids: list[str] = Field(min_length=1, max_length=MAX_DOWNLOAD_IMAGES)
  ```

处理步骤

1. `repository_for_generation` 校验代际（不符则 409）。
2. 在线程中（`asyncio.to_thread`）按请求顺序逐个解析，按规范化后的 id 去重：
   - `resolve_image` 抛 `InvalidImageIdError` → 整个请求 400 `invalid_image_id`（非法路径属于客户端错误，什么都不打包）；
   - 抛 `ImageNotFoundError` → 记入跳过，原因“已删除或不存在”；
   - 就绪快照（`directory_sync.ready_snapshot()`）中没有该 id，或记录的路径与解析结果不同 → 跳过，原因“仍在写入或尚未就绪”；
   - 其余为候选。
3. 候选的索引大小（`record.stamp.size`）之和 > `MAX_DOWNLOAD_BYTES` → 413，`{"code": "download_too_large", "message": "所选图像合计超过 2 GB，请减少选择后重试。"}`。
4. 对候选调用 `await directory_sync.validate_image(image_id)`，并发不超过 2（为同时进行的预览请求保留校验名额，监听器内部共 4 个）；不通过 → 跳过，原因“仍在写入或未通过完整性检查”。数百张未缓存的大图可能需要数十秒，这是预期的，前端按钮一直显示“正在打包…”。
5. 没有可打包的图像 → 404，`{"code": "no_downloadable_images", "message": "所选图像均已删除或仍在写入，暂无可下载的图像。"}`。
6. 在线程中生成 ZIP（现行模块 `backend/services/image_download.py`），做法与 `export.create_export_archive` 一致：
   - `TemporaryDirectory(prefix="annotation-download-")`；`ZipFile(..., compression=ZIP_STORED)`（图片本身已压缩，不再压缩）；
   - 每张在 `repository.mutation_lock` 内：再次 `resolve_image`；`directory_sync.is_ready(image_id)` 为假则改记跳过（原因同第 4 步）；`archive.write(path, arcname=image_id)`；写完重读记录，若 `stamp` 与写前不同 → 抛出专用异常，整个请求 409，`{"code": "image_changed_during_download", "message": "打包期间有图像发生变化，请重新下载。"}`，并清理临时目录；
   - 打包过程中全部变成跳过 → 同第 5 步，404；
   - 有跳过项时追加 `未包含的文件.txt`：UTF-8 带 BOM，每行 `{image_id}\t{原因}`；
   - ZIP 文件名：`{数据目录名，为空时用“图像”}_{打包张数}张.zip`。
   - 其他 `OSError` → 500，`{"code": "download_failed", "message": "下载失败：{异常}"}`。
7. 再次核对代际（与 `get_image` 末尾的做法相同），已变化则清理临时目录并返回 409。
8. 返回临时 ZIP 响应：`Content-Type: application/zip`、`Content-Disposition`（由 Starlette 生成）、`Cache-Control: no-store`、`X-Download-Count: {打包张数}`、`X-Download-Skipped: {跳过张数}`。发送完成或客户端中途断开，都要删除临时目录。

B5：把 `main.py` 中的 `ExportFileResponse` 泛化为 `TemporaryZipResponse(archive, headers=None)`，导出和批量下载共用；保留 `ExportFileResponse = TemporaryZipResponse` 别名（`tests/test_export_delete.py` 在导入它）。`ExportArchive` 可直接复用。

## 5. 实施顺序

1. 6A 后端与 Python 测试（可以与 M1–M5 并行）。
2. 6B 前端：`formatBytes` 与 `Content-Disposition` 解析 → `selection`、`downloads` store → 下载当前图像 → 多选模式与选择栏 → 打包下载 → 守卫与提示 → Vitest。
3. 6C README（第 8 节）。

## 6. 测试

### 6.1 Python：`tests/test_image_download.py`

仿照 `tests/test_export_delete.py` 的写法（`TestClient(create_app(root, allowed_data_roots=(root.parent,)))`、Pillow 生成图片）。截断或损坏的图片要在创建 app 之前写好。

1. 单张 `download=true`：200；字节与原图相同；`子目录/同名.jpg` 的 `Content-Disposition` 含 `filename*=utf-8''` 加编码后的“同名.jpg”；`Cache-Control: no-store`。
2. 单张不带 `download`：没有 `Content-Disposition`（原行为不变）。
3. 单张：过期代际 409；`../a.jpg` 400；截断的 JPEG 425。
4. 批量：`子目录/同名.jpg`、`另一个目录/同名.jpg`、`a.png` → ZIP 条目恰好是这三个 id，字节相同，`compress_type == ZIP_STORED`；`X-Download-Count: 3`、`X-Download-Skipped: 0`；没有 `未包含的文件.txt`；文件名为 `{目录名}_3张.zip`。
5. 批量部分跳过：1 张正常、1 个不存在的 id、1 张截断图像 → ZIP 中有正常图像和 `未包含的文件.txt`（两行，含原因）；`X-Download-Skipped: 2`。
6. 全部不可用 → 404 `no_downloadable_images`。
7. 任一非法 id（`../a.jpg`、`/a.jpg`、`C:/a.jpg`）→ 400，且没有创建临时目录。
8. 缺少 `X-Requested-With` → 403 `download_forbidden`。
9. 空列表、2001 个 id → 422。
10. 把 `MAX_DOWNLOAD_BYTES` 打补丁为很小的值 → 413 `download_too_large`。
11. 过期代际 → 409 `data_directory_changed`。
12. `子目录/a.jpg` 与 `子目录\a.jpg` 视为同一张，只打包一次。
13. 打包时原图被改写（仿照 `test_original_changes_during_export_returns_error`，给 `ZipFile.write` 打补丁）→ 409 `image_changed_during_download`，临时目录已清理。
14. 发送响应时客户端断开（仿照 `test_response_send_failure_cleans_archive`）→ 临时目录已清理。
15. `/api/v1/config` 含 `download_limits`，值与常量一致。

### 6.2 Vitest

下载当前图像

1. 请求参数含 `image_id`、`download=true` 和当前 `directory_generation`；保存的文件名取自响应头；没有响应头时取 `image_id` 最后一段（子目录中的图像也只取文件名）。
2. 无当前图像、删除中、切换文件夹中、目录过期时按钮禁用。
3. 425 → 错误提示含服务端文案，不保存文件。
4. 请求返回前目录代际变化 → 不保存文件。

多选

5. 开启多选后每行出现复选框；点复选框不改变当前图像，也不发 `/annotation` 请求；点行仍会打开图像。
6. Shift 连续选择；锚点不在列表中时只切换本行。
7. “全选”只选当前筛选结果；改变搜索、状态筛选或数据筛查后，不再匹配的项被移出选择；删除已选图像后计数减少；切换文件夹后退出多选并清空选择。
8. 只勾 1 张 → 走单张接口；勾 ≥ 2 张 → 发 POST，请求体顺序与列表一致，带 `X-Requested-With`。
9. 超过上限（通过配置把上限调小）→ 提示“所选图像过多”，不发请求。
10. `X-Download-Skipped > 0` → 警告提示；为 0 → 成功提示且含张数。
11. 下载进行中：删除、切换文件夹、导出和两个下载按钮都禁用；再次点击不会发出第二个请求。
12. 退出多选会清空选择；摘要中的张数和大小正确（含 `formatBytes` 的各种进位）。

## 7. 手工验收

1. 在 Chrome 和 Edge 中各下载一次当前图像（中文文件名、位于子目录）：文件名正确，与服务器上原图的哈希一致。
2. 勾选两个子目录中的同名图像和另一张图并下载：ZIP 内有两个子目录，三张都在。
3. 勾选 3 张后，在服务器上删除其中一张、把另一张替换为截断的文件，再下载：出现“部分图像未包含”提示，TXT 中列出这两张及原因。
4. 打包过程中，在同一浏览器的另一个标签页切换文件夹：本页不保存文件，进入目录过期状态。
5. 只用键盘：Tab 到复选框、空格勾选；Shift + 点击连续选择。
6. 窄屏（≤ 680px）下，多选与两种下载都可用。

## 8. README 文案（6C）

在 README「下载与删除」一节追加：

- 预览下方的“下载当前图像”下载当前图像的原始文件，文件名与原图相同，不含标注。
- 点击图像列表标题旁的“多选”进入多选模式：勾选图像（按住 Shift 点选可连续选择），“全选”选择当前筛选结果。点击“下载所选”打包为 `文件夹名_N张.zip`，保留子目录结构，不含标注；只选一张时直接下载原图。单次最多 2000 张、合计 2 GB。下载时已被删除、仍在写入或未通过完整性检查的图像不会打包，清单见压缩包内的“未包含的文件.txt”。
- 选择只针对当前筛选结果：修改搜索、状态或数据筛查条件后，不再匹配的图像会自动取消勾选；切换文件夹会退出多选。
