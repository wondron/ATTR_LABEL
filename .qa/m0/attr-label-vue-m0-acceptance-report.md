# ATTR_LABEL_VUE M0 独立验收报告

- 时间：2026-11-30 22:24 MST (America/Denver)
- 机器：wondron（`fada9197-1d47-44f2-8e45-fdb157d8e181`）
- 仓库：`C:\Users\47202\PROJECT\ATTR_LABEL_VUE`
- HEAD：`59d94b873807a0904a42cc766afdc28ecf31cdf2`（main 跟踪 origin/main，远程本地旁路仓 `C:/Users/47202/PROJECT/ATTR_LABEL`）
- 解释器：`D:\99-tools\anaconda\envs\onnxgpu\python.exe 3.11.18`；Node `v24.22.1 / npm 11.19.1`；Git Bash `D:\99-tools\Git\bin\bash.exe (GNU bash 5.2.37 x86_64-pc-msys)`
- 默认 `bash`：`C:\Users\47202\AppData\Local\Microsoft\WindowsApps\bash.EXE (WSL)`（WSL，不是 Git Bash）
- 本轮未 commit/push，未改业务代码，未改旁路仓或 git 远程，未更新进度表。

## 总评：有条件通过

- 前端脚手架、B1–B6、B7 脚本可完成构建、钩子位置、.env.example 与 README 安装部署步骤均已用命令和真实 HTTP 请求验证通过。
- 存在产品缺陷 D1：当前 frontend 未入库时 check_frontend_build.sh 误报不一致（退出码仍为 0）。
- 存在文档缺陷 D2：README 残留已搬迁的 node --test 路径。
- 本机默认 PATH 下 python -m unittest discover -s tests 不能全部通过（8 失败 / 4 跳过）。已独立复核：1 项为 HEAD 起就存在的过时 requests 断言（U-REQUESTS）；7 项为默认 bash 落入 WSL 的环境限制，改用 Git Bash 后全部通过，且这些用例本来截断在检查钩子之前（U-RESTART）。不以「全部 95 项通过」作为本环境事实。
- 未执行会接管进程的真实 start.sh/restart.sh；start.sh 钩子仅通过源码位置核对。test_shell_config 在本机跳过。
- 官方 npm run lint 含 --fix，本轮改为无 --fix 的 oxlint/eslint，以避免改业务文件。
- AGENTS.md 进度表仍为「未开始」、工作树未单独提交：按本次验收约束未将其判为必须修复的产品失败。
- 03-api-contract.md 没有额外的静态页缓存条款（仅有前端 fetch cache:"no-store" 与 /image 的 no-cache）；静态页缓存以 01 §6–7 / D5 为准，已按该文档验收。

## 验收项

