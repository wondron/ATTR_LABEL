<script setup lang="ts">
import { onMounted } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { useShootingPlanStore } from '@/stores/shootingPlan'

const plan = useShootingPlanStore()

function onSubmit(event: Event): void {
  event.preventDefault()
  void plan.generatePlan()
}

onMounted(() => {
  document.body.classList.add('shooting-page')
  void plan.loadConfig()
})
</script>

<template>
  <a class="skip-link" href="#planForm">跳到拍摄条件</a>
  <header class="plan-topbar">
    <a class="brand plan-brand" href="/" aria-label="返回多属性标注台">
      <span class="brand-mark" aria-hidden="true"><span></span></span>
      <span class="brand-copy"><strong>多属性标注台</strong><small>拍摄计划</small></span>
    </a>
    <span class="plan-topbar-note">所有食物共用条件 · 每种食物独立抽样</span>
    <a class="button button--secondary button--compact plan-back" href="/"><AppIcon name="left" :size="15" />返回标注台</a>
  </header>

  <main class="plan-main">
    <div class="plan-page-heading">
      <div>
        <span class="eyebrow">采集准备</span>
        <h1>拍摄计划</h1>
        <p>设置共用拍摄条件，为每种食物生成一份有序的采集清单。</p>
      </div>
      <span class="plan-config-status" id="configStatus" role="status" :data-state="plan.configStatusState">{{ plan.configStatus }}</span>
    </div>

    <div class="plan-config-error" id="configError" role="alert" :hidden="plan.configErrorHidden">
      <span id="configErrorText">{{ plan.configErrorText }}</span>
      <button class="button button--secondary button--compact" type="button" id="retryConfigButton" :disabled="plan.retryDisabled" @click="plan.loadConfig">重新加载</button>
    </div>

    <div class="plan-layout">
      <form id="planForm" novalidate aria-label="拍摄条件" @input="plan.markChanged" @change="plan.markChanged" @submit="onSubmit">
        <fieldset id="planSettings" class="plan-settings" :disabled="plan.settingsDisabled">
          <legend class="sr-only">所有食物共用的拍摄设置</legend>

          <section class="plan-card plan-form-card" aria-labelledby="foodSectionTitle">
            <div class="plan-section-heading">
              <span class="plan-step" aria-hidden="true">1</span>
              <h2 id="foodSectionTitle">食物列表</h2>
              <span class="plan-small-count" id="foodListCount">{{ plan.foodListCountText }}</span>
            </div>
            <label class="sr-only" for="foodNames">食物名称列表</label>
            <textarea id="foodNames" name="foods" rows="5" placeholder="鸡翅&#10;土豆&#10;蛋挞" aria-describedby="foodNamesHelp" spellcheck="false" v-model="plan.foodNames"></textarea>
            <p class="plan-help" id="foodNamesHelp">每行一种食物，也支持逗号、顿号、分号分隔；重复名称自动合并。</p>
          </section>

          <section class="plan-card plan-form-card" aria-labelledby="conditionsSectionTitle">
            <div class="plan-section-heading">
              <span class="plan-step" aria-hidden="true">2</span>
              <h2 id="conditionsSectionTitle">容器与配件</h2>
              <span class="plan-scope-badge">全部食物共用</span>
            </div>
            <fieldset class="plan-choice-fieldset">
              <legend>容器类型 <span>可多选</span></legend>
              <div class="plan-choices" id="containerChoices">
                <label v-for="option in plan.config?.containers ?? []" :key="`container-${option}`" class="plan-choice">
                  <input type="checkbox" name="containers" :value="option" :checked="plan.selectedContainers.includes(option)" @change="plan.toggleChoice('containers', option, ($event.target as HTMLInputElement).checked)">
                  <span>{{ option }}</span>
                </label>
              </div>
            </fieldset>
            <fieldset class="plan-choice-fieldset">
              <legend>配件类型 <span>可多选</span></legend>
              <div class="plan-choices" id="accessoryChoices">
                <label v-for="option in plan.config?.accessories ?? []" :key="`accessory-${option}`" class="plan-choice">
                  <input type="checkbox" name="accessories" :value="option" :checked="plan.selectedAccessories.includes(option)" @change="plan.toggleChoice('accessories', option, ($event.target as HTMLInputElement).checked)">
                  <span>{{ option }}</span>
                </label>
              </div>
            </fieldset>
            <p class="plan-help">勾选的选项分别参与组合；“无”也会作为一种独立情况。</p>
          </section>

          <section class="plan-card plan-form-card" aria-labelledby="quantitySectionTitle">
            <div class="plan-section-heading">
              <span class="plan-step" aria-hidden="true">3</span>
              <h2 id="quantitySectionTitle">层位与采集数量</h2>
            </div>

            <div class="plan-field">
              <span class="plan-field-label" id="rackRangeLabel">层位范围</span>
              <div class="plan-range" role="group" aria-labelledby="rackRangeLabel">
                <label class="sr-only" for="rackLevelMin">起始层位</label>
                <select id="rackLevelMin" name="rack_level_min" aria-describedby="rackLevelHelp" v-model="plan.rackLevelMin">
                  <option v-for="level in plan.config?.rack_levels ?? []" :key="`min-${level}`" :value="String(level)">{{ plan.rackLevelLabel(level) }}</option>
                </select>
                <span aria-hidden="true">至</span>
                <label class="sr-only" for="rackLevelMax">结束层位</label>
                <select id="rackLevelMax" name="rack_level_max" aria-describedby="rackLevelHelp" v-model="plan.rackLevelMax">
                  <option v-for="level in plan.config?.rack_levels ?? []" :key="`max-${level}`" :value="String(level)">{{ plan.rackLevelLabel(level) }}</option>
                </select>
              </div>
              <p class="plan-help" id="rackLevelHelp">包含起止层位，分别拍摄。0 表示底板层。</p>
            </div>

            <div class="plan-number-grid">
              <label class="plan-field" for="portionCount">
                <span class="plan-field-label">分量规格数量</span>
                <span class="plan-input-unit"><input type="number" id="portionCount" name="portion_count" v-model="plan.portionCount" min="1" :max="plan.config?.limits.portion_count || 100" step="1" inputmode="numeric" aria-describedby="portionHelp"><span>档</span></span>
              </label>
              <label class="plan-field" for="photosPerCase">
                <span class="plan-field-label">每种情况采集数量</span>
                <span class="plan-input-unit"><input type="number" id="photosPerCase" name="photos_per_case" v-model="plan.photosPerCase" min="1" step="1" inputmode="numeric"><span>张</span></span>
              </label>
            </div>
            <div class="plan-portion-preview" id="portionPreview" aria-live="polite">
              <span v-for="label in plan.portionPreviewLabels.visible" :key="label">{{ label }}</span>
              <span v-if="plan.portionPreviewLabels.overflow">{{ plan.portionPreviewLabels.overflow }}</span>
            </div>
            <p class="plan-help" id="portionHelp">3 档使用“小、中、大”；其他数量使用 1、2、3…，按规格顺序排列。</p>

            <div class="plan-target-field">
              <label class="plan-field" for="targetPerFood">
                <span class="plan-field-label">每种食物的目标拍摄张数 <span class="plan-optional">选填</span></span>
                <span class="plan-input-unit"><input type="number" id="targetPerFood" name="target_per_food" v-model="plan.targetPerFood" min="1" step="1" inputmode="numeric" placeholder="留空，拍摄全部情况" aria-describedby="targetPerFoodHelp"><span>张 / 种</span></span>
              </label>
              <p class="plan-help" id="targetPerFoodHelp">例如填 100，鸡翅拍 100 张，土豆也拍 100 张。留空则每种食物保留全部。</p>
            </div>
          </section>
        </fieldset>

        <div class="plan-form-actions">
          <p class="plan-form-error" id="formError" role="alert" :hidden="!plan.formError">{{ plan.formError }}</p>
          <button type="submit" id="generatePlanButton" class="button button--primary plan-generate" :aria-busy="plan.generateBusy ? 'true' : 'false'" :disabled="plan.generateDisabled">{{ plan.generateButtonText }}</button>
          <p class="plan-help plan-sampling-help">纯随机抽样可能减少某些情况的张数，或不选中某些情况。</p>
        </div>
      </form>

      <div class="plan-output-column">
        <section class="plan-card plan-estimate-card" aria-labelledby="estimateTitle">
          <div class="plan-estimate-heading"><h2 id="estimateTitle">计划规模</h2><span>随条件实时更新</span></div>
          <div class="plan-estimate-metrics" aria-live="polite" aria-atomic="true">
            <div class="plan-metric"><span>食物种类</span><strong id="estimateFoods">{{ plan.estimateFoodsText }}</strong><small>种</small></div>
            <div class="plan-metric"><span>每种食物拍摄</span><strong id="estimatePerFood">{{ plan.estimatePerFoodText }}</strong><small id="estimatePerFoodDetail">{{ plan.estimatePerFoodDetail }}</small></div>
            <div class="plan-metric plan-metric--total"><span>预计拍摄合计</span><strong id="estimateTotal">{{ plan.estimateTotalText }}</strong><small>张</small></div>
          </div>
          <p class="plan-estimate-formula" id="estimateFormula">{{ plan.estimateFormula }}</p>
          <p class="plan-estimate-hint" id="estimateHint" :data-error="plan.estimateHintError ? 'true' : 'false'">{{ plan.estimateHint }}</p>
        </section>

        <section class="plan-card plan-result-card" aria-labelledby="resultHeading">
          <div class="plan-result-heading">
            <div>
              <div class="plan-result-title-row">
                <h2 id="resultHeading">拍摄清单</h2>
                <span id="resultBadge" class="plan-result-badge" :data-state="plan.resultBadgeState">{{ plan.resultBadge }}</span>
              </div>
              <p id="resultDescription">{{ plan.resultDescription }}</p>
            </div>
            <button type="button" id="downloadPlanButton" class="button button--secondary button--compact" :disabled="plan.downloadDisabled" @click="plan.downloadPlan"><AppIcon name="download" :size="14" />下载 TXT</button>
          </div>
          <div class="plan-sort-order" aria-label="排序顺序"><span>排序</span><b>名称</b><i>→</i><b>容器</b><i>→</i><b>配件</b><i>→</i><b>层位</b><i>→</i><b>分量规格</b></div>
          <p id="staleResultNotice" class="plan-stale-notice" role="status" :hidden="plan.staleNoticeHidden">条件已修改，下方为上一次的计划。重新生成后即可下载。</p>
          <div class="plan-empty" id="emptyPlan" :hidden="plan.emptyPlanHidden">
            <span class="plan-empty-icon" aria-hidden="true"><span></span></span>
            <strong>准备好下一次采集</strong>
            <p>填写食物列表和共用条件，点击“生成拍摄计划”。<br>相同情况会合并为一行，显示实际需要拍摄的张数。</p>
          </div>
          <div id="planTableRegion" :hidden="plan.tableHidden">
            <div class="plan-table-scroll" tabindex="0" aria-label="拍摄计划表格，可横向滚动">
              <table class="plan-table">
                <caption class="sr-only">按名称、容器、配件、层位和分量规格排序的拍摄清单</caption>
                <thead>
                  <tr>
                    <th scope="col">食物名称</th>
                    <th scope="col">容器</th>
                    <th scope="col">配件</th>
                    <th scope="col">层位</th>
                    <th scope="col">分量规格</th>
                    <th scope="col" class="plan-count-column">拍摄张数</th>
                  </tr>
                </thead>
                <tbody id="planRows">
                  <tr v-for="(row, index) in plan.visibleRows" :key="`${row.food_name}-${row.container_type}-${row.accessory_type}-${row.rack_level}-${row.portion_label}-${index}`">
                    <td>{{ row.food_name }}</td>
                    <td>{{ row.container_type }}</td>
                    <td>{{ row.accessory_type }}</td>
                    <td>{{ plan.rackLevelLabel(row.rack_level) }}</td>
                    <td>{{ row.portion_label }}</td>
                    <td class="plan-count-column"><span class="plan-photo-count">{{ plan.formatPlanNumber(row.count) }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="plan-pagination">
              <span id="tableRange">{{ plan.tableRange }}</span>
              <div>
                <button type="button" class="button button--subtle button--compact" id="previousPlanPage" :disabled="plan.previousDisabled" aria-label="上一页拍摄计划" @click="plan.goToPreviousPage">← 上一页</button>
                <span id="planPageInfo" aria-live="polite">{{ plan.pageInfo }}</span>
                <button type="button" class="button button--subtle button--compact" id="nextPlanPage" :disabled="plan.nextDisabled" aria-label="下一页拍摄计划" @click="plan.goToNextPage">下一页 →</button>
              </div>
            </div>
          </div>
          <div class="plan-result-footer">TXT 包含全部结果；每行一种情况，附最终拍摄张数。</div>
        </section>
      </div>
    </div>
  </main>
  <noscript><p class="plan-noscript">请启用浏览器 JavaScript 后使用拍摄计划。</p></noscript>
</template>
