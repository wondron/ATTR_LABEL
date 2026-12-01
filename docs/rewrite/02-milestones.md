# 02 里程碑

## 通用完成标准（每个里程碑都要满足）

- `python -m unittest discover -s tests` 全部通过；
- 在 `frontend/` 下 `npm run type-check`、`npm run lint`、`npm run test` 全部通过；
- `npm run build` 能成功完成；构建产物不提交（`git status` 中不应出现 `annotation_app/static/` 下的文件）；
- `AGENTS.md` 进度表已更新，提交信息以 `M<编号>:` 开头。

“移植”指把 `legacy/tests/test_frontend.cjs` 中的同名用例改写成 Vitest，断言语义不变。各里程碑要移植哪些用例，见文末的移植表。

## 并行

- M6 的后端部分（6A）只依赖现有后端，可以与 M1–M5 同时做。
- M7（拍摄计划页）只依赖 M0、M1，可以与 M2–M6 同时做。
- 并行时各用独立分支，合并前跑全部测试。

---

## M0 脚手架与构建切换

任务

1. `git mv annotation_app/static legacy/static`；`git mv tests/test_frontend.cjs tests/test_shooting_plan_frontend.cjs legacy/tests/`（只作参考，不再运行）。
2. 在仓库根目录执行 `npm create vue@latest frontend`：选 TypeScript、Pinia、Vitest、ESLint（含 Prettier）；不选 Router、JSX、端到端测试。使用当时的最新稳定版本。按 01 文档第 6 节改成双入口配置。
3. 两个入口各放一个占位 `App.vue`。`frontend/index.html` 标题为“食物图像多属性标注台”，`frontend/shooting-plan.html` 标题为“拍摄计划 · 多属性标注台”；两者都是 `<html lang="zh-CN">`，带 `<meta name="color-scheme" content="light">`，挂载点为 `<div id="app">`。
4. 把 `legacy/static/styles.css`、`directory-browser.css`、`shooting-plan.css` 复制到 `frontend/src/styles/`，标注台入口引入前两个，拍摄计划入口引入第三个。
5. 测试基础设施（`frontend/tests/helpers/`），参照旧测试的 `createApp` 实现：
   - 假服务器：可修改的服务器状态（图像列表、确认框返回值）、可覆盖的 `handler`、请求记录、下载记录；默认响应与旧测试相同；
   - 替身：`fetch`、`EventSource`、`window.confirm`、`URL.createObjectURL/revokeObjectURL`、`<a download>` 点击；
   - `vi.useFakeTimers()` 推进时间；`flush()` 清空微任务；
   - happy-dom 若缺少 `HTMLDialogElement.prototype.showModal/close`，在 setup 文件中补上。
6. 后端 B1、B2、B3、B6、B7（01 文档第 7 节）；按 01 文档第 6 节更新 `.gitignore`，加入 `postbuild` 构建标记脚本。

验收

- `npm run build` 生成 `annotation_app/static/index.html`、`shooting-plan.html`、`assets/` 和 `.build-info`，这些文件不出现在 `git status` 中。
- 在一份没有构建过前端的全新检出上，`python -m unittest discover -s tests` 全部通过。
- 启动后端：`/` 和 `/shooting-plan` 显示占位页；资源来自 `/static/assets/`，响应头为 immutable；HTML 为 `no-store`。删掉构建产物后，两者都返回 503 并提示运行 `./build_frontend.sh`。
- `./build_frontend.sh` 能完成构建（Linux 或 Git Bash）。直接运行 `bash scripts/check_frontend_build.sh`：未构建时打印“尚未构建”警告；提交了 `frontend/` 的改动但没有重新构建时打印“不一致”警告；两种情况退出码都是 0。
- `npm run dev` 下，`http://localhost:5173` 能通过代理取得 `/api/v1/config`。
- `python scripts/make_sample_data.py ./sample-data` 生成的目录能被后端正常列出。

## M1 API 层与领域逻辑

任务

1. `api/types.ts`、`api/http.ts` 和各资源模块，严格按 03 文档。
2. `domain/` 全部模块（01 文档第 4 节），逐个对照 `legacy/static/app.js` 中的同名函数实现。
3. 单元测试覆盖 04 文档中的规则：多选值归一化、默认值与配置覆盖、校验文案、序列化、筛选（属性之间 AND、多选值之间 OR、默认值匹配、“已填写”、关键词、数值相等、JSON 异常不参与）、状态优先级、根路径末三级缩写（含 Windows 路径与 `/`）、错误文案提取顺序、`Content-Disposition` 两种写法的解析。

