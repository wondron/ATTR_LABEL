# 04 前端行为规格

参考实现是 `legacy/static/app.js`（下称 legacy）。本文列出必须保持的规则，尤其是容易在重写中丢失的竞态处理和边界条件。**界面文案以 legacy 对应函数中的字符串为准，逐字复制**；每节标题后的括号里写了对应的 legacy 函数。

## 1. 守卫表（`updateControls`、`updateNavigation`）

记号：

- `fieldBusy` = 无当前图像 ∨ loadingAnnotation ∨ deleting ∨ switchingFolder
- `actionBusy` = fieldBusy ∨ saving ∨ stale ∨ imageStateUncertain
- `canSave` = dirty ∨ (有当前图像 ∧ ¬annotationExists)
- `navBusy` = loadingAnnotation ∨ saving ∨ deleting ∨ switchingFolder ∨ stale
- `downloading` = 存在下载任务（M6 前只有导出；M6 起包括 05 文档的两种下载）
- `noGen` = 尚未取得 `directoryGeneration`

| 控件 | 禁用条件 |
| --- | --- |
| 表单 `#annotationFields` | fieldBusy |
| 保存、保存并下一张 | actionBusy ∨ ¬canSave |
| 保存并带入下一张 | actionBusy ∨ ¬(canSave ∨ 筛选结果中有下一张) |
| 删除当前图像 | actionBusy ∨ downloading |
| 上一张 / 下一张 | navBusy ∨ 已到边界（当前项不在筛选结果中时两者都禁用） |
| 列表行 | saving ∨ deleting ∨ switchingFolder ∨ stale |
| 搜索框、状态筛选 | deleting ∨ switchingFolder ∨ stale |
| 数据筛查按钮、应用、清除 | saving ∨ deleting ∨ loadingAnnotation ∨ switchingFolder ∨ stale ∨ imageStateUncertain ∨ noGen |
| 属性统计按钮 | switchingFolder ∨ browsingFolder ∨ stale ∨ noGen（`title` 随状态变化，见 legacy） |
| 统计弹窗“刷新” | statisticsLoading ∨ switchingFolder ∨ stale |
| 下载已标注数据 | downloading ∨ deleting ∨ saving ∨ switchingFolder ∨ stale ∨ noGen |
| 切换文件夹 | switchingFolder ∨ browsingFolder ∨ loadingAnnotation ∨ saving ∨ deleting ∨ downloading |
| 缩小 / 放大 | 缩放倍数 ≤ 0.35 / ≥ 6 |

动作函数开头的守卫（快捷键会绕过按钮，必须在动作里再查一次）：

| 动作 | 直接返回的条件 |
| --- | --- |
| `selectImage` | saving ∨ deleting ∨ switchingFolder ∨ stale；或目标就是当前图像（读取中也允许切到别的图像，由 `loadSequence` 丢弃旧响应） |
| `moveRelative` | navBusy ∨ 无当前图像 ∨ 筛选结果为空 ∨ 当前项不在筛选结果中 |
| `saveAnnotation` | 无当前图像 ∨ saving ∨ deleting ∨ imageStateUncertain ∨ loadingAnnotation ∨ switchingFolder ∨ stale |
| `deleteCurrentImage` | 无当前图像 ∨ deleting ∨ downloading ∨ saving ∨ loadingAnnotation ∨ switchingFolder ∨ stale ∨ imageStateUncertain |
| 导出 | downloading ∨ switchingFolder ∨ deleting ∨ stale ∨ noGen |
| 打开切换文件夹弹窗、确认切换 | switchingFolder ∨ browsingFolder ∨ loadingAnnotation ∨ saving ∨ deleting ∨ downloading |
| 打开或提交数据筛查 | 同“数据筛查按钮”的禁用条件 |
| 打开统计 | switchingFolder ∨ stale ∨ noGen |

## 2. 启动（`initialise`、`loadConfig`、`checkHealth`）

