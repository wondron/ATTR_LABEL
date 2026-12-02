# 决策记录

## 2026-11-30 / M1 / formatBytes 的单位与精度

- 决定：`domain/format.ts` 的 `formatBytes` 使用 1024 进制，单位为 `B` / `KB` / `MB` / `GB` / `TB`；整数字节不加小数，更大的值用 `zh-CN` 最多 1 位小数；非法或负数视为 `0 B`。
- 理由：01 文档把「字节数格式化」列入 `format.ts`，但旧版 `legacy/static/app.js` 与 04 文档都没有对应函数或文案。下载界面要到 M6 才用到。按「文档未覆盖时选最保守做法」，先提供纯函数、不引入新依赖，也不提前做下载业务。

## 2026-12-01 / M2 / 预览失败不触发静默同步，健康检查代际不符不进入过期模式

- 决定：M2 的启动流程不调用 `startImageRealtimeSync`；预览加载失败安排重试时不调用 `scheduleSilentImageSync`；`checkHealth` 发现返回代际与当前代际不同时，不调用 `markStale`，也不把服务状态改成“服务正常”。`session.markStale` 本阶段只设置 `stale` 标志，不做完整过期界面与文案。
- 理由：04 文档与旧版 `app.js` 在这些路径上会刷新列表或进入目录过期模式，但本里程碑要求把 SSE、实时同步和目录代际过期处理留到 M4。按任务范围先保持浏览与预览可用，把会改变列表或锁死工作区的副作用延后。

## 2026-12-01 / M4 / 补上 M2 推迟的实时同步与目录过期行为

- 决定：M4 启动流程在 `loadImages` 之后调用 `startImageRealtimeSync`；预览加载失败并安排重试时调用 `scheduleSilentImageSync({ delay: 0 })`；`checkHealth`、列表或事件流发现代际不符时进入完整过期模式。`markDirectoryStale` 会停止实时同步、关闭已打开的目录对话框、写入“目录已切换 / 当前页面已过期，不会读取或保存到其他目录 / 数据目录已在其他页面切换”的界面文案，并仅在首次过期时弹出“当前页面已停止读写”提示（9000ms）。不改写本文件中的 M2 推迟记录。
- 理由：任务要求按旧版 `legacy/static/app.js` 与 04 第 7、8 节补齐 M2 有意延后的行为；用户可见文案、时序和快捷键须与旧版一致。删除、筛查、统计、切文件夹和导出仍留到 M5。

## 2026-12-01 / M7 / 拍摄计划入口同时引入 styles.css 与 shooting-plan.css

- 决定：`frontend/src/shooting-plan/main.ts` 在 `shooting-plan.css` 之前引入 `styles.css`，并为 `document.body` 加上 `shooting-page`。
- 理由：旧版 `legacy/static/shooting-plan.html` 同时加载 `styles.css` 和 `shooting-plan.css`。按钮、品牌、跳转链接、`.sr-only` 和 `:root` 设计变量都定义在 `styles.css`；只引入拍摄计划样式会丢失旧版外观。本里程碑要求可见文案、交互和外观与旧版一致，因此按旧页的加载方式补回共享样式，不新增运行时依赖。

## 2026-12-01 / M8 / ImageList 使用固定行高虚拟滚动

- 决定：在 `ImageList` 中引入运行时依赖 `@tanstack/vue-virtual`，对筛选结果超过 80 条的列表使用固定尺寸虚拟滚动（宽屏行高 36px，与 `.image-item` 的 `min-height: 34px` 加上下 `1px` margin 一致；宽度 ≤680px 时列表改为横向滚动，项宽 190px）。列表变化后仍恢复滚动位置（纵向与横向）和键盘焦点；若焦点行不在当前窗口内，则按原偏移额外挂载该行，避免焦点丢失。多选和 Shift 连选仍以筛选结果数组为准，不要求全部行同时在 DOM 中。不超过 80 条时保持原来的完整渲染，以免影响现有测试与小目录。
- 理由：M8 要求样例 5,000 张时首次渲染列表 < 300 ms，一次实时同步后的重新渲染 < 50 ms，20,000 张时仍能正常操作。在 happy-dom 中挂载 `ImageList`（先将 `listLoading` 设为 false）实测：5,000 张全部渲染的首次时间为 537.04 ms 和 471.15 ms，达不到 300 ms；同步后仅修改一项再 `setItems` 的重新渲染为 9.13 ms 和 7.44 ms，已低于 50 ms。20,000 张全部挂载时，在默认约 4GB 堆限制下出现 JavaScript heap out of memory。因此按里程碑要求引入该依赖和固定尺寸虚拟滚动。

## 2026-12-01 / 收尾 / 移除 requirements.txt 中未使用的依赖

- 决定：删除 2026-10-30 随“增加主食材质量”加入的 `numpy`、`onnx`、`opencv-python-headless`、`treelib`、`scikit-learn`、`pyyaml`、`requests`，`requirements.txt` 只保留后端实际导入的六项。
- 理由：`backend/`、`scripts/`（含新增的 `export_dinov3_dataset.py`）与 `tests/` 均未导入这些包；配置文件由 `runtime_config.py` 自行解析，不需要 `pyyaml`。`tests/test_package_integrity.py` 自初始版本起要求不依赖 `requests`，M0 验收报告也把这条失败判为依赖文件过时。如需在同一环境中运行其他项目，请另按该项目的依赖文件安装。

## 2026-12-01 / 收尾 / 设备型号增加“未知”“无”

