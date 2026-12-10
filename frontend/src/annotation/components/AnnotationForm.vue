<script setup lang="ts">
import { computed } from 'vue'
import type { FieldDefinition } from '@/api/types'
import { DEVICE_OPTION_LABELS, FALLBACK_FIELD_DEFINITIONS, fieldLabelTitle } from '@/domain/fields'
import { INGREDIENTS_EXAMPLE } from '@/domain/ingredients'
import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'
import { useSessionStore } from '@/stores/session'
import { useWorkspaceStore } from '@/stores/workspace'
import ChoiceGroup from './ChoiceGroup.vue'
import SingleChoiceGroup from './SingleChoiceGroup.vue'

const editor = useEditorStore()
const guards = useGuardsStore()
const session = useSessionStore()
const workspace = useWorkspaceStore()

const fieldDefinitions = computed(() => {
  const fields = session.config?.fields
  return Array.isArray(fields) && fields.length ? fields : FALLBACK_FIELD_DEFINITIONS
})

const definitionMap = computed(() => {
  const map = new Map<string, FieldDefinition>()
  for (const definition of fieldDefinitions.value) {
    if (definition?.name) map.set(definition.name, definition)
  }
  return map
})

function titleFor(name: string): string {
  const definition = definitionMap.value.get(name)
  return definition ? fieldLabelTitle(definition) : ''
}

function defaultText(name: string): string {
  const definition = definitionMap.value.get(name)
  if (definition && Object.prototype.hasOwnProperty.call(definition, 'default')) {
    return JSON.stringify(definition.default)
  }
  return ''
}

const deviceOptions = computed(() => {
  const options = [...session.options.device_model]
  const selected = editor.draft.device_model
  if (selected && !options.includes(selected)) options.push(selected)
  return options
})

function deviceLabel(value: string): string {
  if (!session.options.device_model.includes(value)) return `${value}（不在当前配置中）`
  return DEVICE_OPTION_LABELS[value] ?? value
}
</script>

