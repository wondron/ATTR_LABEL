# ATTR_LABEL_VUE M0 D1/D2 修复复验报告

- 时间：2026-11-30 22:35 MST (America/Denver)
- 机器：wondron（`fada9197-1d47-44f2-8e45-fdb157d8e181`）
- 仓库：`C:\Users\47202\PROJECT\ATTR_LABEL_VUE`
- 上次验收 HEAD：`59d94b873807a0904a42cc766afdc28ecf31cdf2`
- 本轮实际 HEAD：`f40ce978679e03bba277958959280267fbf11be5`（main，超前 origin/main 2 个提交）
- 远程仍是旁路仓：`C:/Users/47202/PROJECT/ATTR_LABEL`
- 工作树未提交：`M README.md`、`M scripts/check_frontend_build.sh`
- 未 commit/push，未改 HEAD/远程/旁路仓，未改业务代码，未重建前端，未启停用户服务。

## 总评：仍维持有条件通过

- D1：**PASS**（已关闭）
- D2：**PASS**（已关闭）
- 新增缺陷：无
- D1、D2 复验通过，上次这两项缺陷关闭。本轮不重跑整个 M0；上次总评中尚未关闭的条件仍然存在：本机默认 PATH 下 unittest 未全部通过（过时 requests 断言 + 默认 bash 落入 WSL；改用 Git Bash 后 restart 用例可通过，且那些用例不覆盖检查钩子）。因此总评仍维持「有条件通过」，不能改为无条件通过。

## Git 状态核对（不采信自述，实测与声称一致）

实际 HEAD=f40ce978679e03bba277958959280267fbf11be5（main，说明「新架构1」），跟踪 origin/main=59d94b873807a0904a42cc766afdc28ecf31cdf2，ahead 2、behind 0。origin 仍为旁路仓 C:/Users/47202/PROJECT/ATTR_LABEL。提交关系：f40ce97 父提交 b102c21783d03a03f367b3b621e22a87d2548509（「开始新架构」），b102c21 父提交 59d94b8。两次提交均存在。git diff --stat 59d94b8..HEAD 显示 74 files changed，含 frontend/、docs/rewrite/、AGENTS.md、CLAUDE.md、.qa/m0/ 及此前 M0 前后端改动；git cat-file / rev-parse --verify HEAD:frontend 成功，树哈希 5ec61011eb72a23837073226bba4fb386f176d9b。工作树仅：M README.md、M scripts/check_frontend_build.sh。与对方自述一致，无不符项。未回滚、未移动 HEAD。

## 复验项

| ID | 项 | 结论 |
| --- | --- | --- |
| GIT-STATE | 独立核对 HEAD / 远程 / 工作树，对照对方自述 | **PASS** |
| D1-CURRENT | 当前仓：frontend 已入库且 .build-info=unknown 时，真正不一致仍警告、退出 0 | **PASS** |
| D1-FIXTURE-OLD-CONDITION | 隔离夹具：frontend 未入库、已构建、.build-info=unknown 时不再误报；旧写法仍误报 | **PASS** |
| D1-OTHER-PATHS | 未构建 / 已一致 / 非 git 仓库 / 隔离仓真正不一致：文案与退出码 0 | **PASS** |
| D2-README | README 开发验证行改为 frontend/ 下 npm run test，不再出现旧 cjs 与 node --test | **PASS** |

### GIT-STATE 独立核对 HEAD / 远程 / 工作树，对照对方自述 — PASS

实际 HEAD=f40ce978679e03bba277958959280267fbf11be5（main，说明「新架构1」），跟踪 origin/main=59d94b873807a0904a42cc766afdc28ecf31cdf2，ahead 2、behind 0。origin 仍为旁路仓 C:/Users/47202/PROJECT/ATTR_LABEL。提交关系：f40ce97 父提交 b102c21783d03a03f367b3b621e22a87d2548509（「开始新架构」），b102c21 父提交 59d94b8。两次提交均存在。git diff --stat 59d94b8..HEAD 显示 74 files changed，含 frontend/、docs/rewrite/、AGENTS.md、CLAUDE.md、.qa/m0/ 及此前 M0 前后端改动；git cat-file / rev-parse --verify HEAD:frontend 成功，树哈希 5ec61011eb72a23837073226bba4fb386f176d9b。工作树仅：M README.md、M scripts/check_frontend_build.sh。与对方自述一致，无不符项。未回滚、未移动 HEAD。

