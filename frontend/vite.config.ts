import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { annotationGuide } from './scripts/annotation-guide.ts'
import { resolveApiTarget, resolveWebPort } from './scripts/api-target.ts'
import { trafficMonitor } from './scripts/traffic-monitor.ts'

const projectDir = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig(({ command }) => ({
  plugins: [vue(), annotationGuide(projectDir), trafficMonitor()],
  base: command === 'build' ? '/static/' : '/',
  build: {
    outDir: '../backend/static',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: 'index.html',
        'shooting-plan': 'shooting-plan.html',
        'annotation-guide': 'annotation-guide.html',
        monitor: 'monitor.html',
      },
    },
  },
  server: {
    host: '0.0.0.0',
    // 由 PM2 在后台运行时看不到端口变化，被占用就直接报错，不换用其他端口。
    port: command === 'serve' ? resolveWebPort(projectDir) : undefined,
    strictPort: true,
    proxy: command === 'serve' ? { '/api': { target: resolveApiTarget(projectDir) } } : undefined,
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
}))
