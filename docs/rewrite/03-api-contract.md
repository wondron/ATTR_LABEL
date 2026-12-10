# 03 接口契约

依据 `annotation_app/main.py`（提交 `59d94b8`）整理。前端类型放在 `frontend/src/api/types.ts`，与本文一致。M6 新增的接口见第 6 节。现行实现位于 `backend/app.py`（应用工厂）以及 `backend/api/` 下的路由模块，HTTP 路径与错误码仍以本文为准。

## 1. 通用规则

- 所有接口路径以 `/api/v1` 开头，同源请求。`fetch` 使用 `cache: "no-store"`，带 `Accept: application/json`；有请求体时带 `Content-Type: application/json`。
- **会话**：服务端用 HttpOnly cookie `annotation_session_id`（SameSite=Lax）区分浏览器，首次访问 `/` 或任一数据接口时创建。同一浏览器的多个标签页共享会话，也就共享所选目录。前端不读写这个 cookie。
- **目录代际 `directory_generation`**：由 `GET /config` 返回。除 `/config`、`/health` 和拍摄计划接口外，**每个数据接口都必须带这个查询参数**，缺失或与服务端不一致都返回 409 `data_directory_changed`。本页切换目录成功后改用新值；同浏览器其他标签页切换目录后，本页的请求会收到这个 409，页面进入过期模式（04 文档第 8 节）。
- **`X-Requested-With: annotation-ui`**：`GET /data-directories`、`POST /data-directory/select` 必须带，否则 403；旧版删除请求也带（服务端不检查，保留）；M6 新增的 `POST /images/download` 必须带。
- **错误体**（FastAPI）有三种形态：
  - 业务错误：`{"detail": {"code": string, "message": string, ...附加字段}}`
  - 请求校验失败（422）：`{"detail": [{"loc": [...], "msg": string, "type": string}, ...]}`
  - 其他：`{"detail": string}`
- **错误文案提取顺序**（照搬旧版 `extractErrorMessage`）：响应体本身是字符串 → `message` → `error` → `detail` 为字符串 → `detail` 为数组时取各项 `msg` 用“；”连接 → `detail.message` → 兜底 `请求失败（HTTP {status}）`。错误码取 `detail.code`，没有则取顶层 `code`。

## 2. 类型

