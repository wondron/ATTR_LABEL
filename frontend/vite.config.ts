import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// npm run dev（scripts/dev.mjs）把后端实际监听的地址写入 LABEL_API_TARGET；直接运行 vite 时按 LABEL_PORT 回退。
const apiTarget = process.env.LABEL_API_TARGET || `http://127.0.0.1:${process.env.LABEL_PORT || '8577'}`

export default defineConfig(({ command }) => ({
  plugins: [vue()],
  base: command === 'build' ? '/static/' : '/',
  build: {
    outDir: '../backend/static',
    emptyOutDir: true,
    rollupOptions: {
      input: { index: 'index.html', 'shooting-plan': 'shooting-plan.html' },
    },
  },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: apiTarget } },
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
}))
