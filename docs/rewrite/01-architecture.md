# 01 架构

## 1. 目标与范围

目标

- 用 Vue 3 + TypeScript 重写前端，替换 `annotation_app/static/` 中的原生 JS（`app.js` 约 3,000 行，另有拍摄计划页）。用户可见行为、文案、快捷键和外观与旧版一致。
- 新增下载图像功能（05 文档）。
- 前端和后端是两个独立进程：后端用 nohup 在后台运行 `python -m backend`（默认 `127.0.0.1:8577`），前端由 PM2 运行 Vite（`127.0.0.1:5173`），浏览器打开 5173 即可标注。服务器因此需要 Node（可装进现有 Conda 环境）和 PM2。可选的静态构建产物仍不进 git。

不做

- 不重写后端，不换掉 FastAPI。
- 不改标注 JSON 格式（`annotation_version` 1.7）、现有接口格式、会话与目录代际机制（下载功能新增的接口除外）。
- 不改视觉设计，不引入 UI 组件库，不加登录。

## 2. 关键决策

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | 保留 Python 后端 | 文件监听、原子写入、修订冲突、目录代际、图片完整性校验都有测试覆盖；换成 Node 没有收益，只有回归风险 |
| D2 | Vue 3（`<script setup lang="ts">`，Composition API）+ Vite + Pinia；TypeScript `strict: true`；禁止 `any` | 任务要求；Pinia 承载跨组件的会话、列表和编辑状态 |
| D3 | 四个 Vite 入口（多页）：`index.html` 标注台、`shooting-plan.html` 拍摄计划、`annotation-guide.html` 标注规范、`monitor.html` 资源监控；不用 vue-router | 后端 `/` 和 `/shooting-plan` 两个路由保持不变，资源监控另加 `/monitor`；标注规范在开发服务器为 `/annotation-guide.html`，静态构建为 `/static/annotation-guide.html`，不需要后端路由 |
| D4 | 构建产物输出到 `backend/static/`，**不进 git**（加入 `.gitignore`）。日常启动不依赖这次构建：由 PM2 运行的 Vite 提供页面。若仍需静态产物，可运行 `./build_frontend.sh` 或 `cd frontend && npm run build` | 仓库只放源码；可选产物在需要时生成。服务器或开发机都需要 Node 才能运行前端；装不了 Node 时的静态复制办法见第 6 节 |
| D5 | 带内容哈希的资源长期缓存，HTML 不缓存 | 取代旧版的 `?v=` 参数；升级后不必再按 Ctrl+F5 |
| D6 | 沿用旧版 DOM 结构、元素 id 和 class 名；旧 CSS 原样移植为全局样式 | 外观天然一致；旧测试按 id 取元素，移植成本低 |
| D7 | 不用组件库；确认框继续用 `window.confirm` | 与旧版一致，测试中容易替换 |
| D8 | 测试：Vitest + @vue/test-utils + happy-dom；旧 `node:test` 用例逐条移植；后端继续用 unittest | 旧前端测试覆盖了大量竞态规则，是行为对齐的验收依据 |
| D9 | 用 npm，提交 `package-lock.json` | Windows 开发机上最少的额外工具 |
| D10 | 图像列表先不做虚拟滚动；列表数组用 `shallowRef` 保存、整体替换 | 旧版也是全量渲染；M8 按性能指标决定是否追加 |
| D11 | 跨 store 的流程集中在 `stores/workspace.ts`，基础 store 只管自己的状态 | 选择、保存、删除、同步都会同时改列表和编辑区，集中编排可避免 store 互相引用 |

## 3. 目录结构（完成后）