```ts
export type FieldName =
  | "food_name" | "recipe_name" | "recipe_ingredients" | "food_count" | "quality" | "main_food_quality"
  | "water_quality" | "device_model" | "container_type" | "accessory_type"
  | "rack_level" | "food_size" | "data_type";

export interface AnnotationValues {
  food_name: string;               // 默认 "无"
  recipe_name: string;             // 默认 "无"
  recipe_ingredients: string | null; // 只能有中文和空格，食材之间一个半角空格，如 "苹果 香蕉 葡萄"；默认 null
  food_count: number | null;       // 整数 ≥ 0
  quality: number | null;          // 浮点数
  main_food_quality: number | null;
  water_quality: number | null;
  device_model: string | null;     // 取值见 fields 中 device_model 的 options
  container_type: string[];        // 默认 ["无"]
  accessory_type: string[];        // 默认 ["无"]
  rack_level: string[];            // 默认 ["无"]
  food_size: number | null;        // 整数 > 0
  data_type: string;               // 单选，默认 "无"；取值见 fields 中 data_type 的 options
}

export interface AnnotationDocument {
  image: string;
  image_name: string;
  image_root: string;
  annotation_version: string;      // "1.7"
  updated_at: string;              // ISO 8601
  annotations: AnnotationValues;
}

export interface FieldDefinition {
  name: FieldName;
  label: string;
  type: "text" | "integer" | "number" | "select";
  json_type: string;
  multiple: boolean;
  nullable?: boolean;
  default: unknown;                // 覆盖内置默认值（见 04 文档第 5 节）
  options?: string[];
}

export interface DownloadLimits { max_images: number; max_bytes: number }

export interface ConfigResponse {
  annotation_version: string;
  data_dir: string;                // 服务器绝对路径（POSIX 写法）
  allowed_data_roots: string[];
  directory_generation: number;
  fields: FieldDefinition[];
  download_limits: DownloadLimits; // M6 新增；M6 之前的后端没有此字段，前端需容忍缺失
}

export interface HealthResponse {  // 正常 200；目录不可用时 503，结构相同
  status: "ok" | "degraded";
  data_dir: string;
  directory_generation: number;
  initial_scan_complete: boolean;
  data_dir_exists: boolean;
  data_dir_readable: boolean;
  data_dir_writable: boolean;
  data_dir_searchable: boolean;
}

export interface ImageListItem {
  image_id: string;                // 相对数据目录的 POSIX 路径，如 "子目录/a.jpg"；前端唯一键
  name: string;                    // 文件名，如 "a.jpg"
  relative_dir: string;            // "子目录"，根目录下为 ""
  annotation_exists: boolean;      // 同名 JSON 是否存在
  annotation_valid: boolean | null;// 存在且可解析为 true，异常为 false，不存在为 null
  annotation_error: string | null;
  annotations: AnnotationValues | null; // 未标注时为默认值；JSON 异常时为 null
  revision: string | null;
  size: number;                    // 字节
  modified_at: string;             // ISO 8601 UTC，毫秒，以 "Z" 结尾
  image_url: string;               // 服务端拼好的预览地址，旧版未使用
}

export interface ImageSummary { total: number; labeled: number; unlabeled: number; invalid: number }

export interface ImageListResponse {
  items: ImageListItem[];          // 按 image_id 忽略大小写排序
  offset: number;
  limit: number;
  filtered_total: number;
  summary: ImageSummary;           // 整个目录的计数，不受筛选影响
  directory_generation: number;
}

export interface AnnotationResponse {
  exists: boolean;
  annotation: AnnotationDocument | null;
  revision: string;                // 没有 JSON 时为 "__missing__"
  directory_generation: number;
}

export interface SaveAnnotationRequest {
  annotations: AnnotationValues;   // 字段类型必须严格匹配，否则 422
  revision: string;                // 读取时得到的 revision；新建时为 "__missing__"
}

export interface DeleteImageResponse {
  status: "deleted";
  image_id: string;
  image_exists: boolean;
  annotation_exists: boolean;
  directory_generation: number;
}

export interface StatisticsSummary {
  total: number; labeled: number; valid: number; unlabeled: number; invalid: number;
}
export interface StatisticsValue {
  value: string | number | null;   // null 表示未填写
  label: string;                   // null 的 label 为 "未填写"
  count: number;
  percentage: number;              // 占有效标注数的百分比，1 位小数
  is_missing: boolean;
}
export interface StatisticsField {
  name: FieldName;
  label: string;
  type: string;
  multiple: boolean;
  nullable: boolean;
  valid_annotations: number;
  filled: number;
  missing: number;
  observed_values: number;
  values: StatisticsValue[];
}
export interface StatisticsResponse {
  summary: StatisticsSummary;
  fields: StatisticsField[];
  directory_generation: number;
}

export interface DirectoryEntry { name: string; path: string }
export interface DirectoryListing {
  mode: "roots" | "directory";
  current_path: string | null;     // roots 模式为 null
  parent_path: string | null;      // 已在允许的根目录时为 null
  breadcrumbs: DirectoryEntry[];   // 从允许的根目录到当前目录
  directories: DirectoryEntry[];
  allowed_data_roots: string[];
  directory_generation: number;
}
export interface SelectDirectoryRequest { path: string; directory_generation: number }
export interface SelectDirectoryResponse {
  status: "selected";
  changed: boolean;
  data_dir: string;
  directory_generation: number;
}
```

## 3. 接口一览

`gen` 表示查询参数 `directory_generation`。