验收：每个导出函数至少有一个测试。

## M2 浏览与预览

任务

1. 按 `legacy/static/index.html` 的结构拆出 01 文档第 4 节列出的组件，保留全部元素 id 和 class。弹窗组件此阶段可只放空壳。
2. 启动流程、配置读取（失败时用兜底选项并提示）、健康检查、图像列表、搜索与状态筛选、顶部计数、空状态。
3. 选择图像（读取预览和标注）、预览加载失败重试、缩放/适应/Esc/窗口缩放、上一张/下一张、位置文字。表单此阶段显示读到的值即可，不必能保存。

验收

- 启动后不自动选择图像，点击某行之后才请求 `/annotation`（即 `startup and live refresh...` 用例去掉实时同步部分的版本）。
- 移植表中标为 M2 的用例。
- 与旧版并排打开同一份样例数据：列表、预览、缩放的外观和文字一致。

## M3 编辑与保存

任务：11 个字段、多选互斥规则、无效值显示、校验与聚焦、草稿与脏标记、状态横幅/保存状态文案、保存/保存并下一张/保存并带入下一张、修订冲突、保存期间继续编辑、`beforeunload` 提醒、快捷键（04 文档第 9 节）。

验收：移植表中标为 M3 的用例。

## M4 实时同步与目录代际

任务：`useImageEvents`（04 文档第 7 节的全部时序）、列表合并、自动选择规则、页面隐藏与恢复、健康检查与目录过期模式（04 文档第 8 节）。

验收：移植表中标为 M4 的用例。

## M5 删除、数据筛查、统计、切换文件夹、导出

任务：04 文档第 10–14 节。

验收

- 移植表中标为 M5 的用例。
- M0 从 Python 测试中移出的断言改在 Vitest 中检查：页面渲染后存在 `dataDirectoryDialog`、`dataDirectoryForm`、`dataDirectoryPathInput`、`dataDirectoryGoButton`、`dataDirectoryUpButton`、`dataDirectoryRefreshButton`、`dataDirectoryBreadcrumbs`、`dataDirectoryList`、`dataDirectoryLoading`、`dataDirectoryEmpty`、`selectedDataDirectoryText`、`allowedDataRootsText`、`dataDirectoryError`、`cancelDataDirectoryButton`、`cancelDataDirectoryIcon`、`confirmDataDirectoryButton`、`confirmDataDirectoryButtonText`、`openStatisticsButton`、`statisticsDialog`；`GET /data-directories` 带 `directory_generation` 参数和 `X-Requested-With: annotation-ui` 请求头；目录项是带 `data-path` 的 `.directory-browser-item` 按钮，单击选中、双击进入；面包屑项为 `.directory-breadcrumb`；`POST /data-directory/select` 的请求体包含 `directory_generation`；页面中不出现 `webkitdirectory`。

## M6 新功能：下载图像

按 05 文档实施：

- 6A 后端：B4、B5 和 `tests/test_image_download.py`（可与 M1–M5 并行）；
- 6B 前端：当前图像下载、多选模式、打包下载、守卫与提示、Vitest；
- 6C README「下载与删除」一节补充说明（文案见 05 文档第 8 节）。

验收：05 文档第 6 节的测试全部通过，第 7 节的手工检查逐项通过。

## M7 拍摄计划页

任务：移植 `legacy/static/shooting-plan.html`、`shooting-plan.js`。纯函数放 `domain/shootingPlan.ts`；保留元素 id；每页 50 行分页；条件变化后的“待重新生成”提示；TXT 下载带 BOM，文件名 `拍摄计划_YYYYMMDD.txt`。页面只能调用 `/api/v1/shooting-plan` 和 `/api/v1/shooting-plan/config`，不得调用其他 `/api/v1/*` 接口（否则会创建标注会话、启动目录扫描）。

验收：移植 `legacy/tests/test_shooting_plan_frontend.cjs` 的 6 个用例；`tests/test_shooting_plan_api.py` 通过。

## M8 对齐验收与收尾

1. 按 04 文档逐节核对；与旧版并排操作同一份样例数据的副本。
2. 性能：样例 5,000 张时，首次渲染列表 < 300 ms，一次实时同步后的重新渲染 < 50 ms；20,000 张时仍能正常操作。不达标时为 `ImageList` 加固定行高的虚拟滚动（可用 `@tanstack/vue-virtual`），并保证键盘焦点、滚动位置和多选不受影响，记入 DECISIONS.md。
3. 布局：宽度 > 980px、≤ 980px、≤ 680px 三档与旧版一致；只用键盘能完成一次完整标注（选图、填写、保存、翻页）。
4. 删除 `legacy/` 和未使用的 CSS 规则；更新 README：校对开发、构建与部署说明（构建步骤已在 M0 写入）；用“资源带哈希、HTML 不缓存”替换旧的 Ctrl+F5 段落；前端测试命令改为 `cd frontend && npm run test`。
5. 全部测试通过。