```text
ATTR_LABEL_VUE/
├── AGENTS.md  CLAUDE.md
├── build_frontend.sh              # 可选静态构建（M0 新增）；日常启动不需要
├── backend/                        # FastAPI 后端（Python 包；官方入口 python -m backend）
│   ├── __init__.py  __main__.py  app.py  server.py
│   ├── core/  api/  schemas/  repositories/  services/
│   └── static/                     # Vite 构建产物，不进 git，由 build_frontend.sh 生成
│       ├── index.html
│       ├── shooting-plan.html
│       ├── annotation-guide.html
│       ├── monitor.html
│       ├── docs/                   # 标注规范和图例的副本，由 annotation-guide.ts 复制
│       ├── .build-info             # 构建标记：frontend 目录的 git tree 哈希
│       └── assets/                 # 文件名带内容哈希
├── frontend/
│   ├── package.json  package-lock.json
│   ├── vite.config.ts  tsconfig*.json  eslint.config.*
│   ├── ecosystem.config.cjs        # PM2 配置，只管理前端
│   ├── scripts/api-target.ts  write-build-info.mjs  # 从配置读取前端端口、推导 /api 代理目标；postbuild 写 .build-info
│   ├── scripts/annotation-guide.ts # Vite 插件：给规范页提供 docs/ 下的标注规范和图例
│   ├── index.html                  # 入口 1：标注台
│   ├── shooting-plan.html          # 入口 2：拍摄计划
│   ├── annotation-guide.html       # 入口 3：标注规范
│   ├── monitor.html                # 入口 4：资源监控
│   ├── src/
│   │   ├── annotation/             # main.ts、App.vue、components/
│   │   ├── shooting-plan/          # main.ts、App.vue、components/
│   │   ├── annotation-guide/       # main.ts、App.vue
│   │   ├── monitor/                # main.ts、App.vue、components/（趋势图为手绘 SVG）
│   │   ├── components/             # 入口共用的组件：AppIcon.vue（内联线性图标）
│   │   ├── api/                    # 类型化接口层（不依赖 Vue）
│   │   ├── domain/                 # 纯函数业务规则（不依赖 Vue）
│   │   ├── stores/                 # Pinia
│   │   ├── composables/            # 浏览器副作用：SSE、定时器、快捷键、下载
│   │   └── styles/                 # 全局样式；设计约定写在 styles.css 开头
│   └── tests/
│       ├── helpers/                # 假服务器、假 EventSource、挂载工具
│       ├── unit/                   # domain/、api/
│       └── app/                    # 挂载整个页面的行为测试（移植自旧测试）
├── legacy/                         # 旧前端，只作参考，M8 删除
│   ├── static/                     # 原 annotation_app/static/
│   └── tests/                      # 原 tests/*.cjs（不再运行）
├── scripts/                        # backend.sh（后端启停）；M0 新增：make_sample_data.py、check_frontend_build.sh
├── logs/                           # backend-YYYY-MM-DD.log、backend.pid，不进 git
├── tests/                          # Python 测试（保留；M6 新增下载测试）
└── docs/rewrite/                   # 本文档集
```

## 4. 前端分层

依赖只能向下：

```text
components/*.vue ──► stores/workspace.ts ──► 基础 stores ──► api/ ──► fetch / EventSource
        │                    │                    └────────► domain/
        └──► stores/guards（只读）
composables/（SSE、定时器、键盘、Blob 下载）由 App.vue 或 workspace 调用
```

### domain/（纯函数，直接单测）

| 模块 | 内容（对照 `legacy/static/app.js` 同名函数） |
| --- | --- |
| `fields.ts` | 字段名、标签、内置默认值；配置读取失败时使用的兜底选项（即旧版 `DEFAULT_OPTIONS`，含“小炸篮”） |
| `annotations.ts` | `createEmptyAnnotations`、`normaliseMulti`、`normaliseAnnotations`、`serialiseAnnotations`、`validateDraft`（返回 字段→错误文案）、`carriedNames` |
| `filters.ts` | 数据筛查字段定义、`matchesAnnotationFilters`、`listFilteredImages`、筛查摘要与悬停文案 |
| `images.ts` | `imageStatus`、计数、列表合并（`mergeImageItems` 的纯函数版本：输入旧列表、新列表、当前图像、是否有属性筛选、是否有未保存修改，输出新列表与对当前图像的处理） |
| `format.ts` | 根路径缩写（保留末三级）、百分比、文件夹名、`Content-Disposition` 解析、字节数格式化 |
| `shootingPlan.ts` | `parseFoods`、`portionLabels`、`estimatePlan` |
| `markdown.ts` | `renderMarkdown`：把标注规范用到的 Markdown 转成 HTML（旧版没有） |

### api/