| ID | 项 | 结论 |
| --- | --- | --- |
| BASE-HEAD | HEAD / 跟踪 / 远程 / 工作树 | **PASS** |
| FE-1 | 双入口 HTML（标题、lang、color-scheme、#app） | **PASS** |
| FE-2 | Vite / Vitest 配置按 01 §6 | **PASS** |
| FE-3 | legacy 搬迁（git mv） | **PASS** |
| FE-4 | .gitignore 含 annotation_app/static/、frontend/node_modules/、sample-data/ | **PASS** |
| FE-5 | fields.ts 含「小炸篮」 | **PASS** |
| FE-6 | 占位页与样式拷贝 | **PASS** |
| FE-7 | frontend/tests/helpers 测试基础设施 | **PASS** |
| FE-8 | 在 frontend/ 独立重跑 type-check、lint、test | **PASS** |
| FE-9 | npm run build 产物与 .build-info，且不出现在 git status | **PASS** |
| FE-10 | postbuild 写 .build-info | **PASS** |
| FE-11 | npm run dev 经代理取得 /api/v1/config | **PASS** |
| B1 | /static/assets/ 长缓存；/、/shooting-plan、其他 /static/* 为 no-store | **PASS** |
| B2 | 假构建夹具、空 static_dir 503、小炸篮改对 fields.ts、相关测试改写 | **PASS** |
| B3 | make_sample_data.py 子目录/同名/标注状态/--count/非空退出 2 | **PASS** |
| B6 | create_app(..., static_dir=)；缺 HTML 时 503 且文案按文档 | **PASS** |
| B7-SCRIPTS | build_frontend.sh 与 check_frontend_build.sh 形式、Node 解析、能完成构建 | **PASS** |
| B7-CHECK | check_frontend_build.sh 警告文案与退出码 0 | **CONDITIONAL** |
| B7-HOOKS | 挂到 start.sh/restart.sh；.env.example NODE_BIN_DIR；README 安装部署 | **PASS** |
| U-SUITE | 本机 unittest discover 全量（对照「全部通过」） | **FAIL** |
| U-REQUESTS | 复核 requirements 含 requests 却断言不含 | **PASS_AS_OUTDATED_TEST** |
| U-RESTART | 复核 test_restart_shutdown 7 失败是否属实、是否漏 M0 钩子 | **PASS_AS_ENV_LIMIT** |
| U-SKIP | 4 个 skipped | **SKIP** |

### BASE-HEAD HEAD / 跟踪 / 远程 / 工作树 — PASS

HEAD=59d94b873807a0904a42cc766afdc28ecf31cdf2，分支 main，跟踪 origin/main（同 SHA）。origin=C:/Users/47202/PROJECT/ATTR_LABEL。工作树含未提交前端与后端改动，以及未跟踪的 AGENTS.md、CLAUDE.md、docs/rewrite/、frontend/、build_frontend.sh、scripts/、tests/frontend_build_fixture.py。验收前后 SHA256 基线 72 个源文件完全一致（PROTECTION OK）。未改旁路仓、未改远程、未 commit/push/checkout/reset/stash/rebase。

### FE-1 双入口 HTML（标题、lang、color-scheme、#app） — PASS

frontend/index.html 标题「食物图像多属性标注台」；frontend/shooting-plan.html 标题「拍摄计划 · 多属性标注台」；两者均为 <html lang="zh-CN">、<meta name="color-scheme" content="light">、<div id="app">。

### FE-2 Vite / Vitest 配置按 01 §6 — PASS

vite.config.ts：base 在 build 时为 /static/、开发为 /；outDir=../annotation_app/static；emptyOutDir true；input 含 index 与 shooting-plan；proxy /api -> http://127.0.0.1:8577；alias @。vitest.config.ts：happy-dom、setupFiles=tests/helpers/setup.ts、include tests/**/*.{test,spec}.ts。

### FE-3 legacy 搬迁（git mv） — PASS