---

## 旧前端测试移植表

`legacy/tests/test_frontend.cjs` 共 49 个用例（其中 2 个用例模板各对 `main_food_quality`、`water_quality` 生成一次）。

| 里程碑 | 用例 |
| --- | --- |
| M1 | root label keeps the final three path components and directory browsing uses the full path（路径缩写部分） |
| M2 | changing images cancels a pending retry for the previous preview |
| M3 | transient preview load errors retry without replacing an unsaved annotation |
| M3 | `${field}` loads legacy defaults, tracks edits, and saves decimals, zero, and cleared values（×2） |
| M3 | invalid `${field}` prevents saving and clearing it removes the validation error（×2） |
| M3 | recipe names load legacy defaults, save trimmed edits and cleared defaults, and stay with their image |
| M3 | R saves, moves next, and carries food and recipe names into the next image as an unsaved draft |
| M3 | carried names only fill default fields and never overwrite names the next image already has |
| M3 | R on an unchanged labelled image moves on without saving and still carries its names |
| M3 | R does nothing while typing, repeating, or using modifiers |
| M3 | the bottom-right corner shows every shortcut: E and R on their buttons, the rest in one row（改为检查渲染后的 DOM） |
| M4 | startup and live refresh list paths without loading images until a row is clicked |
| M4 | live refresh preserves selected image, form draft, and annotation request count |
| M4 | first newly written image waits for a click when the folder started empty |
| M4 | continuous camera events cannot keep postponing the first list refresh |
| M4 | event-stream reconnect reconciles photographs written during the subscription gap |
| M4 | event-stream failure falls back to polling without a manual page refresh |
| M5 | root label keeps the final three path components and directory browsing uses the full path（目录浏览部分） |
| M5 | switching folders clears a selected image and waits for another click before loading |
| M5 | applying filters before the first click leaves matching images unloaded |
| M5 | D does not delete while typing, composing, repeating, or using modifiers |
| M5 | button and D both confirm the filename and permanent deletion; cancel preserves draft |
| M5 | successful deletion selects next image and removing the last image shows empty state |
| M5 | deletion in flight cannot be submitted twice or switch the selected image |
| M5 | partial failure keeps the remaining original and updates removed annotation status |
| M5 | partial deletion of a saved annotation marks the preserved form as an unsaved draft |
| M5 | a failed delete response reconciles with the actual image list |
| M5 | known deletion result remains reflected when list reconciliation fails |
| M5 | unknown disk state disables saving until reconnect confirms deletion |
| M5 | reconnect after uncertain partial deletion preserves draft and permits a fresh annotation save |
| M5 | late list responses cannot resurrect an image after a completed deletion |
| M5 | D cannot delete through either modal dialog |
| M5 | a directory-generation conflict preserves draft and prevents subsequent deletion |
| M5 | download reports no annotated data and uses the current folder ZIP filename |
| M5 | statistics use the applied attribute, filename, and status filter intersection |
| M5 | an empty filter result sends an empty statistics scope and displays zero totals |
| M5 | statistics discard an outdated response and coalesce live updates into the latest scope |
| M5 | recipe filters support defaults, exact names, keywords, and filled names |
| M5 | attribute defaults include unannotated and missing fields, distinguish zero, and exclude invalid JSON |
| M5 | configured defaults apply equally to missing fields and unannotated images |
| M5 | all eleven attribute filters combine with AND, checkbox choices use OR, and filename/status filters remain active |
| M5 | cancel discards dialog edits, reset only changes draft conditions, and clear restores all images |
| M5 | no matching attributes clear the preview and disable editing until conditions are cleared |
| M5 | applying a filter that removes a dirty image requires discard confirmation and preserves a cancelled draft |
| M5 | a filter retaining the current image uses saved values and preserves its unsaved form |
| M5 | the filter dialog blocks deletion, saving, and navigation shortcuts even from its non-input controls |
| M5 | saving annotations refreshes attribute matches and advances when the saved image no longer matches |
| M5 | live image updates obey applied filters and select a new matching image after the old match changes |
| M7 | `legacy/tests/test_shooting_plan_frontend.cjs` 全部 6 个用例 |
