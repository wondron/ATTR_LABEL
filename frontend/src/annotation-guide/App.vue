<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { renderMarkdown, type MarkdownHeading } from '@/domain/markdown'

// 内容由 scripts/annotation-guide.ts 从仓库的 docs/ 提供
const docsUrl = `${import.meta.env.BASE_URL}docs/`
const message = ref('正在加载标注规范…')
const html = ref('')
const contents = ref<MarkdownHeading[]>([])

onMounted(async () => {
  try {
    const response = await fetch(`${docsUrl}annotation-guide.md`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const guide = renderMarkdown(await response.text(), (path) => docsUrl + path)
    html.value = guide.html
    contents.value = guide.headings.filter((heading) => heading.level === 2 || heading.level === 3)
    message.value = ''
  } catch {
    message.value = '标注规范加载失败，请刷新页面重试。'
    return
  }
  // 打开带 # 的链接时正文还没加载，浏览器定位不到，这里补一次
  await nextTick()
  document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()
})
</script>

<template>
  <a class="skip-link" href="#guideContent">跳到规范正文</a>
  <header class="guide-topbar">
    <a class="brand" href="/" aria-label="返回多属性标注台">
      <span class="brand-mark" aria-hidden="true"><span></span></span>
      <span class="brand-copy"><strong>多属性标注台</strong><small>标注规范</small></span>
    </a>
  </header>

  <p v-if="message" class="guide-message" role="status">{{ message }}</p>
  <div v-else class="guide-layout">
    <nav class="guide-toc" aria-label="目录">
      <a v-for="heading in contents" :key="heading.id" :href="`#${heading.id}`" :class="{ 'guide-toc-sub': heading.level === 3 }">{{ heading.text }}</a>
    </nav>
    <main id="guideContent" class="guide-content" tabindex="-1" v-html="html"></main>
  </div>
</template>