### D1-CURRENT 当前仓：frontend 已入库且 .build-info=unknown 时，真正不一致仍警告、退出 0 — PASS

未重建前端、未改本仓构建产物或 HEAD。annotation_app/static/index.html 仍在（606 字节），.build-info 为 unknown。git rev-parse HEAD:frontend 与 git rev-parse --verify HEAD:frontend 均退出 0，stdout=5ec61011eb72a23837073226bba4fb386f176d9b。Git Bash D:\\99-tools\\Git\\bin\\bash.exe 运行 bash scripts/check_frontend_build.sh：退出码 0，stdout 空，stderr 为「前端构建与当前代码不一致，请运行 ./build_frontend.sh 后再重启」。unknown != 5ec61011…，属于真正不一致，不是原 D1 误报。

### D1-FIXTURE-OLD-CONDITION 隔离夹具：frontend 未入库、已构建、.build-info=unknown 时不再误报；旧写法仍误报 — PASS

夹具路径 /tmp/m0-d1-retest-w5q2II/not-in-head（Git Bash mktemp）。frontend 仅在磁盘、未提交；index.html 存在；.build-info=unknown。git rev-parse HEAD:frontend（无 --verify）：退出 128，stdout 字面量 HEAD:frontend（hex 48 45 41 44 3a 66 72 6f 6e 74 65 6e 64 0a），stderr=fatal: path 'frontend' exists on disk, but not in 'HEAD'。git rev-parse --verify HEAD:frontend：退出 128，stdout 空，stderr=fatal: Needed a single revision。旧脚本（git show HEAD:scripts/check_frontend_build.sh，无 --verify）：退出 0，stderr 误报「前端构建与当前代码不一致…」。修复后脚本：退出 0，stdout/stderr 皆空，无不一致警告，也无尚未构建警告。夹具目录已删除，ls /tmp/m0-d1-retest-* 无残留。

### D1-OTHER-PATHS 未构建 / 已一致 / 非 git 仓库 / 隔离仓真正不一致：文案与退出码 0 — PASS

均在同一批隔离夹具中用修复后脚本验证，未改本仓产物或 HEAD。未构建（git 仓，frontend 在 HEAD，无 index.html、无 .build-info）：退出 0，stderr 含「前端尚未构建，页面将无法打开。请运行 ./build_frontend.sh」；因 actual 为空且 HEAD:frontend 可取到，同时打印不一致警告。这是脚本既有比较逻辑（文档并未规定缺 HTML 时跳过哈希比较），不是 D1 回归。已一致（.build-info 等于 git rev-parse --verify HEAD:frontend）：退出 0，无输出。非 git 仓库且已构建（junk-hash）：退出 0，无输出（跳过比较）。非 git 仓库且未构建：退出 0，仅「尚未构建」警告。隔离仓真正不一致（frontend 在 HEAD，.build-info=unknown）：退出 0，仅不一致警告。

### D2-README README 开发验证行改为 frontend/ 下 npm run test，不再出现旧 cjs 与 node --test — PASS

git diff README.md 仅改第 335 行：原「开发验证：`python3 -m unittest discover -s tests -v`，以及 `node --test tests/test_frontend.cjs tests/test_shooting_plan_frontend.cjs`。」现「开发验证：`python3 -m unittest discover -s tests -v`，以及在 `frontend/` 目录下执行 `npm run test`。」对 README.md 全文搜索 tests/test_frontend.cjs、tests/test_shooting_plan_frontend.cjs、node --test：无匹配。python3 -m unittest discover -s tests -v 仍保留。frontend/package.json 的 "test" 仍为 "vitest run"，与 README 一致。

## 缺陷清单

本轮无新缺陷。上次 D1、D2 均已在工作树未提交改动中修复并通过复验。

## 清理

- 隔离夹具根目录 `/tmp/m0-d1-retest-w5q2II` 已删除，确认不存在。
- 未改本仓 `annotation_app/static/` 或 HEAD；未启动临时服务。
- 复验结束时 HEAD 仍为 `f40ce978679e03bba277958959280267fbf11be5`，工作树仍仅上述两处未提交改动。

报告路径：`/workspace/deliverables/attr-label-vue-m0-d1-d2-retest-report.{md,json}`；同步至仓内 `.qa/m0/`（新增本轮文件，不覆盖上次验收报告）。