- `http.ts`：封装 `fetch`（`cache: "no-store"`；有请求体时带 `Content-Type: application/json`；带 `Accept: application/json`）。非 2xx 时解析错误体，抛出 `ApiError { status, code, detail, message }`，文案提取顺序见 03 文档第 1 节。提供 `withGeneration(path)`：自动追加当前 `directory_generation`。
- 收到 409 `data_directory_changed` 时：**只有当该请求使用的代际仍等于当前代际**，才调用 `session.markStale(detail)`；否则静默丢弃（页面已经切到新目录，旧请求的结果没有意义）。
- 每类资源一个模块：`config.ts`、`images.ts`、`annotation.ts`、`statistics.ts`、`directories.ts`、`exportArchive.ts`、`download.ts`（M6）、`shootingPlan.ts`。
- DTO 类型集中在 `api/types.ts`，与 03 文档一致。

### stores/（Pinia，setup 写法）

| store | 内容 |
| --- | --- |
| `session` | 配置、字段选项、`directoryGeneration`、过期标志 `stale`、服务状态、根路径；`markStale(detail)` |
| `images` | 列表（`shallowRef`）、汇总计数、搜索词、状态筛选、属性筛选、草稿 id 集合、`filtered`（computed）、`listRevision` |
| `editor` | 当前图像、草稿、`dirty`、`editRevision`、修订号、`annotationExists/Invalid`、`loadingAnnotation`、`annotationLoadFailed`、`saving`、`deleting`、`imageStateUncertain`、`hasSelectedImage`、`loadSequence`、预览重试次数、缩放 |
| `selection` | 多选（M6，见 05 文档） |
| `downloads` | 当前下载任务：`null` / `"export"` / `"current"` / `"selection"`（M6 前只有 `"export"`） |
| `statistics`、`directoryBrowser`、`toasts` | 各自弹窗和提示的状态 |
| `guards` | 只读 computed：所有按钮和动作的可用性，按 04 文档第 1 节的守卫表实现，全应用只此一处 |
| `workspace` | 跨 store 的流程：启动、选择图像、保存、删除、静默同步与合并、提交筛选、切换目录、过期处理、导出与下载 |

### composables/

`useImageEvents`（SSE、重连退避、校准轮询、页面可见性）、`useShortcuts`、`useZoom`、`useBeforeUnload`、`saveBlob`。

### components/（标注台）

```text
TopBar.vue                  品牌、根路径、统计药丸、右侧按钮、服务状态
ImageSidebar.vue            标题、计数、多选开关(M6)、ListTools、SelectionBar(M6)、ImageList
  ListTools.vue             搜索、状态筛选、数据筛查按钮、筛查摘要
  ImageList.vue / ImageListItem.vue
  SelectionBar.vue          M6
ViewerPanel.vue             头部、预览舞台、ZoomToolbar、底栏（翻页、下载当前图像(M6)、删除）
AnnotationPanel.vue         StatusBanner、AnnotationForm、保存按钮与快捷键说明
  AnnotationForm.vue        11 个字段
  ChoiceGroup.vue           多选标签组
AnnotationFilterDialog.vue
StatisticsDialog.vue / StatisticsFieldCard.vue
DirectoryDialog.vue
ToastRegion.vue
```

组件只渲染状态、把用户操作交给 `workspace`；不直接调用 `fetch`；按钮的 `disabled` 一律来自 `guards`。

## 5. 横切约定

1. **竞态守卫**照搬旧实现：`loadSequence`（读取图像）、`statisticsSequence`、`listRevision`（列表与保存/删除之间）、`directoryGeneration`（目录）。每个异步响应返回后先核对，过期就丢弃。
2. **动作自带守卫**：快捷键直接调用动作，不经过按钮，所以每个动作函数开头要再检查一次条件（旧版每个动作开头都有 guard），条件与 `guards` 共用同一套 getter。
3. **定时器和 `EventSource`** 只在 composable 中创建；切换目录、页面隐藏、卸载时清理。测试用 `vi.useFakeTimers()`。
4. **大数组**用 `shallowRef` 保存、整体替换；更新某一项时复制数组、替换该项。不要对上万条记录做深层响应式。
5. **前端以 `image_id` 为唯一键**，不再使用旧代码里的 `id`、`annotated` 兼容别名（`annotated` 就是 `annotation_exists`）。
6. 不使用 localStorage / sessionStorage（旧版没有）。
7. 样式：入口全局引入移植来的旧 CSS；新组件（M6 的多选、下载）样式写在 SFC 的 `<style scoped>` 中，并复用 `:root` 中的设计变量，不改变量的值。

## 6. 构建与部署

`frontend/vite.config.ts` 要点：