顺序：绑定事件 → 用内置默认渲染表单 → 读取 `/config` → 读取 `/images` → 启动实时同步 → 健康检查。

- **启动后不自动选择任何图像**，等用户点击。之后只有在用户至少选过一次图像（`hasSelectedImage`）的情况下，同步才会自动选择（第 7 节）。
- `/config` 失败：用 `domain/fields.ts` 的兜底选项，弹警告提示（legacy 文案“配置读取失败”），根路径显示 `10-temp_label`。
- 字段配置：`fields[].default` 覆盖内置默认值；`fields[].options` 覆盖选项。多选字段的选项总把“无”放在第一位。字段标签悬停显示 `JSON 字段 …，类型 …，默认 …`；右下角版本徽标显示 `JSON v{annotation_version}`。
- 根路径：取 `image_root`、`root`、`image_dir`、`data_dir` 中第一个有值的。超过三级时显示 `…/末三级`（路径含 `\` 时用 `\` 连接），`title` 为完整路径。
- 健康检查：返回的代际与当前不同 → 进入过期模式；成功 → 服务状态“服务正常”；失败 → “服务异常”。

## 3. 图像列表（`listFilteredImages`、`imageStatus`、`renderImageList`）

- 一次取全部图像，在本地筛选。顶部药丸显示服务端 `summary`；保存或删除后用本地列表重新计算。异常数为 0 时隐藏异常药丸。
- 状态优先级：本页有未保存草稿 → `draft`（待审核草稿）；否则 `annotation_exists ∧ annotation_valid === false` → `invalid`（JSON 异常）；否则 `annotation_exists` → `labeled`（已标注）；否则 `unlabeled`（未标注）。
- 搜索：去掉首尾空白，用 `toLocaleLowerCase("zh-CN")` 后匹配 `name`。
- 状态筛选：`unlabeled` 包含 `draft`；`labeled` 匹配所有 `annotation_exists`（含异常）；`invalid` 只匹配状态为 `invalid` 的（有草稿的异常项不显示）。
- 三类筛选（搜索、状态、属性）同时生效。`#visibleCount` 显示 `{筛选结果数} 张`。
- 空列表：有图像但没匹配、目录本身没有图像，两种文案不同（见 legacy）。
- 重新渲染时保持滚动位置和键盘焦点所在的行。
- 行结构：`<button class="image-item" role="option" aria-selected data-image-id data-status title=文件名>`，内含状态圆点、文件名、状态文字（class 见 legacy）。

## 4. 选择、预览、缩放、翻页（`selectImage`、`loadPreview`、`fitImage`、`applyZoom`、`moveRelative`）

- 有未保存修改且不是程序内部切换（`skipPrompt`）时，先 `window.confirm`（legacy 文案）；取消则不切换；确认则丢弃该草稿标记。
- 切换时 `loadSequence + 1`，同时请求预览和 `/annotation`；响应返回时序号已变就丢弃。
- 标注读取结果三种：存在 → 填入表单，“已标注”；不存在 → 默认值，“未标注”；失败 → 若该项原本已标注或返回 422 则视为 JSON 异常（修订号用 `detail.current_revision`），否则“读取失败”；表单置为默认值且允许修正后保存。各状态的横幅、状态标签、保存状态文案见 legacy。
- 读取结束时若有属性筛选，执行一次 `reconcileFilteredSelection`（当前项已不在筛选结果中则切到结果中的项，结果为空则清空）。
- 预览地址：`/api/v1/image?image_id=…&v={modified_at}:{size}[&retry={n}]&directory_generation=…`。
- 预览失败：未过期且重试少于 3 次时，等待 `300 ms × 第几次重试` 后重试，同时立即安排一次静默同步；3 次后显示错误面板并提示（过期时不提示）。删除过程中忽略预览错误。切换图像时取消待执行的重试。
- 预览加载完成后适应窗口。适应比例 = min((舞台宽 − 48) / 原图宽, (舞台高 − 64) / 原图高, 1)，宽高各至少按 80 计。缩放每次 ×1.2 或 ÷1.2，倍数限制在 [0.35, 6]；文字为倍数 1 时 `适应 {百分比}%`，否则 `{百分比}%`。窗口大小变化时，只有在“适应”状态才重新适应。
- 位置文字：`{序号} / {筛选结果数}`；当前项不在结果中时 `0 / N`；若此时有属性筛选，显示 `筛选外 / N`。

