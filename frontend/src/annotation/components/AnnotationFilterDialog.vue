<script setup lang="ts">
// M2 shell: dialog markup and ids only. Behaviour is implemented in later milestones.
</script>

<template>
<dialog class="annotation-filter-dialog" id="annotationFilterDialog" aria-labelledby="annotationFilterTitle" aria-describedby="annotationFilterDescription">
    <form class="annotation-filter-modal" id="annotationFilterForm" novalidate>
      <header class="statistics-modal-header">
        <div class="statistics-modal-heading">
          <span class="eyebrow">按标注值查看图像</span>
          <h2 id="annotationFilterTitle">数据筛查</h2>
          <p id="annotationFilterDescription">不同属性需同时满足；多选属性命中任一所选值即可。未标注图像及缺失属性按默认值匹配。</p>
        </div>
        <button type="button" class="dialog-close-button" id="closeAnnotationFilterButton" aria-label="关闭数据筛查" title="关闭（Esc）">×</button>
      </header>
      <div class="annotation-filter-body">
        <p class="annotation-filter-help">按已保存的标注筛选，可与文件名、标注状态筛选同时使用。异常 JSON 不参与属性匹配。</p>
        <div class="annotation-filter-fields" id="annotationFilterFields"></div>
      </div>
      <footer class="annotation-filter-footer">
        <p class="field-error" id="annotationFilterError" role="alert"></p>
        <div class="annotation-filter-actions">
          <button type="button" class="button button--subtle" id="resetAnnotationFilterButton">重置条件</button>
          <span class="annotation-filter-action-spacer"></span>
          <button type="button" class="button button--secondary" id="cancelAnnotationFilterButton">取消</button>
          <button type="submit" class="button button--primary" id="applyAnnotationFilterButton">应用筛选</button>
        </div>
      </footer>
    </form>
  </dialog>
</template>
