export type FieldName =
  | 'food_name'
  | 'recipe_name'
  | 'food_count'
  | 'quality'
  | 'main_food_quality'
  | 'water_quality'
  | 'device_model'
  | 'container_type'
  | 'accessory_type'
  | 'rack_level'
  | 'food_size'

export interface AnnotationValues {
  food_name: string
  recipe_name: string
  food_count: number | null
  quality: number | null
  main_food_quality: number | null
  water_quality: number | null
  device_model: string | null
  container_type: string[]
  accessory_type: string[]
  rack_level: string[]
  food_size: number | null
}

export interface AnnotationDocument {
  image: string
  image_name: string
  image_root: string
  annotation_version: string
  updated_at: string
  annotations: AnnotationValues
}

export interface FieldDefinition {
  name: FieldName
  label: string
  type: 'text' | 'integer' | 'number' | 'select'
  json_type: string
  multiple: boolean
  nullable?: boolean
  default: unknown
  options?: string[]
}

export interface DownloadLimits {
  max_images: number
  max_bytes: number
}

export interface ConfigResponse {
  annotation_version: string
  data_dir: string
  allowed_data_roots: string[]
  directory_generation: number
  fields: FieldDefinition[]
  download_limits?: DownloadLimits
}

export interface HealthResponse {
  status: 'ok' | 'degraded'
  data_dir: string
  directory_generation: number
  initial_scan_complete: boolean
  data_dir_exists: boolean
  data_dir_readable: boolean
  data_dir_writable: boolean
  data_dir_searchable: boolean
}

export interface ImageListItem {
  image_id: string
  name: string
  relative_dir: string
  annotation_exists: boolean
  annotation_valid: boolean | null
  annotation_error: string | null
  annotations: AnnotationValues | null
  revision: string | null
  size: number
  modified_at: string
  image_url: string
}

export interface ImageSummary {
  total: number
  labeled: number
  unlabeled: number
  invalid: number
}

export interface ImageListResponse {
  items: ImageListItem[]
  offset: number
  limit: number
  filtered_total: number
  summary: ImageSummary
  directory_generation: number
}

export interface AnnotationResponse {
  exists: boolean
  annotation: AnnotationDocument | null
  revision: string
  directory_generation: number
}

export interface SaveAnnotationRequest {
  annotations: AnnotationValues
  revision: string
}

export interface DeleteImageResponse {
  status: 'deleted'
  image_id: string
  image_exists: boolean
  annotation_exists: boolean
  directory_generation: number
}

export interface StatisticsSummary {
  total: number
  labeled: number
  valid: number
  unlabeled: number
  invalid: number
}

export interface StatisticsValue {
  value: string | number | null
  label: string
  count: number
  percentage: number
  is_missing: boolean
}

export interface StatisticsField {
  name: FieldName
  label: string
  type: string
  multiple: boolean
  nullable: boolean
  valid_annotations: number
  filled: number
  missing: number
  observed_values: number
  values: StatisticsValue[]
}

export interface StatisticsResponse {
  summary: StatisticsSummary
  fields: StatisticsField[]
  directory_generation: number
}

export interface StatisticsScopeRequest {
  image_ids: string[]
}

export interface DirectoryEntry {
  name: string
  path: string
}

export interface DirectoryListing {
  mode: 'roots' | 'directory'
  current_path: string | null
  parent_path: string | null
  breadcrumbs: DirectoryEntry[]
  directories: DirectoryEntry[]
  allowed_data_roots: string[]
  directory_generation: number
}

export interface SelectDirectoryRequest {
  path: string
  directory_generation: number
}

export interface SelectDirectoryResponse {
  status: 'selected'
  changed: boolean
  data_dir: string
  directory_generation: number
}

export interface ShootingPlanConfig {
  containers: string[]
  accessories: string[]
  rack_levels: number[]
  limits: {
    portion_count: number
    max_foods: number
    max_food_name_length: number
    max_rows: number
    max_sampled_photos: number
    max_available_per_food: number
  }
}

export interface ShootingPlanRequest {
  foods: string[]
  containers: string[]
  accessories: string[]
  rack_level_min: number
  rack_level_max: number
  portion_count: number
  photos_per_case: number
  target_per_food: number | null
}

export interface ShootingPlanRow {
  food_name: string
  container_type: string
  accessory_type: string
  rack_level: number
  portion_label: string
  portion_index: number
  count: number
}

export interface ShootingPlanResponse {
  rows: ShootingPlanRow[]
  summary: {
    food_count: number
    cases_per_food: number
    available_per_food: number
    selected_per_food: number
    total_photos: number
    total_rows: number
    sampled: boolean
  }
  text: string
}

/** M6 下载接口请求体；本里程碑只放类型，不实现 download API 模块。 */
export interface ImageDownloadRequest {
  image_ids: string[]
}