## 5. 表单（`normaliseAnnotations`、`normaliseMulti`、`handleChoiceChange`、`validateDraft`、`serialiseAnnotations`、`updateDirtyPresentation`）

- 草稿中数值字段以字符串保存（空字符串表示 null）。归一化：`food_name`、`recipe_name` 为 null 或空白时为“无”；数值为 null、空字符串或“无”时为空字符串；`device_model` 为 null、空字符串或 `"None"` 时为 null；`food_size` 若为单元素数组则取该元素；`recipe_ingredients` 为 null 时为空字符串，否则空白统一为一个半角空格；`data_type` 为 null 或空白时为“无”（2026-12-09 新增，见 DECISIONS.md）。
- 菜谱食材列表输入时草稿保留原文（不去空格，光标不跳），离开输入框（`change`）时检查，不符合要求时标出错误并用 `window.alert` 弹窗；同一内容 1.5 秒内只弹一次（离开输入框后紧接着点保存时）。数据类型是单选按钮组（`dataTypeChoices`，`role="radiogroup"`），外观与多选相同。
- `normaliseMulti`：字符串按 `、 , ， / |` 拆分；去空白、去重；为空时用默认值；多于一项且含“无”时去掉“无”。
- 多选互斥：容器、附件、层位中只有“无”与其他项互斥。勾选“无”会取消其他项；勾选其他项会取消“无”；全部取消时自动勾回“无”。附件的“遮挡”可以和其他附件同时选（旧版互斥，2026-12-02 放开，见 DECISIONS.md）。
- 不在选项中的已存值：多选显示为带 `choice-chip--invalid` 的 `{值}（无效）`；设备型号显示为 `{值}（不在当前配置中）`；空选项文字为 `未指定（保存为 null）`。设备型号的 `未知`、`无` 两个选项分别显示为 `未知（其他厂商的一体机）`、`无（不是一体机内部）`，保存的值不变（2026-12-01，见 DECISIONS.md）。
- 校验规则与文案（逐字）：

  | 字段 | 规则 | 文案 |
  | --- | --- | --- |
  | 食物名称 | 去空白后非空 | 请填写主要食物名称。 |
  | 食物数量 | 空或整数 ≥ 0 | 个数必须是大于或等于 0 的整数。 |
  | 总重量 | 空或有限数 | 总重量必须是数字。 |
  | 主食材重量 | 同上 | 主食材重量必须是数字。 |
  | 含水质量 | 同上 | 含水质量必须是数字。 |
  | 设备型号 | null 或在选项中 | 请选择有效的设备型号。 |
  | 三个多选 | 至少一项 | 请至少选择一个值；无法判断请选择“无”。 |
  | 三个多选 | “无”不与其他值同选 | “无”不能与其他值同时选择。 |
  | 三个多选 | 都在选项中 | “{值}”不在允许的枚举中。 |
  | 食物尺寸 | 空或整数 > 0 | 尺寸必须是大于 0 的整数。 |
  | 菜谱食材列表 | 空，或只有中文和空格 | 只能有中文和空格，不能有{字符}。（列出前 5 个不允许的字符，如“，”“a”；看不见的写成“不可见字符 U+200B”；更多时加“等”）。保存时另有弹窗。 |
  | 数据类型 | 在选项中 | 请选择有效的数据类型。 |

  出错字段加 `has-error` 和 `aria-invalid="true"`；第一个出错的控件平滑滚动到中间并聚焦；弹警告提示（legacy 文案“标注尚未保存”）。任何编辑都会先清除所有校验错误。