git status 显示 7 个 annotation_app/static/* 与 2 个 tests/*.cjs 已暂存为 rename 到 legacy/static/ 与 legacy/tests/，内容哈希与搬迁后文件一致（0 行差）。

### FE-4 .gitignore 含 annotation_app/static/、frontend/node_modules/、sample-data/ — PASS

工作树 .gitignore 含这三项。git check-ignore -v 确认构建产物被忽略。

### FE-5 fields.ts 含「小炸篮」 — PASS

frontend/src/domain/fields.ts 的 DEFAULT_OPTIONS.accessory_type 含「小炸篮」。unittest test_small_frying_basket_uses_correct_spelling_only 通过，断言指向该文件。

### FE-6 占位页与样式拷贝 — PASS

两个 App.vue 为占位文案。annotation/main.ts 引入 styles.css 与 directory-browser.css；shooting-plan/main.ts 引入 shooting-plan.css。三份 CSS 与 legacy/static 对应文件 SHA256 完全相同。

### FE-7 frontend/tests/helpers 测试基础设施 — PASS

存在 server.ts（可改状态/handler/请求与下载记录）、stubs.ts（fetch 以外的 EventSource、confirm、createObjectURL、<a download>）、flush.ts、setup.ts（补 HTMLDialogElement.showModal/close）。helpers.spec.ts 覆盖 confirm、EventSource/object URL/download、fake timers+flush。npm run test：2 files / 5 tests passed。

### FE-8 在 frontend/ 独立重跑 type-check、lint、test — PASS

npm run type-check 退出码 0；npx oxlint . 退出码 0；npx eslint . --cache 退出码 0（未跑官方 npm run lint，因其脚本带 --fix，避免改工作树）；npm run test 退出码 0，5 passed。

### FE-9 npm run build 产物与 .build-info，且不出现在 git status — PASS

npm run build 退出码 0。生成 annotation_app/static/{index.html,shooting-plan.html,.build-info,favicon.ico,assets/*}。产物被 .gitignore 忽略。git status 中 annotation_app/static 仅有已暂存的旧文件 D/R（git mv），无新构建文件。build-info 内容为 unknown（frontend 尚未进入 HEAD，符合文档「取不到 git 信息时写 unknown」）。构建后 HTML 标题、#app、/static/assets/ 哈希资源均正确。

### FE-10 postbuild 写 .build-info — PASS

package.json 有 postbuild: node ./scripts/write-build-info.mjs；两次构建日志均执行了该脚本。

### FE-11 npm run dev 经代理取得 /api/v1/config — PASS

临时数据目录生成样例后，启动 run_annotation_ui.py --host 127.0.0.1 --port 8577（PID 47716）与 npm run dev -- --port 5173 --strictPort（npm PID 29000）。GET http://127.0.0.1:5173/api/v1/config 与直连 8577 均为 200（响应约 2126 字节，含 annotation_version 1.7 与临时 data_dir）。结束后已杀掉进程及残留 cmd/node，5173/8577 无监听；未生成仓内 sample-data/、annotation.pid、annotation.log。

### B1 /static/assets/ 长缓存；/、/shooting-plan、其他 /static/* 为 no-store — PASS

隔离 TestClient（假构建夹具）：/ 与 /shooting-plan 为 Cache-Control: no-store, max-age=0，Pragma: no-cache，Expires: 0；/static/assets/index-test.js 与 shooting-plan-test.js 为 public, max-age=31536000, immutable，且无 Pragma/Expires；/static/favicon.ico、/static/notes.txt、/static/index.html 为 no-store。真实构建 + 临时 uvicorn（8577）：/ 与 /shooting-plan 同样 no-store；/static/assets/index-cRuuVmxU.js 为 immutable；/static/favicon.ico 为 no-store。

### B2 假构建夹具、空 static_dir 503、小炸篮改对 fields.ts、相关测试改写 — PASS

tests/frontend_build_fixture.py 写入的 index.html 含 <div id="app"> 与 /static/assets/index-test.js；shooting-plan.html 标题含「拍摄计划」并引用 shooting-plan-test.js。空目录 static_dir 时两页 503 且文案含 ./build_frontend.sh。B2 表内改写用例在完整 discover 中均 ok（含 test_frontend_contains_server_path_dialog、clickable_server_directory_browser、empty_static_dir_returns_503_with_build_hint、test_statistics_and_frontend_realtime_contract、test_page_and_assets_are_available_without_annotation_session、test_small_frying_basket_uses_correct_spelling_only）。test_runtime_files_and_dependencies_are_complete 已改为检查 frontend 与构建脚本及 gitignore；该用例在这些断言之后才因既有 requests 断言失败（见 U-REQUESTS）。

### B3 make_sample_data.py 子目录/同名/标注状态/--count/非空退出 2 — PASS

仅写入系统临时目录。showcase+--count 3 退出码 0，生成 kitchen/、pantry/、load-test/；kitchen/shared.jpg 与 pantry/shared.jpg 同名；已标注 soup.json/shared.json、未标注 unlabeled.jpg（无 json）、异常 JSON {invalid、截断图 truncated.jpg（比完整 JPEG 少 8 字节、无 EOI，Pillow load 报 image file is truncated）。AnnotationRepository.list_images() 列出 9 项。对非空目录重跑退出码 2，stderr「目标目录必须不存在或为空」。目标为文件时亦退出 2。仓内 sample-data/ 自始至终不存在。--count 语义为展示集之外额外 N 张（文档「可生成大量小图」的合理解释，脚本 help 写明「额外生成 N 张」）。

### B6 create_app(..., static_dir=)；缺 HTML 时 503 且文案按文档 — PASS

create_app 有可选 static_dir，默认 STATIC_DIR；/、/shooting-plan 与 /static 挂载使用该目录。空目录或缺少 index.html 时 503，正文精确为「前端尚未构建，请在服务器上运行 ./build_frontend.sh 后刷新页面。」；仅缺 index.html 时 /shooting-plan 仍 200。

### B7-SCRIPTS build_frontend.sh 与 check_frontend_build.sh 形式、Node 解析、能完成构建 — PASS

两脚本均为 #!/usr/bin/env bash 且 LF（CR=0）。build_frontend.sh 含 set -euo pipefail、读取并导出 .env、NODE_BIN_DIR/Conda/PATH 顺序、主版本 <22 报错提示 conda-forge/NODE_BIN_DIR，然后在 frontend/ 执行 npm ci 与 npm run build。用 Git Bash D:\99-tools\Git\bin\bash.exe 在仓库根目录运行 ./build_frontend.sh，退出码 0，npm ci + build + postbuild 完成，产物齐全。

### B7-CHECK check_frontend_build.sh 警告文案与退出码 0 — CONDITIONAL

隔离夹具：未构建时打印「前端尚未构建，页面将无法打开。请运行 ./build_frontend.sh」，退出 0；.hash 不一致时打印「前端构建与当前代码不一致，请运行 ./build_frontend.sh 后再重启」，退出 0；匹配时无输出、退出 0；非 git 仓库跳过比较。真实仓库在已构建且 .build-info=unknown 时仍打印「不一致」警告（见缺陷 D1），退出码仍为 0。

### B7-HOOKS 挂到 start.sh/restart.sh；.env.example NODE_BIN_DIR；README 安装部署 — PASS

start.sh 第 49 行在 exec 之前调用 bash scripts/check_frontend_build.sh。restart.sh 第 107 行 export ENV_FILE LABEL_DATA_DIR=… 之后、第 122 行 nohup 之前（第 110 行）调用检查脚本。未执行真实 start.sh/restart.sh。test_package_integrity 的 shebang/LF 用例（含新脚本）通过。`.env.example` 有注释项 # NODE_BIN_DIR=。README 环境要求/安装/推荐部署/启动配置表写明 Node ≥22、./build_frontend.sh、git pull → ./build_frontend.sh → ./restart.sh、Conda/nvm/NODE_BIN_DIR 与镜像源。另有一处过时开发验证命令，见缺陷 D2。

### U-SUITE 本机 unittest discover 全量（对照「全部通过」） — FAIL

D:\99-tools\anaconda\envs\onnxgpu\python.exe -m unittest discover -s tests -v：Ran 95 tests in 56.192s，退出码 1，FAILED (failures=8, skipped=4)，无 ERROR。与专家自称数量一致，但本轮独立复现。83 通过。失败分类见 U-REQUESTS / U-RESTART。因此不能声称本环境已满足「python -m unittest discover -s tests 全部通过」。未做全新裸检出（禁止 checkout）；当前工作树即带 M0 未提交改动且不依赖真实构建产物的状态。

### U-REQUESTS 复核 requirements 含 requests 却断言不含 — PASS_AS_OUTDATED_TEST

失败用例 test_package_integrity.LinuxPackageIntegrityTests.test_runtime_files_and_dependencies_are_complete：AssertionError: 'requests' unexpectedly found in requirements.txt。git show HEAD:requirements.txt 已有 requests；git show HEAD:tests/test_package_integrity.py 已有 assertNotIn("requests", requirements)。本次未改 requirements.txt，仅改写了同用例中的前端路径断言，并保留了该旧断言。判定为过时测试，非本次引入的产品缺陷；也不是 M0 应验钩子被漏掉。

### U-RESTART 复核 test_restart_shutdown 7 失败是否属实、是否漏 M0 钩子 — PASS_AS_ENV_LIMIT

默认 shutil.which('bash')=C:\Users\47202\AppData\Local\Microsoft\WindowsApps\bash.EXE（WSL）。7 个用例均失败，returncode 127，stderr 含 wsl localhost 代理提示、/bin/bash: /99999999/cmdline: No such file or directory、bash: ./restart.sh: No such file or directory。将 D:\99-tools\Git\bin 置于 PATH 最前后再跑 tests.test_restart_shutdown：which=D:\99-tools\Git\bin\bash.EXE，Ran 7 tests in 10.666s，OK。这些测试把 restart.sh 截到 export ENV_FILE LABEL_DATA_DIR= 之前运行，本来就不会执行第 110 行的检查钩子，因此不会把 M0 钩子跑掉，也不表示钩子有产品缺陷。test_shell_config 在本机 skipped「需要 Linux Bash」，start.sh 钩子未在该用例中执行。判定为环境限制，非本次引入的产品缺陷。

### U-SKIP 4 个 skipped — SKIP

符号链接特权不足 2 项、POSIX umask 1 项、需要 Linux Bash（test_shell_config）1 项。属本机 Windows 环境限制。

## 缺陷清单

### D1（medium / product_defect）check_frontend_build.sh 在 frontend 尚未进入 HEAD 时误报「构建与当前代码不一致」

复现：
- 仓库处于当前状态：frontend/ 在工作树但未进入 HEAD 59d94b8，且已成功构建，annotation_app/static/.build-info 为 unknown。
- 在 Git Bash 中于仓库根目录执行：bash scripts/check_frontend_build.sh
- 实际：退出码 0，但 stderr/stdout 打印「前端构建与当前代码不一致，请运行 ./build_frontend.sh 后再重启」。
- 证据：git rev-parse HEAD:frontend 退出 128，stderr 为 fatal: path 'frontend' exists on disk, but not in 'HEAD'，stdout 仍写入字面量 'HEAD:frontend\n'。脚本用 expected="$(git rev-parse HEAD:frontend 2>/dev/null || true)"，因 stdout 非空而进入比较，unknown != HEAD:frontend 后误报。
- git rev-parse --verify HEAD:frontend 则失败且不会把该字面量当成树哈希。隔离 git 仓库中「真正提交了 frontend 且哈希不一致/一致」的文案是正确的。

影响：在 M0 尚未把 frontend/ 提交进 git 的典型状态下，start.sh/restart.sh 每次启动都会打印重建警告，即使刚构建过。退出码仍为 0，不会阻止启动。实施记录声称「拿不到 HEAD:frontend 时跳过比较」，与真实脚本行为不符。

### D2（low / documentation）README 仍指向已搬迁的 node --test 旧路径

复现：
- 打开 README.md 第 335 行：「开发验证：python3 -m unittest discover -s tests -v，以及 node --test tests/test_frontend.cjs tests/test_shooting_plan_frontend.cjs」。
- 这两个 cjs 已 git mv 到 legacy/tests/，且文档规定不再运行。安装与部署章节的 Node/构建步骤本身是完整的。

影响：按 README 该行在仓库根目录运行 node --test 会找不到文件。属文档残留，不影响部署脚本行为。

## 覆盖边界

- B4/B5 与 M1 及以后不在范围。
- 未跑真实 start.sh/restart.sh（会接管/后台启动用户服务）。
- 未在 Linux 服务器上部署验证；build_frontend.sh 在 Windows Git Bash 中验证通过。
- 「提交了 frontend/ 的改动但没有重新构建」的不一致警告，在隔离临时 git 仓库中验证，未在本仓做 commit。
- 本轮构建会覆盖已 gitignore 的 annotation_app/static/（验收开始时已有未知来源的旧产物；无用户服务占用）。
- npm ci 重装了 frontend/node_modules（gitignore）。可能产生或刷新 gitignore 的 __pycache__ / .eslintcache。被保护的 72 个源文件哈希不变。
- 同步本报告到仓内 .qa/m0/ 后，git status 会出现未跟踪的 .qa/（不在原基线中，属本轮证据，未 commit）。
- 未把专家实施报告当作 PASS 依据；该报告仅作对照。

## 清理与保护

- 临时后端 PID 47716、Vite/npm PID 29000 及残留 cmd 45064, node 31860 已停止；5173/8577 无监听。
- 仓内 `sample-data/`、`annotation.pid`、`annotation.log` 不存在（本轮未弄脏）。
- 验收结束时 HEAD 仍为 `59d94b873807a0904a42cc766afdc28ecf31cdf2`，工作树状态与开工基线一致；72 个受保护源文件 SHA256 无变化。

证据目录：`/workspace/deliverables/attr-label-vue-m0-acceptance-report.{md,json}`；可达时同步 `C:\Users\47202\PROJECT\ATTR_LABEL_VUE\.qa\m0\`。
