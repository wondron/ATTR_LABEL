import { spawn, execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const frontendDir = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const projectDir = path.resolve(frontendDir, '..')
const isWindows = process.platform === 'win32'

let loadedEnvFile = null

function formatError(message) {
  return loadedEnvFile ? `错误：${message}（已加载配置文件：${loadedEnvFile}）` : `错误：${message}`
}

function die(message) {
  console.error(formatError(message))
  process.exit(2)
}

function isReadableFile(filePath) {
  try {
    if (!statSync(filePath).isFile()) return false
    accessSync(filePath, constants.R_OK)
    return true
  } catch {
    return false
  }
}

function stripUnquotedInlineComment(line) {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd()
    }
  }
  return line
}

function parseYamlFile(filePath) {
  const parsed = {}
  const text = readFileSync(filePath, 'utf8')
  let lineNo = 0
  for (const rawLine of text.split(/\r?\n/)) {
    lineNo += 1
    let line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line === '---' || line === '...') continue
    line = stripUnquotedInlineComment(line)
    if (!line) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/)
    if (!match) {
      die(`配置文件格式无效（第 ${lineNo} 行，需要扁平的 KEY: value）：${filePath}`)
    }
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1)
    }
    parsed[match[1]] = value
  }
  return parsed
}

function applyFileEnv(fileEnv) {
  for (const [key, value] of Object.entries(fileEnv)) {
    if (process.env[key] == null || process.env[key] === '') {
      process.env[key] = value
    }
  }
}

function resolveFromProject(value) {
  if (!value) return value
  return path.isAbsolute(value) ? value : path.join(projectDir, value)
}

function resolvePython() {
  if (process.env.PYTHON_BIN) return resolveFromProject(process.env.PYTHON_BIN)
  const condaEnv = process.env.CONDA_ENV_NAME || ''
  const condaBase = process.env.CONDA_BASE_DIR || ''
  if (condaEnv) {
    if (!condaBase) {
      die('配置了 CONDA_ENV_NAME，但 CONDA_BASE_DIR 为空')
    }
    const baseDir = resolveFromProject(condaBase)
    if (isWindows) {
      return condaEnv === 'base'
        ? path.join(baseDir, 'python.exe')
        : path.join(baseDir, 'envs', condaEnv, 'python.exe')
    }
    return condaEnv === 'base'
      ? path.join(baseDir, 'bin', 'python')
      : path.join(baseDir, 'envs', condaEnv, 'bin', 'python')
  }
  return isWindows ? 'python' : 'python3'
}

function pythonWorks(pythonBin) {
  try {
    execFileSync(pythonBin, ['-c', 'import sys'], {
      stdio: 'ignore',
      env: process.env,
    })
    return true
  } catch {
    return false
  }
}

function resolveDataDir() {
  const positional = process.argv.slice(2).find((arg) => !arg.startsWith('-'))
  const dataDir = positional || process.env.LABEL_DATA_DIR || '10-temp_label'
  return resolveFromProject(dataDir)
}

function resolveHostPort() {
  const host = process.env.LABEL_HOST || '127.0.0.1'
  const rawPort = process.env.LABEL_PORT || '8577'
  if (!/^\d+$/.test(rawPort) || rawPort.length > 5) {
    die(`端口无效：${rawPort}`)
  }
  const port = Number.parseInt(rawPort, 10)
  if (port < 1 || port > 65535) die(`端口无效：${rawPort}`)
  return { host, port }
}

function apiTarget(host, port) {
  // 监听所有地址时代理连本机回环；IPv6 地址需要方括号。
  const bare = host.replace(/^\[(.*)\]$/, '$1')
  const target = bare === '0.0.0.0' || bare === '::' ? '127.0.0.1' : bare
  return `http://${target.includes(':') ? `[${target}]` : target}:${port}`
}

function stopChild(child) {
  if (!child.pid || child.exitCode != null || child.signalCode) return
  if (isWindows) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    return
  }
  try {
    child.kill('SIGTERM')
  } catch {
    // The process may already have exited.
  }
}

function selectConfigFile() {
  const specified = process.env.ENV_FILE
  if (specified != null && specified !== '') {
    const filePath = resolveFromProject(specified)
    if (!isReadableFile(filePath)) {
      die(`指定的配置文件不存在或不可读：${filePath}`)
    }
    return filePath
  }
  const configYaml = path.join(projectDir, 'config', 'config.yaml')
  if (isReadableFile(configYaml)) return configYaml
  return null
}

loadedEnvFile = selectConfigFile()
if (loadedEnvFile) {
  applyFileEnv(parseYamlFile(loadedEnvFile))
}

const pythonBin = resolvePython()
const dataDir = resolveDataDir()
const { host, port } = resolveHostPort()
// vite.config.ts 用它作为 /api 代理目标，保证与后端实际监听的地址和端口一致。
process.env.LABEL_API_TARGET = apiTarget(host, port)
const viteBin = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js')

if (!existsSync(dataDir)) die(`数据目录不存在：${dataDir}`)
if (!pythonWorks(pythonBin)) die(`找不到 Python：${pythonBin}`)
if (!existsSync(viteBin)) {
  die(`找不到 Vite，请先在 frontend/ 目录执行 npm ci：${viteBin}`)
}

const children = []
let shuttingDown = false
let exitCode = 0

function shutdown(code, signal) {
  if (shuttingDown) return
  shuttingDown = true
  exitCode = code ?? (signal ? 1 : 0)
  for (const child of children) stopChild(child)
  const deadline = Date.now() + 5000
  const timer = setInterval(() => {
    // 未能启动的子进程没有 pid，不必等待。
    const alive = children.some((child) => child.pid != null && child.exitCode == null && child.signalCode == null)
    if (!alive || Date.now() >= deadline) {
      clearInterval(timer)
      process.exit(exitCode)
    }
  }, 100)
}

function startProcess(command, args, options) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: process.env,
    ...options,
  })
  children.push(child)
  child.on('error', (error) => {
    console.error(error && error.code === 'ENOENT' ? formatError(`找不到可执行文件：${command}`) : error)
    shutdown(2) // 先停止已启动的另一个子进程，再退出
  })
  child.on('exit', (code, signal) => {
    if (shuttingDown) return
    if (code || signal) {
      console.error(`进程已退出：${command} ${args.join(' ')} (${signal || code})`)
    }
    shutdown(code, signal)
  })
  return child
}

console.log(`数据目录：${dataDir}`)
console.log(`后端：http://${host.includes(':') ? `[${host}]` : host}:${port}/`)
console.log('前端开发服务：http://127.0.0.1:5173/ （请在浏览器打开此地址）')

startProcess(
  pythonBin,
  [
    '-m',
    'backend',
    '--data-dir',
    dataDir,
    '--host',
    host,
    '--port',
    String(port),
    '--no-browser',
  ],
  { cwd: projectDir },
)

startProcess(process.execPath, [viteBin], { cwd: frontendDir })

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => shutdown(0, signal))
}