- 序列化：数值空字符串 → null，否则 `Number()`；`recipe_name` 为空时为“无”；`recipe_ingredients` 空白统一为一个半角空格，为空时为 null；多选值转字符串数组。
- 脏标记：任何输入都 `editRevision + 1`、`dirty = true`、把当前 id 加入草稿集合（列表中该行变为“待审核草稿”），并刷新列表筛选。横幅标题按“保存中有新修改 / 修复待保存 / 修改待保存 / 新标注待保存”四种情况区分，文案见 legacy。
- `dirty` 时 `beforeunload` 阻止离开。

## 6. 保存（`saveAnnotation`、`applyCarriedValues`）

- 未修改、已有标注且未异常时：“保存并下一张”只翻到下一张；“保存并带入下一张”翻页后带入本机勾选的属性；“保存”什么都不做。
- 校验失败不发请求。
- 发请求前记下：`editRevision`、筛选结果中的下一张 id（保存后列表可能变化，必须用保存前的）。`PUT` 带读取时的 `revision`。
- 成功：更新修订号和列表项（`annotation_exists = true`、`annotation_valid = true`、`annotations`），重新计算计数并刷新筛选。
  - 保存期间又有编辑（`editRevision` 变了）：保持 `dirty`，警告横幅提示“本次保存成功，仍有新修改”，**不翻页**。
  - 否则：表单替换为服务端返回的值，`dirty = false`。
  - 需要翻页且下一张仍在筛选结果中：切过去（不再确认）；“带入”时把本张中本机勾选的属性带过去（默认 `food_name`、`recipe_name`、`device_model`），其余属性不带。勾选以点击时为准。
  - 有属性筛选：按保存前的位置执行 `reconcileFilteredSelection`（本张不再匹配时切到同位置的项）。
- 失败：409 为“保存冲突”，其余为“保存失败”；草稿保留。文案见 legacy。
- 带入：只在目标就是当前图像、读取已完成且没有失败时生效；上一张的值为空或等于默认值时不带；目标字段是默认值（名称为“无”，设备型号为未指定，数值为空，多选为 `["无"]`，数据类型为“无”）时才填入（多选不计顺序），填入后为未保存草稿；目标已有不同的值时保留原值并提示。横幅标题把食物名称、菜谱名称合称“名称”，其余按属性名，例如“已带入名称”“已带入设备型号”“已带入名称和设备型号”“已带入名称、容器类型和数据类型”，超过三类时写“已带入 N 项属性”；正文“已从上一张带入{属性}，核对其余属性后保存。”，属性按字段顺序列出、重量不带“（g）”。保留提示同理：“保留已有……” /“这张已有{属性}，未用上一张的值覆盖。”。
- 带入设置（2026-12-09 新增，见 DECISIONS.md）：保存按钮下方一行 `carrySummary` 显示“带入：{属性}”（未勾选时“带入：未勾选，只保存并进入下一张”），右侧“带入设置”按钮（`openCarrySettingsButton`）打开 `carrySettingsDialog`，13 个复选框按字段顺序排列，勾选即生效，另有“恢复默认”“完成”。设置存在浏览器 `localStorage` 的 `attr-label.carry-fields`（`{"version":1,"fields":[...]}`），不发给后端；没有记录或内容损坏时用默认；“恢复默认”删除记录。其他标签页修改时通过 `storage` 事件同步。带入按钮的悬停说明随设置变化。

## 7. 实时同步（`syncImagesSilently`、`scheduleSilentImageSync`、`scheduleImageCalibration`、`connectImageEvents`、`handleImageEvent`、`mergeImageItems`）

时序常量：

| 名称 | 值 |
| --- | --- |
| 事件合并等待 | 80 ms |
| SSE 重连退避 | `1200 ms × 2^(失败次数 − 1)`，指数上限 5，最长 15000 ms |
| 校准轮询：SSE 已连接 | 15000 ms |
| 校准轮询：SSE 未连接 / 不可用 | 2000 ms |
| 保存或删除进行中时推迟同步 | 500 ms |

