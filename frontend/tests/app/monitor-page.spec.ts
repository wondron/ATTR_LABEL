import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MonitorSummary } from '@/api/types'
import MonitorApp from '@/monitor/App.vue'
import { createApp, type MountedApp } from '../helpers/app'
import { monitorRecord, monitorSummary } from '../helpers/monitor'

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('资源监控页', () => {
  let wrapper: VueWrapper | undefined
  const request = vi.fn<typeof fetch>()

  beforeEach(() => {
    request.mockReset()
    vi.stubGlobal('fetch', request)
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function open(summary: MonitorSummary = monitorSummary()): Promise<VueWrapper> {
    request.mockImplementation(async () => json(summary))
    wrapper = mount(MonitorApp, { attachTo: document.body })
    await flushPromises()
    return wrapper
  }

  function requestedUrls(): string[] {
    return request.mock.calls.map(([url]) => String(url))
  }

  it('显示最新一组、各项正常的提示、趋势图和前五的进程', async () => {
    const page = await open()
    expect(requestedUrls()).toEqual(['/api/v1/monitor?hours=1'])
    expect(page.get('#monitorStatus').text()).toBe('最新 10:30 · 每分钟自动刷新')
    expect(page.get('#monitorWarnings').text()).toContain('10:30 这一组各项正常。')

    const panels = page.findAll('.monitor-panel')
    expect(panels.map((panel) => panel.get('h2').text())).toEqual(['服务器', '后端', '前端'])
    const [server, backend, frontend] = panels.map((panel) => panel.text())
    expect(server).toContain('23.5%')
    expect(server).toContain('最忙核心 61.0%')
    expect(server).toContain('可用 6.0 GB，共 16.0 GB')
    expect(server).toContain('eth0 收 2.0 MB/s 发 15.0 MB/s')
    expect(backend).toContain('PID 1234')
    expect(backend).toContain('15 ms')
    expect(backend).toContain('收 12.0 KB/s')
    expect(frontend).toContain('PID 2345（含子进程 1 个）')
    expect(frontend).toContain('2.6 ms')
    expect(frontend).toContain('客户端 3 个')

    const charts = page.findAll('.monitor-chart')
    expect(charts).toHaveLength(8)
    expect(charts.map((chart) => chart.get('strong').text())).toContain('网络（eth0）')
    expect(charts[0]!.get('[role="img"]').attributes('aria-label')).toBe(
      '服务器 CPU：平均最新 1.0%，最高 1.0%；最忙核心最新 1.0%，最高 1.0%',
    )

    expect(page.get('.monitor-top').text()).toContain('python3[777] train.py')
    expect(page.get('.monitor-top').text()).toContain('95.0%')
  })

  it('切换时间范围时按新范围重新读取', async () => {
    const page = await open()
    const button = page.findAll('.monitor-range-button').find((item) => item.text() === '6 小时')!
    await button.trigger('click')
    await flushPromises()
    expect(requestedUrls()).toEqual(['/api/v1/monitor?hours=1', '/api/v1/monitor?hours=6'])
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it('有问题时按严重程度列出', async () => {
    const record = monitorRecord()
    const backend = record.backend as Exclude<typeof record.backend, { error: string }>
    record.backend = { ...backend, response: { millis: null, status: null, error: '超时（5 秒无响应）', degraded: false } }
    const page = await open(monitorSummary(record))
    const items = page.findAll('#monitorWarnings li')
    expect(items.map((item) => [item.attributes('data-level'), item.text()])).toEqual([
      ['danger', '后端没有响应：超时（5 秒无响应）。'],
    ])
    expect(page.findAll('.monitor-panel')[1]!.text()).toContain('失败：超时（5 秒无响应）')
  })

  it('监控停了很久时说明最后一次记录的时间', async () => {
    const page = await open(monitorSummary(monitorRecord('2026-12-03T08:15:00'), '2026-12-07T10:30:20'))
    expect(page.get('#monitorStatus').text()).toBe('监控已停止 · 最后 12-03 08:15')
    expect(page.get('#monitorWarnings li').text()).toContain('监控最后一次记录在 12-03 08:15')
  })

  it('还没有记录时说明如何启动监控', async () => {
    const page = await open(monitorSummary(null))
    expect(page.get('#monitorStatus').text()).toBe('还没有记录')
    expect(page.get('#monitorEmpty').text()).toContain('scripts/monitor.sh start')
    expect(page.find('.monitor-panel').exists()).toBe(false)
  })

  it('读取失败时显示原因，之后可以重试', async () => {
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    wrapper = mount(MonitorApp, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.get('#monitorError').text()).toBe('无法读取监控记录：无法连接服务器，请检查网络后重试。')
    expect(wrapper.get('#monitorStatus').text()).toBe('读取失败')

    request.mockImplementation(async () => json(monitorSummary()))
    await wrapper.get('#monitorRefresh').trigger('click')
    await flushPromises()
    expect(wrapper.find('#monitorError').exists()).toBe(false)
    expect(wrapper.get('#monitorStatus').text()).toBe('最新 10:30 · 每分钟自动刷新')
  })

  it('每到整分钟过几秒自动刷新', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-12-07T10:30:40'))
    await open()
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(20_000) // 10:31:00，监控刚开始写
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000) // 10:31:05
    expect(request).toHaveBeenCalledTimes(2)
  })
})

describe('顶栏的资源监控入口', () => {
  let app: MountedApp

  afterEach(() => app.restore())

  it('在新标签页打开 /monitor', async () => {
    app = await createApp()
    const link = app.wrapper.get('.topbar-actions .monitor-link')
    expect(link.text()).toContain('资源监控')
    expect(link.attributes()).toMatchObject({ href: '/monitor', target: '_blank', rel: 'noopener' })
  })
})
