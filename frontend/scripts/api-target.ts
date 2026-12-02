import { readFileSync } from 'node:fs'
import path from 'node:path'

// 与后端读取同一份扁平 YAML（见 backend/core/runtime_config.py），决定前端端口和 /api 代理目标。
// 格式错误由后端启动时报告，这里只取能识别的行。
function parseFlatYaml(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_]\w*)\s*:\s*(?:"([^"]*)"|'([^']*)'|(.*))/)
    if (!match) continue
    const [, key, doubleQuoted, singleQuoted, plain = ''] = match
    values[key!] = doubleQuoted ?? singleQuoted ?? plain.replace(/(^|\s+)#.*$/, '').trim()
  }
  return values
}

function readConfig(projectDir: string, envFile: string | undefined): Record<string, string> {
  const filePath = path.resolve(projectDir, envFile || 'config/config.yaml')
  try {
    return parseFlatYaml(readFileSync(filePath, 'utf8'))
  } catch {
    if (envFile) throw new Error(`指定的配置文件不存在或不可读：${filePath}`)
    return {}
  }
}

type Env = Record<string, string | undefined>

/** 按名称取配置；非空环境变量优先于配置文件。 */
function settingsReader(projectDir: string, env: Env): (key: string) => string | undefined {
  const config = readConfig(projectDir, env.ENV_FILE)
  return (key) => env[key] || config[key]
}

function parsePort(value: string): number {
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`端口无效：${value}`)
  }
  return Number(value)
}

/** 前端监听端口。 */
export function resolveWebPort(projectDir: string, env: Env = process.env): number {
  return parsePort(settingsReader(projectDir, env)('LABEL_WEB_PORT') || '5173')
}

/** /api 代理目标。后端不在本机时用 LABEL_API_TARGET 直接指定。 */
export function resolveApiTarget(projectDir: string, env: Env = process.env): string {
  const setting = settingsReader(projectDir, env)

  const explicit = setting('LABEL_API_TARGET')
  if (explicit) return explicit

  const port = parsePort(setting('LABEL_PORT') || '8577')
  // 监听所有地址时代理连本机回环；IPv6 地址需要方括号。
  const host = (setting('LABEL_HOST') || '127.0.0.1').replace(/^\[(.*)\]$/, '$1')
  const reachable = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  return `http://${reachable.includes(':') ? `[${reachable}]` : reachable}:${port}`
}