规则：

- 只在页面可见、已有代际、未在切换目录、未过期时运行。页面隐藏或 `pagehide` 时停止所有定时器并关闭 SSE；重新可见时重连并立即同步。
- 合并等待**保留第一个截止时间**：连续不断的事件不能无限推迟同步；`delay: 0` 的请求可以提前。是否“自动选择第一张”在多次调度之间取或。
- SSE `onopen`：标记已连接、失败次数清零、立即同步（补上订阅前的空档）。`onerror`：关闭、失败次数 + 1、按退避重连，同时用 2000 ms 校准兜底。浏览器没有 `EventSource` 时直接走 2000 ms 校准。
- 收到事件：来源或代际已过时则忽略；JSON 解析失败则忽略；事件中的代际与当前不同、或类型为 `directory-changed` → 进入过期模式；`ready`、`heartbeat`、`keepalive`、`ping` 忽略；其余安排一次同步（自动选择 = 是）。
- 一次同步：已有同步在进行时只记“待同步”；响应返回后，如果页面隐藏、代际变了、正在切换目录、已过期、正在保存或删除、或 `listRevision` 变了，丢弃结果。结束后若有“待同步”则再安排一次，否则安排下一次校准。
- 合并：当前图像不在新列表中时——有属性筛选且没有未保存修改则清空当前图像；否则把当前项插回它原来的位置（容忍相机端替换文件）。草稿集合中已不存在的 id 清除（当前项除外）。当前项的 `modified_at` 或 `size` 变了则重新加载预览。
- `imageStateUncertain` 为真时，同步结果决定当前项：已不存在则清空；仍存在则按其 `annotation_exists` 更新，并解除不确定状态。
- 自动选择：仅当本次允许自动选择、用户曾选择过图像、当前没有图像、不在读取或保存中、筛选结果非空时，选择第一张。
- 有属性筛选时，同步后执行 `reconcileFilteredSelection`。

## 8. 目录过期（`markDirectoryStale`）

触发：任何接口按 01 文档第 4 节的条件返回 409 `data_directory_changed`、SSE 代际不符或 `directory-changed`、健康检查代际不符、列表响应代际不符。

效果：停止实时同步；若切换文件夹弹窗开着则关闭并重置；状态标签、保存状态、警告横幅改为过期文案；**仅第一次**弹出提示（含服务当前使用的目录）。表单内容保留但不能保存（守卫表）。“切换文件夹”按钮保持可用：打开弹窗时重新读取 `/config` 获得当前代际，用户可以重新选择目录。

## 9. 快捷键（legacy 的 `keydown` 处理、`isTextEntryControl`、`isFormControl`）

| 按键 | 动作 | 条件 |
| --- | --- | --- |
| Ctrl/⌘ + S | 保存 | 在输入框中也生效 |
| Ctrl/⌘ + Enter | 保存并下一张 | 在输入框中也生效 |
| Alt + ← / → | 上一张 / 下一张 | 在输入框中也生效 |
| Q / W | 上一张 / 下一张 | 下面的“单键条件” |
| E | 保存并下一张 | 单键条件 |
| R | 保存并带入下一张 | 单键条件 |
| D | 删除当前图像（先确认） | 单键条件 |
| Esc | 恢复适应窗口 | 焦点不在 input、select、textarea、button、`contenteditable="true"` 内 |

- 单键条件：无 Ctrl / ⌘ / Alt（不检查 Shift，大小写都算），非按住重复（`repeat`），焦点不在“文本输入类控件”中。文本输入类控件 = input（包括复选框）、select、textarea、`contenteditable` 不为 `false` 的元素及其后代、`role="textbox"`。
- 输入法组字中（`isComposing`）忽略所有快捷键。
- 切换文件夹弹窗打开时忽略所有快捷键。
- 统计、数据筛查或带入设置弹窗打开时：对 Ctrl/⌘+S、Ctrl/⌘+Enter、Alt+←/→ 调用 `preventDefault` 但不执行；其余按键都不处理。
- 所有被处理的快捷键都 `preventDefault`。