| 方法与路径 | 参数 / 请求体 | 成功响应 | 主要错误 |
| --- | --- | --- | --- |
| `GET /config` | — | `ConfigResponse` | — |
| `GET /health` | — | `HealthResponse` | 503（同结构） |
| `GET /images` | `gen`；可选 `status`、`search`、`offset`、`limit`（前端不传，一次取全部，在本地筛选） | `ImageListResponse` | 409 |
| `GET /image-events` | `gen`（SSE，见第 4 节） | `text/event-stream` | 409 |
| `GET /image` | `image_id`、`gen`；旧版另带缓存参数 `v=<modified_at>:<size>`，重试时加 `retry=<n>`，服务端忽略 | 图像字节，`Cache-Control: no-cache` | 400 `invalid_image_id`；404 `image_not_found`；425 `image_not_ready`（`Retry-After: 1`）；503 `image_unreadable`；409 |
| `GET /annotation` | `image_id`、`gen` | `AnnotationResponse` | 422 `invalid_annotation_file`（附 `current_revision`）；400；404；409 |
| `PUT /annotation` | `image_id`、`gen`；`SaveAnnotationRequest` | `AnnotationResponse`（`exists: true`） | 409 `revision_conflict`（附 `current_revision`）；422（校验失败或已有 JSON 异常）；400；404；409 `data_directory_changed` |
| `DELETE /image` | `image_id`、`gen` | `DeleteImageResponse` | 409 `shared_annotation`；404 `image_not_found`；500 `delete_failed`。这三种的 `detail` 都附 `image_exists`、`annotation_exists`（值可能为 `null`，表示服务端也无法确认）和 `directory_generation` |
| `GET /statistics` | `gen` | `StatisticsResponse`（整个目录） | 409 |
| `POST /statistics` | `gen`；`{ image_ids: string[] }` | `StatisticsResponse`（只统计这些图像） | 409；422 |
| `GET /export` | `gen` | ZIP，`Content-Disposition: attachment; filename*=utf-8''<文件夹名>.zip` | 404 `no_annotated_data`；422 `invalid_annotation_file`；500 `export_failed` / `repository_error`；409 |
| `GET /data-directories` | 请求头 `X-Requested-With`；`gen`；可选 `path`（为空时列出允许的根目录） | `DirectoryListing` | 403 `directory_browse_forbidden` / `data_directory_not_allowed` / `data_directory_unreadable`；404 `data_directory_not_found`；400 `absolute_path_required` / `not_a_data_directory` / `invalid_data_directory` / `invalid_data_directory_path`；409 |
| `POST /data-directory/select` | 请求头 `X-Requested-With`；`SelectDirectoryRequest` | `SelectDirectoryResponse` | 403 `directory_switch_forbidden` / `data_directory_not_allowed`；409 `directory_switch_busy` / `data_directory_changed`；400 `absolute_path_required` / `invalid_data_directory` |
| `GET /shooting-plan/config` | — | `ShootingPlanConfig`（第 5 节） | — |
| `POST /shooting-plan` | `ShootingPlanRequest` | `ShootingPlanResponse` | 422 `invalid_shooting_plan` 或校验数组 |
| `GET /monitor` | 可选 `hours`：1（默认）、6 或 24 | `MonitorSummary`（第 8 节） | 422 `invalid_monitor_hours` |

说明：`POST /data-directory/select` 在请求体缺失时返回 409 `frontend_version_mismatch`，新前端总会发送请求体，不会遇到。

## 4. 实时事件（SSE）

```text
GET /api/v1/image-events?directory_generation=N
```

- 首条消息带 `retry: 2000`，事件 `ready`：`{type:"ready", sequence, directory_generation}`。
- 无变化时约每 15 秒一次 `heartbeat`：`{type:"heartbeat", directory_generation, timestamp}`。
- 图像变化：事件名 `image-created` / `image-modified` / `image-moved` / `image-deleted`，`id` 为序号；数据 `{type:"created"|"modified"|"moved"|"deleted", sequence, directory_generation, image_id?, old_image_id?, ...}`。前端不解析具体变化，收到后安排一次静默同步。
- 同浏览器其他标签页切换了目录：事件 `directory-changed`，数据 `{type:"directory-changed", sequence, directory_generation, current_directory_generation}`，随后服务端结束这条流。
- 服务关闭时流结束。
- 前端监听的事件名（照搬旧版）：`ready`、`image`、`images`、`change`、`created`、`modified`、`deleted`、`image-created`、`image-modified`、`image-moved`、`image-deleted`、`directory-changed`、`resync`，以及 `onmessage`。

## 5. 拍摄计划