```ts
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { annotationGuide } from "./scripts/annotation-guide.ts";
import { resolveApiTarget, resolveWebPort } from "./scripts/api-target.ts";
import { trafficMonitor } from "./scripts/traffic-monitor.ts";

const projectDir = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ command }) => ({
  plugins: [vue(), annotationGuide(projectDir), trafficMonitor()],
  base: command === "build" ? "/static/" : "/",
  build: {
    outDir: "../backend/static",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: "index.html",
        "shooting-plan": "shooting-plan.html",
        "annotation-guide": "annotation-guide.html",
        monitor: "monitor.html",
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: command === "serve" ? resolveWebPort(projectDir) : undefined,
    strictPort: true,
    proxy: command === "serve" ? { "/api": { target: resolveApiTarget(projectDir) } } : undefined,
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
}));
```

- 后端启动：`scripts/backend.sh start [数据目录]`，另有 `stop`、`restart [数据目录]`、`status`。脚本只做三件事：按 `PYTHON_BIN`、`CONDA_BASE_DIR`/`CONDA_ENV_NAME`、当前环境（Windows 为 PATH 中的 `python`，其他系统为 `python3`）的顺序找解释器；用 nohup 后台运行 `python -m backend --no-browser`，PID 写入 `logs/`，日志由后端按日期写入 `logs/backend-YYYY-MM-DD.log`（`--log-dir`，见 `backend/core/daily_log.py`），保留最近 5 天；等到日志出现 uvicorn 监听地址才返回。其余配置（数据目录、监听地址、端口等）由 `python -m backend` 读取和校验。Windows 须在 Git Bash 中运行，脚本改用同目录的 `pythonw.exe`，因为 nohup 挡不住终端关闭时的控制台事件；停止时直接结束进程。
- 前端启动：在 `frontend/` 下执行 `pm2 start ecosystem.config.cjs`，应用名 `attr-label-frontend`，直接运行 Vite（`http://127.0.0.1:5173`），只保存报错日志。Node 依次取当前激活的 Conda 环境、`PATH`，都不满足 `package.json` 的 `engines` 时报错，不启动。`npm run dev` 是前台调试用的纯 Vite，不启动后端。`/api` 代理目标由 `frontend/scripts/api-target.ts` 从同一份配置的 `LABEL_HOST`、`LABEL_PORT` 推导，可用 `LABEL_API_TARGET` 直接指定。端口由 `LABEL_WEB_PORT` 设置，默认 5173，被占用时报错退出，不自动换端口。会话 cookie 由经代理的第一个 `/api/v1/*` 请求创建，SSE 也经代理透传。开发时拍摄计划页地址为 `/shooting-plan.html`；若使用静态构建，则仍由后端在 `/shooting-plan` 提供，页面中的链接保持 `/shooting-plan`。
- 资源监控：`scripts/monitor.sh start|stop|restart|status`，找 Python 的规则与后端脚本相同，用 nohup 后台运行 `scripts/resource_monitor.py`（依赖 psutil），PID 写入 `logs/monitor.pid`。每到整分钟把服务器、后端、前端的 CPU、内存、磁盘、网速和响应时间追加到 `logs/monitor/YYYY-MM-DD/HH.log`，保留最近 10 天。前后端的网速和请求数由 Vite 插件 `frontend/scripts/traffic-monitor.ts` 统计（浏览器连接与代理到后端的连接各自收发的字节数），监控每分钟从 `/__monitor/traffic` 读取一次，该地址只回应本机。后端代码不参与。同一组的数值另写一行 JSON 到同名的 `HH.jsonl`；后端 `GET /api/v1/monitor` 读取它们，标注台顶栏的“资源监控”在新标签页打开 `/monitor` 页面显示（B8）。说明见 README「资源监控」。
- 配置：前后端读取同一份 YAML——非空 `ENV_FILE`（必须存在且可读，否则报错且不回退），否则 `config/config.yaml`，都没有则使用代码缺省。`config/config.example.yaml` 只作模板，运行时不读。
- 构建产物不进 git：`.gitignore` 含 `backend/static/`、`frontend/node_modules/`、`sample-data/`。Python 测试不依赖构建产物（第 7 节 B2）。
- 构建标记：`frontend/package.json` 的 `postbuild` 运行 `frontend/scripts/write-build-info.mjs`，把 `git rev-parse HEAD:frontend` 的结果写入 `backend/static/.build-info`。这个值是 `frontend/` 在当前提交中的 tree 哈希，只由内容决定。`frontend/` 有未提交改动时在末尾加 `-dirty`；取不到 git 信息时写 `unknown`。
- 部署与再次启动：准备好 `config/config.yaml`（从 `config/config.example.yaml` 复制，不要提交）和 Node、PM2、Python 依赖后，分别启动后端和前端。两者互不依赖，可单独重启；关闭终端后继续运行。更新步骤和命令表见 README「进程管理」。