## 10. 删除（`deleteCurrentImage`、`applyDeletedImageState`）

- 确认框文案逐字照搬：包含文件名、“将从磁盘永久删除原图及对应标注文件，无法恢复”，有未保存修改时追加一行提示。
- 发请求前记下筛选结果中当前项之后的 id 列表和当前位置；`listRevision + 1`。
- 结果处理：成功响应或错误体 `detail` 中带布尔值 `image_exists` 时，按它更新——原图已不存在：移除该项（若为当前项则清空）；原图仍在：按 `annotation_exists` 更新该项，若是当前项且 JSON 已不存在，则修订号改为 `__missing__`，原来有标注或有修改时把表单标为未保存草稿（这是唯一副本）。
- 然后重新读取 `/images` 核对：成功则合并（新列表里已没有该图像时，即使删除响应丢失，也按已删除处理）；失败且删除结果未知（`image_exists` 不是布尔值）时设 `imageStateUncertain = true`（保存、删除被禁用，直到同步确认），并提示“列表同步失败”。
- 提示：删除失败时错误提示 + 错误横幅；成功时“已永久删除”。
- 结束后：若当前没有图像且列表非空，选择之前记下的后续 id 中第一个仍存在的，否则选同位置附近的项；然后立即安排一次同步。
- 删除中按钮文字“正在删除…”，`aria-busy="true"`。

## 11. 数据筛查（`renderAnnotationFilterFields`、`readAnnotationFilters`、`matchesAnnotationFilters`、`commitAnnotationFilters`、`reconcileFilteredSelection`）

- 每个字段一个模式下拉框：不限 / 默认值（括号内显示默认值：null 或空为“未指定”，数组用“、”连接）/ 指定值（多选字段为“包含任一所选值”，其余为“等于指定值”）；食物名称、菜谱名称、菜谱食材列表、设备型号、数据类型另有“已填写（非空且非“无”）”；食物名称、菜谱名称、菜谱食材列表另有“包含关键词”（值为 null 时按空字符串）；层位另有“多层（勾选两层及以上）”“单层（只勾一层）”（重写后新增，见 DECISIONS）。值输入区仅在“指定值”“包含关键词”时显示。元素 id：`annotationFilterMode_{字段}`、`annotationFilterChoices_{字段}`、`annotationFilterValue_{字段}`。
- 读取条件时的校验文案见 legacy（多选未选值、单值为空、数值无效三种）。
- 匹配：
  - 没有条件时全部匹配；有条件时 JSON 异常的图像一律不匹配。
  - 取值 = `{...默认值, ...item.annotations}`（使用已保存的值，表单草稿不参与）。
  - 已填写：值转字符串去空白后非空且不等于“无”（null 不匹配）。
  - 默认值：默认值是数组时要求长度相同且包含全部默认项；默认值为 null 或空字符串时要求值为 null 或空字符串；否则字符串相等。
  - 多选指定值：值数组与所选值有交集。
  - 多层 / 单层：值数组中去掉“无”后，不同层号的个数 ≥ 2 / 恰好为 1。
  - 包含关键词：`toLocaleLowerCase("zh-CN")` 后包含。
  - 数值：值非 null、非空字符串且 `Number(值) === 条件值`。
  - 其他：严格相等。
  - 不同字段之间为 AND。
- 应用：若当前图像会被筛掉且有未保存修改，先确认；取消则保持弹窗打开、条件不变。应用后关闭弹窗，执行 `reconcileFilteredSelection`。
- “重置条件”只重画弹窗，不生效；“取消”、关闭按钮、Esc、点击遮罩都不改变已生效的条件；左侧“清除”立即清空条件。关闭弹窗后焦点回到“数据筛查”按钮（若可用）。
- 按钮文字有条件时为 `数据筛查（N）`；摘要行 `N 项条件 · 匹配 M 张`，悬停显示每个条件。
- 切换文件夹时清空条件。