<template>
  <form id="annotationForm" novalidate>
    <fieldset id="annotationFields" :disabled="guards.fieldsetDisabled">
      <legend class="sr-only">十三项属性</legend>
      <div class="field-section">
        <div class="field-row field-row--pair">
          <label class="field" for="foodNameInput" :class="{ 'has-error': Boolean(editor.fieldErrors.food_name) }">
            <span class="field-label" data-field="food_name" :title="titleFor('food_name')">食物名称</span>
            <input id="foodNameInput" name="food_name" type="text" :value="editor.draft.food_name" placeholder="例如：蛋挞" autocomplete="off" aria-describedby="foodNameHelp foodNameError" :aria-invalid="editor.fieldErrors.food_name ? 'true' : undefined" @input="workspace.updateField('food_name', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="foodNameHelp">默认 <code data-json-default="food_name">{{ defaultText('food_name') || '"无"' }}</code></small>
            <small class="field-error" id="foodNameError">{{ editor.fieldErrors.food_name ?? '' }}</small>
          </label>

          <label class="field" for="deviceModelSelect" :class="{ 'has-error': Boolean(editor.fieldErrors.device_model) }">
            <span class="field-label" data-field="device_model" :title="titleFor('device_model')">设备型号</span>
            <select id="deviceModelSelect" name="device_model" aria-describedby="deviceModelHelp deviceModelError" :value="editor.draft.device_model ?? ''" :aria-invalid="editor.fieldErrors.device_model ? 'true' : undefined" @change="workspace.updateField('device_model', ($event.target as HTMLSelectElement).value)">
              <option value="">未指定（保存为 null）</option>
              <option v-for="value in deviceOptions" :key="value" :value="value">{{ deviceLabel(value) }}</option>
            </select>
            <small class="field-help field-help--sr-only" id="deviceModelHelp">默认 <code data-json-default="device_model">{{ defaultText('device_model') || 'null' }}</code></small>
            <small class="field-error" id="deviceModelError">{{ editor.fieldErrors.device_model ?? '' }}</small>
          </label>
        </div>

        <div class="field-row field-row--recipe">
          <label class="field" for="recipeNameInput" :class="{ 'has-error': Boolean(editor.fieldErrors.recipe_name) }">
            <span class="field-label" data-field="recipe_name" :title="titleFor('recipe_name')">菜谱名称</span>
            <input id="recipeNameInput" name="recipe_name" type="text" :value="editor.draft.recipe_name" placeholder="例如：番茄炒蛋" autocomplete="off" aria-describedby="recipeNameHelp recipeNameError" :aria-invalid="editor.fieldErrors.recipe_name ? 'true' : undefined" @input="workspace.updateField('recipe_name', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="recipeNameHelp">默认 <code data-json-default="recipe_name">{{ defaultText('recipe_name') || '"无"' }}</code></small>
            <small class="field-error" id="recipeNameError">{{ editor.fieldErrors.recipe_name ?? '' }}</small>
          </label>

          <label class="field" for="foodCountInput" :class="{ 'has-error': Boolean(editor.fieldErrors.food_count) }">
            <span class="field-label" data-field="food_count" :title="titleFor('food_count')">食物数量</span>
            <input id="foodCountInput" name="food_count" type="number" min="0" step="1" inputmode="numeric" placeholder="整数" autocomplete="off" aria-describedby="foodCountHelp foodCountError" :value="editor.draft.food_count" :aria-invalid="editor.fieldErrors.food_count ? 'true' : undefined" @input="workspace.updateField('food_count', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="foodCountHelp">仅整数；默认 <code data-json-default="food_count">{{ defaultText('food_count') || 'null' }}</code></small>
            <small class="field-error" id="foodCountError">{{ editor.fieldErrors.food_count ?? '' }}</small>
          </label>

          <label class="field" for="foodSizeInput" :class="{ 'has-error': Boolean(editor.fieldErrors.food_size) }">
            <span class="field-label" data-field="food_size" :title="titleFor('food_size')">食物尺寸</span>
            <input id="foodSizeInput" name="food_size" type="number" min="1" step="1" inputmode="numeric" placeholder="正整数" autocomplete="off" aria-describedby="foodSizeHelp foodSizeError" :value="editor.draft.food_size" :aria-invalid="editor.fieldErrors.food_size ? 'true' : undefined" @input="workspace.updateField('food_size', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="foodSizeHelp">填写单个正整数，不添加单位；默认 <code data-json-default="food_size">{{ defaultText('food_size') || 'null' }}</code></small>
            <small class="field-error" id="foodSizeError">{{ editor.fieldErrors.food_size ?? '' }}</small>
          </label>
        </div>

        <div class="field-row field-row--ingredients">
          <label class="field" for="recipeIngredientsInput" :class="{ 'has-error': Boolean(editor.fieldErrors.recipe_ingredients) }">
            <span class="field-label" data-field="recipe_ingredients" :title="titleFor('recipe_ingredients')">菜谱食材列表<em>只填中文，食材之间用空格分开</em></span>
            <input id="recipeIngredientsInput" name="recipe_ingredients" type="text" :value="editor.draft.recipe_ingredients" :placeholder="`例如：${INGREDIENTS_EXAMPLE}`" autocomplete="off" spellcheck="false" aria-describedby="recipeIngredientsHelp recipeIngredientsError" :aria-invalid="editor.fieldErrors.recipe_ingredients ? 'true' : undefined" @input="workspace.updateField('recipe_ingredients', ($event.target as HTMLInputElement).value)" @change="workspace.checkRecipeIngredients()">
            <small class="field-help field-help--sr-only" id="recipeIngredientsHelp">只能有中文和空格，不能有标点符号、英文字母或数字；空着保存为 null；默认 <code data-json-default="recipe_ingredients">{{ defaultText('recipe_ingredients') || 'null' }}</code></small>
            <small class="field-error" id="recipeIngredientsError">{{ editor.fieldErrors.recipe_ingredients ?? '' }}</small>
          </label>
        </div>

        <div class="field-row field-row--weights">
          <label class="field" for="qualityInput" :class="{ 'has-error': Boolean(editor.fieldErrors.quality) }">
            <span class="field-label" data-field="quality" :title="titleFor('quality')">总重量（g）</span>
            <input id="qualityInput" name="quality" type="number" step="any" inputmode="decimal" placeholder="整数或小数" autocomplete="off" aria-describedby="qualityHelp qualityError" :value="editor.draft.quality" :aria-invalid="editor.fieldErrors.quality ? 'true' : undefined" @input="workspace.updateField('quality', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="qualityHelp">保存为浮点数；默认 <code data-json-default="quality">{{ defaultText('quality') || 'null' }}</code></small>
            <small class="field-error" id="qualityError">{{ editor.fieldErrors.quality ?? '' }}</small>
          </label>

          <label class="field" for="mainFoodQualityInput" :class="{ 'has-error': Boolean(editor.fieldErrors.main_food_quality) }">
            <span class="field-label" data-field="main_food_quality" :title="titleFor('main_food_quality')">主食材重量（g）</span>
            <input id="mainFoodQualityInput" name="main_food_quality" type="number" step="any" inputmode="decimal" placeholder="整数或小数" autocomplete="off" aria-describedby="mainFoodQualityHelp mainFoodQualityError" :value="editor.draft.main_food_quality" :aria-invalid="editor.fieldErrors.main_food_quality ? 'true' : undefined" @input="workspace.updateField('main_food_quality', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="mainFoodQualityHelp">保存为浮点数；默认 <code data-json-default="main_food_quality">{{ defaultText('main_food_quality') || 'null' }}</code></small>
            <small class="field-error" id="mainFoodQualityError">{{ editor.fieldErrors.main_food_quality ?? '' }}</small>
          </label>

          <label class="field" for="waterQualityInput" :class="{ 'has-error': Boolean(editor.fieldErrors.water_quality) }">
            <span class="field-label" data-field="water_quality" :title="titleFor('water_quality')">含水质量（g）</span>
            <input id="waterQualityInput" name="water_quality" type="number" step="any" inputmode="decimal" placeholder="整数或小数" autocomplete="off" aria-describedby="waterQualityHelp waterQualityError" :value="editor.draft.water_quality" :aria-invalid="editor.fieldErrors.water_quality ? 'true' : undefined" @input="workspace.updateField('water_quality', ($event.target as HTMLInputElement).value)">
            <small class="field-help field-help--sr-only" id="waterQualityHelp">保存为浮点数；默认 <code data-json-default="water_quality">{{ defaultText('water_quality') || 'null' }}</code></small>
            <small class="field-error" id="waterQualityError">{{ editor.fieldErrors.water_quality ?? '' }}</small>
          </label>
        </div>
      </div>

      <div class="field-section">
        <div class="field field--choice" :class="{ 'has-error': Boolean(editor.fieldErrors.container_type) }">
          <span class="field-label" data-field="container_type" :title="titleFor('container_type')">容器类型<em>可多选</em></span>
          <ChoiceGroup id="containerChoices" field="container_type" :options="session.options.container_type" :selected="editor.draft.container_type" />
          <small class="field-help field-help--sr-only" id="containerTypeHelp">多选；默认 <code data-json-default="container_type">{{ defaultText('container_type') || '["无"]' }}</code></small>
          <small class="field-error" id="containerTypeError">{{ editor.fieldErrors.container_type ?? '' }}</small>
        </div>

        <div class="field field--choice" :class="{ 'has-error': Boolean(editor.fieldErrors.accessory_type) }">
          <span class="field-label" data-field="accessory_type" :title="titleFor('accessory_type')">附件类型<em>可多选</em></span>
          <ChoiceGroup id="accessoryChoices" field="accessory_type" :options="session.options.accessory_type" :selected="editor.draft.accessory_type" />
          <small class="field-help field-help--sr-only" id="accessoryTypeHelp">多选；默认 <code data-json-default="accessory_type">{{ defaultText('accessory_type') || '["无"]' }}</code></small>
          <small class="field-error" id="accessoryTypeError">{{ editor.fieldErrors.accessory_type ?? '' }}</small>
        </div>

        <div class="field field--choice" :class="{ 'has-error': Boolean(editor.fieldErrors.rack_level) }">
          <span class="field-label" data-field="rack_level" :title="titleFor('rack_level')">附件层位<em>可多选</em></span>
          <ChoiceGroup id="rackChoices" field="rack_level" :options="session.options.rack_level" :selected="editor.draft.rack_level" compact />
          <small class="field-help field-help--sr-only" id="rackLevelHelp">多选；默认 <code data-json-default="rack_level">{{ defaultText('rack_level') || '["无"]' }}</code></small>
          <small class="field-error" id="rackLevelError">{{ editor.fieldErrors.rack_level ?? '' }}</small>
        </div>

        <div class="field field--choice" :class="{ 'has-error': Boolean(editor.fieldErrors.data_type) }">
          <span class="field-label" id="dataTypeLabel" data-field="data_type" :title="titleFor('data_type')">数据类型<em>单选</em></span>
          <SingleChoiceGroup id="dataTypeChoices" field="data_type" aria-labelledby="dataTypeLabel" :options="session.options.data_type" :selected="editor.draft.data_type" />
          <small class="field-help field-help--sr-only" id="dataTypeHelp">单选；默认 <code data-json-default="data_type">{{ defaultText('data_type') || '"无"' }}</code></small>
          <small class="field-error" id="dataTypeError">{{ editor.fieldErrors.data_type ?? '' }}</small>
        </div>
      </div>
    </fieldset>
  </form>
</template>
