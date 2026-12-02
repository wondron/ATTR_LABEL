import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveApiTarget, resolveWebPort } from '../../scripts/api-target'

describe('前端启动配置', () => {
  let projectDir: string

  beforeEach(() => {
    projectDir = mkdtempSync(path.join(tmpdir(), 'label-api-target-'))
    mkdirSync(path.join(projectDir, 'config'))
  })
  afterEach(() => rmSync(projectDir, { recursive: true, force: true }))

  const writeConfig = (text: string, name = 'config/config.yaml') =>
    writeFileSync(path.join(projectDir, name), text, 'utf8')

  it('没有配置时使用默认地址', () => {
    expect(resolveApiTarget(projectDir, {})).toBe('http://127.0.0.1:8577')
  })

  it.each([
    ['127.0.0.1', 'http://127.0.0.1:9101'],
    ['0.0.0.0', 'http://127.0.0.1:9101'],
    ['::', 'http://127.0.0.1:9101'],
    ['::1', 'http://[::1]:9101'],
    ['10.0.0.5', 'http://10.0.0.5:9101'],
  ])('LABEL_HOST 为 %s 时代理到 %s', (host, expected) => {
    expect(resolveApiTarget(projectDir, { LABEL_HOST: host, LABEL_PORT: '9101' })).toBe(expected)
  })

  it('读取 config.yaml，忽略注释和引号，不读 .env', () => {
    writeConfig('# LABEL_PORT: 1\r\nLABEL_HOST: "10.0.0.5" # 后端\r\nLABEL_PORT: 9001 # 端口\r\n')
    writeConfig('LABEL_PORT: 8888\n', '.env')
    expect(resolveApiTarget(projectDir, {})).toBe('http://10.0.0.5:9001')
  })

  it('非空环境变量优先，空字符串视为未设置', () => {
    writeConfig('LABEL_PORT: 9001\n')
    expect(resolveApiTarget(projectDir, { LABEL_PORT: '9002' })).toBe('http://127.0.0.1:9002')
    expect(resolveApiTarget(projectDir, { LABEL_PORT: '' })).toBe('http://127.0.0.1:9001')
  })

  it('LABEL_API_TARGET 直接指定后端地址', () => {
    writeConfig('LABEL_API_TARGET: http://api.internal:9000\nLABEL_PORT: 9001\n')
    expect(resolveApiTarget(projectDir, {})).toBe('http://api.internal:9000')
  })

  it('ENV_FILE 代替 config.yaml，不存在时报错且不回退', () => {
    writeConfig('LABEL_PORT: 9001\n')
    writeConfig('LABEL_PORT: 9003\n', 'other.yaml')
    expect(resolveApiTarget(projectDir, { ENV_FILE: 'other.yaml' })).toBe('http://127.0.0.1:9003')
    expect(() => resolveApiTarget(projectDir, { ENV_FILE: 'missing.yaml' })).toThrow(
      '指定的配置文件不存在或不可读：',
    )
  })

  it.each(['0', '65536', 'abc'])('端口 %s 无效时报错', (port) => {
    expect(() => resolveApiTarget(projectDir, { LABEL_PORT: port })).toThrow(`端口无效：${port}`)
    expect(() => resolveWebPort(projectDir, { LABEL_WEB_PORT: port })).toThrow(`端口无效：${port}`)
  })

  it('前端端口默认 5173，可由 config.yaml 或环境变量指定，不影响代理目标', () => {
    expect(resolveWebPort(projectDir, {})).toBe(5173)
    writeConfig('LABEL_WEB_PORT: 8600 # 前端\nLABEL_PORT: 9001\n')
    expect(resolveWebPort(projectDir, {})).toBe(8600)
    expect(resolveWebPort(projectDir, { LABEL_WEB_PORT: '8601' })).toBe(8601)
    expect(resolveApiTarget(projectDir, {})).toBe('http://127.0.0.1:9001')
  })
})