`build_frontend.sh`（放在仓库根目录；LF 换行，`#!/usr/bin/env bash`，`set -euo pipefail`；配置加载规则与前后端相同：非空 `ENV_FILE`，否则 `config/config.yaml`，都没有则用代码缺省；不再读取 `.env`）仍可用于生成静态产物，但不是日常启动的必要步骤：

1. 确定 Node 所在目录，依次取：配置文件或进程环境中的 `NODE_BIN_DIR`；若显式配置了 `CONDA_ENV_NAME` 且该环境的 bin 目录里有 `node`，用该目录（`base` 环境为 `${CONDA_BASE_DIR}/bin`，其余为 `${CONDA_BASE_DIR}/envs/${CONDA_ENV_NAME}/bin`）；否则用 PATH 中的。把该目录放到 PATH 最前面（npm 要找同目录的 node）。
2. 找不到 Node，或主版本低于 22 时，报错退出并提示下面的安装方法。
3. 在 `frontend/` 中运行 `npm ci`、`npm run build`。

`scripts/check_frontend_build.sh` 仍保留在仓库中，只打印警告、始终以 0 退出，但日常启动不调用它（页面由 Vite 提供，不依赖 `backend/static/` 是否已构建）：

- `backend/static/index.html` 不存在 → 警告“前端尚未构建，页面将无法打开。请运行 ./build_frontend.sh”。
- `.build-info` 与 `git rev-parse HEAD:frontend` 不一致 → 警告“前端构建与当前代码不一致，请运行 ./build_frontend.sh 后再重启”。不在 git 仓库中时跳过这项比较。

服务器上的 Node：

- 推荐装进现有 Conda 环境，不需要 root：`conda install -n <环境名> -c conda-forge "nodejs>=22"`。也可以用系统包或 nvm 安装，再在 `config/config.yaml` 或进程环境中设置 `NODE_BIN_DIR`。模板 `config/config.example.yaml` 含带注释的可选项 `# NODE_BIN_DIR:`。
- npm 官方源访问慢或不通时，可在 `config/config.yaml` 或进程环境中加一行 `npm_config_registry: https://registry.npmmirror.com`。`./build_frontend.sh` 会导出已加载文件中的变量（非空进程环境变量优先，空字符串视为未设置）。
- 服务器无法安装 Node 时：在开发机检出同一提交，运行 `cd frontend && npm ci && npm run build`，再把整个 `backend/static/` 复制到服务器的同一位置（如 `rsync -a --delete`）。`.build-info` 只由 `frontend/` 的内容决定，同一提交下与服务器一致，不会误报。

## 7. 后端改动清单（只有这些）

