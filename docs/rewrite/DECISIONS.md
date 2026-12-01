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