```ts
export interface ShootingPlanConfig {
  containers: string[];
  accessories: string[];
  rack_levels: number[];           // 0–5
  limits: {
    portion_count: number; max_foods: number; max_food_name_length: number;
    max_rows: number; max_sampled_photos: number; max_available_per_food: number;
  };
}
export interface ShootingPlanRequest {
  foods: string[];
  containers: string[];
  accessories: string[];
  rack_level_min: number;
  rack_level_max: number;
  portion_count: number;
  photos_per_case: number;
  target_per_food: number | null;
}
export interface ShootingPlanRow {
  food_name: string; container_type: string; accessory_type: string;
  rack_level: number; portion_label: string; portion_index: number; count: number;
}
export interface ShootingPlanResponse {
  rows: ShootingPlanRow[];
  summary: {
    food_count: number; cases_per_food: number; available_per_food: number;
    selected_per_food: number; total_photos: number; total_rows: number; sampled: boolean;
  };
  text: string;                    // 供下载的 TXT 正文
}
```

拍摄计划接口不带 `directory_generation`，不创建标注会话。拍摄计划页不得调用其他 `/api/v1/*` 接口。

## 6. M6 新增与变更（详见 05 文档）

| 方法与路径 | 参数 / 请求体 | 成功响应 | 错误 |
| --- | --- | --- | --- |
| `GET /config` | — | 增加 `download_limits` | — |
| `GET /image` | 新增可选 `download=true` | 同原接口，另加 `Content-Disposition: attachment; …`，`Cache-Control` 改为 `no-store` | 同原接口 |
| `POST /images/download` | 请求头 `X-Requested-With`；`gen`；`{ image_ids: string[] }`（1–2000 项） | ZIP（不压缩）；响应头 `X-Download-Count`、`X-Download-Skipped` | 403 `download_forbidden`；400 `invalid_image_id`；404 `no_downloadable_images`；409 `data_directory_changed` / `image_changed_during_download`；413 `download_too_large`；422 |

## 7. 需要前端特别处理的错误码

| 错误码 | 前端处理（详见 04 文档对应小节） |
| --- | --- |
| `data_directory_changed` | http 层按 01 文档第 4 节判断后进入过期模式；当前动作停止 |
| `revision_conflict` | 保存冲突提示，草稿保留（04 §6） |
| `invalid_annotation_file` | 读取时：标记 JSON 异常，用 `current_revision` 作为后续保存的修订号（04 §4） |
| `image_not_ready` | 预览：静默重试（04 §4）；下载：提示（05 文档） |
| `shared_annotation`、`image_not_found`、`delete_failed` | 按 `detail.image_exists`、`detail.annotation_exists` 更新本地状态（04 §10） |
| `no_annotated_data` | 导出：信息级提示，不是错误（04 §14） |
| 目录浏览与切换的各错误码 | 显示在切换文件夹弹窗的错误区（04 §13） |

## 8. 资源监控

`GET /api/v1/monitor?hours=1|6|24` 读取资源监控（`scripts/resource_monitor.py`）写在 `logs/monitor/YYYY-MM-DD/HH.jsonl` 的记录，每分钟一组。不带 `directory_generation`，不创建标注会话，响应 `Cache-Control: no-store`。资源监控页（`/monitor`）只调用这一个接口。

```ts
interface MonitorSummary {
  now: string;                     // 服务器本地时间，如 "2026-12-07T10:30:20"，不带时区
  hours: 1 | 6 | 24;
  latest: MonitorRecord | null;    // 最新的一组，不限于所选范围（监控停了也能看到最后一次记录）；从未记录过为 null
  network_interface: string | null; // 范围内收发总量最大的网卡，network_* 序列就是它的
  series: {                        // 所选范围内的各组，按时间排列，各数组等长；取不到的值为 null
    time: string[];
    backend_failed: boolean[];     // 后端健康检查没有响应
    frontend_failed: boolean[];
    // 以下为数值序列：server_cpu、server_busiest_core、server_iowait、server_steal、server_load（1 分钟）、
    // server_memory、server_swap_in、server_swap_out、disk_read、disk_write、disk_busy、network_received、
    // network_sent、backend_* 与 frontend_* 的 cpu、memory、response（毫秒）、requests、received、sent，
    // 以及 frontend_clients
    [name: string]: (number | null)[] | string[] | boolean[];
  };
}
```

`MonitorRecord` 是监控写入的一组原样，完整类型见 `frontend/src/api/types.ts`：`time`、`interval`、`elapsed`（秒），`server`、`backend`、`frontend`、`top_cpu`、`top_memory` 五项；某一项统计出错时该项为 `{ error: string }`。百分比为 0–100（进程 CPU 以占满一个核心为 100），速率为字节/秒。