- 决定：`device_model` 在四个具体型号之外增加 `"未知"`（其他厂商的一体机）与 `"无"`（不是一体机内部），默认值仍为 `null`（“未指定”，待核实）。历史值 `"未知型号"` 读取为 `"未知"`；`"无"` 不再规范化为 `null`。
- 理由：此前 `null` 同时表示“非一体机”和“型号未指定”，外部厂商设备也无法标注，导出 dinov3_machine 训练数据时无法区分，漏填型号的一体机图片会变成错误的非一体机样本。保留 `null` 为默认值，漏填仍可在导出报告中发现；三种取值与 dinov3_machine 的训练语义一一对应。

## 2026-12-01 / 收尾 / 型号、容器、附件和默认值移到 config/labels.json

- 决定：具体型号（含 `rack_count`、`floor_usable`）、容器类别、附件类别和各字段的表单默认值从 `backend/core/constants.py` 移到纳入版本管理的 `config/labels.json`，由 `backend/core/label_config.py` 在启动时读取并校验；`constants.py` 中的常量名和取值形状不变。容器、附件、层位的“无”，附件的“遮挡”，以及型号的“未知”“无”仍由代码追加；层位选项按最大 `rack_count` 生成。导出脚本的层位校验改用同一份配置。
- 理由：型号会陆续增加，改配置即可，不必改代码。用 JSON 而不是 YAML：`config/config.yaml` 是 `dev.mjs` 与后端共用的扁平 `KEY: value` 格式，不支持列表；标准库即可读取 JSON，不需要重新引入 `pyyaml`。内置取值带有互斥规则和训练语义，放在代码中可避免误删。默认值只作用于新建标注的表单预填，读取已有 JSON 时缺失字段的处理规则保持不变。

## 2026-12-01 / 收尾 / 界面视觉不再沿用旧版外观

- 决定：只改样式，不改元素 id、类名、文案和交互。界面整体改为中性浅灰底加白色面板。看图区改为圆角的中性深灰取景窗，去掉棋盘格，看图区的标题栏和翻页栏改为浅色。钴蓝只用于选中项和主操作：顶栏按钮、`保存` 和 `数据筛查` 改为中性按钮；主按钮禁用时显示灰底，不再是半透明蓝。默认的“未修改”提示条改为中性灰。正文最小 12px，表单控件高 36px，保存按钮高 40px。下拉框统一使用自绘箭头。多选模式下，复选框可点区域扩大到整列，已选工具条改为浅蓝底，`下载所选` 用实心主按钮。列表行高仍为 36px，与 `ImageList.vue` 的 `ROW_HEIGHT` 一致。拍摄计划页只跟随共享的颜色变量和按钮样式。
- 理由：用户反馈旧版外观难看。旧版有几处问题：按钮大多是 11px 蓝字描边，主次不分；深蓝看图区从顶栏一直铺到底，偏蓝的衬底还会影响对食物颜色的判断；浅灰小字对比度不到 4.5:1。现有测试只依赖 id、类名和文案，不依赖样式。

## 2026-12-01 / 收尾 / 数据筛查的层位增加“多层”“单层”

- 决定：层位的筛选方式在“不限 / 默认值 / 包含任一所选值”之外，增加“多层（勾选两层及以上）”“单层（只勾一层）”，不需要勾选具体层号。按已保存值中去掉“无”后不同层号的个数判断；未标注图像按默认值 `["无"]` 处理，两种都不匹配；异常 JSON 仍不参与属性匹配。条件只在前端匹配，后端不变：属性统计接收的是筛选后的图片 id。
- 理由：多层摆放时标注勾选实际各层，训练只使用最上层，需要集中复核这批图片。“包含任一所选值”只能按层号查找，找不出“勾了两层及以上”的图片。


## 2026-12-02 / 收尾 / 前后端分开启动：后端用 nohup，前端用 PM2

- 决定：删除同时启动前后端的 `frontend/scripts/dev.mjs`。后端由 `scripts/backend.sh start|stop|restart|status` 用 nohup 在后台运行 `python -m backend`，日志和 PID 写入 `logs/`（不进 git）；前端由 PM2 按 `frontend/ecosystem.config.cjs` 直接运行 Vite，`npm run dev` 改为纯 Vite。`/api` 代理目标改由 `frontend/scripts/api-target.ts` 从同一份 YAML 推导，新增可选项 `LABEL_API_TARGET`；Vite 端口由新增的 `LABEL_WEB_PORT` 设置，默认 5173，被占用时报错退出，不自动换端口。Windows 上后端脚本改用 `pythonw.exe`，并记录系统进程号。PM2 全局安装，不加入 `package.json`。后端代码、接口和可选的静态构建不变；依赖 `dev.mjs` 的 Python 测试改为测试 `backend.sh`，代理目标的用例移到 Vitest。
- 理由：用户要求前后端分开启动和管理。原来一条命令同时管理两个进程，任何一个退出都会带走另一个，关闭终端后两个都停。PM2 的守护进程由所有项目共用，装进 `node_modules` 会在 `npm ci` 时被替换，Windows 上还会占用文件。不自动换端口是因为后台运行时看不到 Vite 换了端口；5173 是 Vite 的默认端口，容易与其他服务冲突，所以可配置。Windows 上实测：用 nohup 运行 `python.exe` 时，关闭 VS Code 终端后后端会退出；Git Bash 的 PID 在终端关闭后也会失效，因此需要 `pythonw.exe` 和系统进程号。