| # | 改动 | 里程碑 |
| --- | --- | --- |
| B1 | `main.py` 的 `disable_ui_asset_cache` 中间件：`/static/assets/` 下的响应改为 `Cache-Control: public, max-age=31536000, immutable`，并去掉 `Pragma`、`Expires`；`/`、`/shooting-plan`、其余 `/static/*`（含 HTML）及原有接口保持 `no-store, max-age=0` | M0 |
| B2 | 改写依赖旧前端文件的 Python 测试（下表） | M0 |
| B3 | `scripts/make_sample_data.py`：用 Pillow 生成样例目录——含子目录、两个子目录下的同名文件、已标注/未标注/JSON 异常/截断图像；`--count N` 可生成大量小图供性能测试；目标目录必须不存在或为空，否则退出 | M0 |
| B4 | `GET /api/v1/config` 增加 `download_limits`；`GET /api/v1/image` 增加 `download` 参数；新增 `POST /api/v1/images/download`（05 文档） | M6，可提前并行 |
| B5 | 把 `ExportFileResponse` 泛化为导出与批量下载共用的临时 ZIP 响应类，保留 `ExportFileResponse` 这个名字（测试在导入） | M6 |
| B6 | `create_app` 增加可选参数 `static_dir`（默认 `STATIC_DIR`），`/`、`/shooting-plan` 和 `/static` 挂载都使用它。对应的 HTML 不存在时，`/` 和 `/shooting-plan` 都返回 503 页面，提示“前端尚未构建，请在服务器上运行 ./build_frontend.sh 后刷新页面。”（现在 `/` 的提示是让人检查 index.html，`/shooting-plan` 缺文件时直接报错） | M0 |
| B7 | 部署脚本：新增 `build_frontend.sh`、`scripts/check_frontend_build.sh`，`start.sh` 与 `restart.sh` 调用检查，`.env.example` 增加可选的 `NODE_BIN_DIR`（均见第 6 节）；`test_package_integrity.py` 的 shebang 与 LF 检查覆盖这两个新脚本；README 的安装与部署章节写明 Node 要求和构建步骤 | M0 |
| B8 | 资源监控页：新增 `GET /api/v1/monitor`（读 `logs/monitor` 下的 `.jsonl`，03 文档第 8 节）和 `/monitor` 页面路由；`create_app` 增加可选参数 `monitor_dir`（默认 `logs/monitor`）；两者都不创建标注会话，响应 `no-store`。见 DECISIONS 2026-12-07 | 收尾 |

B2 需要改写的测试：

| 测试 | 现在检查 | 改为 |
| --- | --- | --- |
| `test_package_integrity.py::test_runtime_files_and_dependencies_are_complete` | `static/app.js`、`styles.css`、`directory-browser.css` 存在 | 不再要求 `annotation_app/static/` 下的任何文件；要求 `frontend/package.json`、`frontend/package-lock.json`、`frontend/index.html`、`frontend/shooting-plan.html`、`build_frontend.sh`、`scripts/check_frontend_build.sh` 存在，且 `.gitignore` 含 `backend/static/` |
| `test_annotation_parsing.py::test_small_frying_basket_uses_correct_spelling_only` | `app.js` 中含“小炸篮” | `frontend/src/domain/fields.ts` 中含“小炸篮” |
| `test_directory_switch.py::test_frontend_contains_server_path_dialog` | HTML 中的元素 id、`app.js` 中的请求代码、`?v=` 脚本标签 | 用“假构建”夹具（见表后说明）创建 app：`/` 返回夹具中的 `index.html`，缓存头为 `no-store, max-age=0`；请求其中引用的 `/static/assets/…js` 得到 200 和 immutable 缓存头。元素 id 与请求格式的断言移到 Vitest，在 M5 验收 |
| `test_directory_switch.py::test_frontend_contains_clickable_server_directory_browser` | 同上 | 同上（两处可共用一个测试辅助函数） |
| `test_realtime_statistics.py` 中请求 `/`、`/static/app.js`、`/static/directory-browser.css` 的断言 | 静态文件与元素 id | 保留其中的路由断言；静态部分改用同一夹具做上面的检查 |
| `test_shooting_plan_api.py::test_page_and_assets_are_available_without_annotation_session` | `shooting-plan.css`、`shooting-plan.js` | 用同一夹具：`/shooting-plan` 仍为 `no-store`、包含“拍摄计划”、不设置 cookie、不创建会话；它引用的资源返回 200 且为 immutable |

“假构建”夹具：在临时目录中写入最小的构建产物——`index.html`（含 `<div id="app"></div>` 和 `<script type="module" src="/static/assets/index-test.js"></script>`）、`shooting-plan.html`（标题含“拍摄计划”，引用 `/static/assets/shooting-plan-test.js`）以及这两个脚本文件——再用 `create_app(..., static_dir=夹具目录)` 启动（B6）。另加一个用例：`static_dir` 为空目录时，`/` 和 `/shooting-plan` 返回 503，页面提示运行 `./build_frontend.sh`。这样 Python 测试不依赖真实构建，在没有 Node 的环境里也能全部通过。

上表测试中检查 `app.js` 源码片段的断言（函数名、`apiRequest(...)` 等代码字符串、`byId` 引用的 id 都存在于 HTML）属于旧实现细节，直接删除，不移植；它们的行为含义改在 M5 用 Vitest 验收（02 文档 M5）。

除上述各项外，不改其他接口的路径、参数、响应格式、错误码，不改会话 cookie、目录代际、监听器和仓库逻辑。