## 12. 属性统计（`loadStatistics`、`renderStatistics`、`createStatisticsFieldCard`）

- 范围 = 当前筛选结果的全部 `image_id`，用 `POST /statistics`。
- 统计请求进行中又需要刷新（统计范围变化、手动刷新）时只记“待刷新”，当前响应返回后直接丢弃并重新请求最新范围；列表同步没有改变统计范围时，在途的响应仍然有效，不记“待刷新”。序号或代际已变的响应丢弃。不得并发发出多个统计请求。
- 弹窗打开期间，每次列表同步都会在后台重新汇总：内容、滚动位置和“刷新”按钮都不变，算好后原地替换数字。手动刷新时按钮显示“汇总中…”，已有数字同样保留。只有打开弹窗，或者当前没有数字（空结果、失败）时手动刷新，才显示加载提示。
- 概览：有效标注、有效覆盖率（有效 / 总数，`zh-CN` 格式最多 1 位小数）、未标注、异常 JSON。
- 字段卡片：值按数量降序、再按标签（`zh-CN`、数字感知）排序；先显示 12 个，超出时提供“展开全部 N 个值 / 收起”；可空字段显示非空数和未填写数。
- 空结果、无属性、失败（带“重新加载”按钮，过期时不带）三种消息，文案见 legacy。关闭弹窗时清除“待刷新”。

## 13. 切换文件夹（`openDataDirectoryDialog`、`browseDataDirectories`、`chooseDataDirectory`、`resetWorkspaceForDirectorySwitch`）

- 打开：过期、尚无代际或尚无配置时重新读取 `/config`；拿不到代际则提示并不打开。弹窗记录自己的代际（`directorySwitchGeneration`），用于浏览和确认请求。打开后浏览当前目录。
- 浏览：路径必须以 `/` 开头；每次浏览序号 + 1，过时响应丢弃；面包屑首项“可用位置”（roots 模式下禁用），最后一项 `aria-current="location"`；列表项单击选中，双击或 Enter 进入；没有子目录时显示空状态，但仍可选择当前目录。地址栏输入与已选路径不同的值时清除选中；Enter 等同“转到”。
- 确认：未选择、非绝对路径分别报错（legacy 文案）；有未保存修改时先确认。服务端返回未变化（且代际未变、页面未过期）→ 关闭并提示“文件夹未变化”。否则关闭弹窗、重置工作区（清空列表、计数、当前图像、草稿、搜索、状态筛选、属性筛选、统计状态、缩放，`hasSelectedImage = false`；M6 起同时退出多选），重新读取配置和列表，提示“文件夹已切换”，重启实时同步。
- 进行中：按钮文字“切换中…”/“正在切换…”，弹窗内控件禁用，取消和 Esc 无效。
- 浏览或确认返回 `data_directory_changed`：关闭弹窗并进入过期模式；其他错误显示在弹窗错误区。

## 14. 导出（`downloadAnnotatedData`）

- `GET /export`，响应读成 Blob；完成时代际已变或已过期则丢弃。
- 文件名取 `Content-Disposition` 中的 `filename*=UTF-8''…`（M1 的解析函数同时支持 `filename="…"`），取不到时用 `{文件夹名}.zip`，文件夹名取自 `data_dir` 的最后一段，兜底“已标注数据”。
- 进行中按钮文字“正在打包…”。成功提示“下载已准备好”；失败提示“下载未完成”，其中 `no_annotated_data` 为信息级，其余为错误级。
- M6 起改为通过 `saveBlob` 保存，并占用 `downloads` 的任务槽。

## 15. 提示（`showToast`）

结构 `div.toast.toast--{info|success|warning|error}`，错误为 `role="alert"`，其他为 `role="status"`；标题 + 正文 + 关闭按钮（`×`，`aria-label="关闭提示"`）；默认 4200 ms 后自动移除，调用方可指定时长（legacy 中常见 5000、6500、7500、8000、8500、9000、10000）。
