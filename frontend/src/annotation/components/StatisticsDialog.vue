<script setup lang="ts">
// M2 shell: dialog markup and ids only. Behaviour is implemented in later milestones.
</script>

<template>
<dialog class="statistics-dialog" id="statisticsDialog" aria-labelledby="statisticsDialogTitle" aria-describedby="statisticsDialogDescription">
    <div class="statistics-modal">
      <header class="statistics-modal-header">
        <div class="statistics-modal-heading">
          <span class="eyebrow">数据均衡性</span>
          <h2 id="statisticsDialogTitle">属性分布统计</h2>
          <p id="statisticsDialogDescription">按当前筛选结果统计；属性分布仅计入已保存的有效 JSON，未保存修改不计入。</p>
        </div>
        <div class="statistics-modal-actions">
          <button type="button" class="button button--subtle button--compact" id="refreshStatisticsButton" aria-busy="false">
            <span class="refresh-icon" aria-hidden="true">↻</span>
            <span id="refreshStatisticsButtonText">刷新</span>
          </button>
          <button type="button" class="dialog-close-button" id="closeStatisticsButton" aria-label="关闭属性分布统计" title="关闭（Esc）" autofocus>×</button>
        </div>
      </header>

      <div class="statistics-modal-body">
        <section class="statistics-overview" id="statisticsOverview" aria-label="统计概览" hidden>
          <article class="overview-card overview-card--primary">
            <span>有效标注</span>
            <strong id="statisticsValidCount">0</strong>
            <small id="statisticsLabeledDetail">共 0 份已保存 JSON</small>
          </article>
          <article class="overview-card overview-card--success">
            <span>有效覆盖率</span>
            <strong id="statisticsCoverage">0%</strong>
            <small id="statisticsTotalDetail">筛选范围共 0 张图像</small>
          </article>
          <article class="overview-card overview-card--warning">
            <span>未标注</span>
            <strong id="statisticsUnlabeledCount">0</strong>
            <small>尚无对应 JSON</small>
          </article>
          <article class="overview-card overview-card--danger">
            <span>异常 JSON</span>
            <strong id="statisticsInvalidCount">0</strong>
            <small>不计入属性分布</small>
          </article>
        </section>

        <div class="statistics-context" id="statisticsContext" hidden>
          <p><span class="context-dot" aria-hidden="true"></span>条形长度表示该值占有效标注图片的比例；多选属性的各项占比之和可能超过 100%。</p>
          <time id="statisticsUpdatedAt"></time>
        </div>

        <span class="sr-only" id="statisticsStatus" role="status" aria-live="polite"></span>
        <section class="statistics-content" id="statisticsContent" aria-busy="false">
          <div class="statistics-loading">
            <span class="spinner" aria-hidden="true"></span>
            <strong>正在汇总属性分布…</strong>
            <p>数据量较大时可能需要一点时间。</p>
          </div>
        </section>
      </div>
    </div>
  </dialog>
</template>
