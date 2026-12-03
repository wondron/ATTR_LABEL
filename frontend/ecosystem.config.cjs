// PM2 配置：只管理前端，后端由 scripts/backend.sh 单独启动。
// 用法（在 frontend/ 下）：pm2 start ecosystem.config.cjs
/* eslint-disable @typescript-eslint/no-require-imports -- .cjs 配置只能用 require */
const { execFileSync } = require('node:child_process')
const path = require('node:path')

// 与 package.json 的 engines 一致：^22.18.0 || >=24.12.0。
function isSupported(version) {
  const [major, minor] = version.slice(1).split('.').map(Number)
  return (major === 22 && minor >= 18) || (major === 24 && minor >= 12) || major > 24
}

// 实际运行一次，取得版本和完整路径；没装或运行不了时返回 null。
function inspectNode(command) {
  try {
    const script = 'JSON.stringify([process.version, process.execPath])'
    const output = execFileSync(command, ['-p', script], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const [version, file] = JSON.parse(output)
    return { version, file }
  } catch {
    return null
  }
}

// 先用当前激活的 Conda 环境中的 Node，没有或版本不够再用全局的（PATH 中的 node），都不行就报错，不启动。
function findNode() {
  const candidates = [['全局', 'node']]
  const prefix = process.env.CONDA_PREFIX
  if (prefix) {
    const file = process.platform === 'win32' ? 'node.exe' : 'bin/node'
    candidates.unshift(['当前 Conda 环境', path.join(prefix, file)])
  }

  const problems = []
  for (const [label, command] of candidates) {
    const node = inspectNode(command)
    if (node && isSupported(node.version)) return node.file
    const problem = node
      ? `${node.version} 版本不符（${node.file}）`
      : `没有可用的 Node（${command}）`
    problems.push(`${label}：${problem}`)
  }
  throw new Error(
    `找不到可用的 Node.js，前端需要 22.18+ 或 24.12+。\n  ${problems.join('\n  ')}\n` +
      '  可装进当前 Conda 环境：conda install -c conda-forge "nodejs>=24.12"',
  )
}

module.exports = {
  apps: [
    {
      name: 'attr-label-frontend',
      cwd: __dirname,
      // 直接运行 Vite 而不经过 npm：Windows 上 PM2 启动不了 npm.cmd，停止时也不会留下子进程。
      script: 'node_modules/vite/bin/vite.js',
      // 启动时就确定下来；换环境后要先 pm2 delete 再 pm2 start。
      interpreter: findNode(),
      exec_mode: 'fork',
      instances: 1,
      // 源码变更由 Vite 热更新处理，不需要 PM2 重启进程。
      watch: false,
      // 普通输出不保存（PM2 在 Windows 上也识别 /dev/null）；报错写入 PM2 默认的日志目录，
      // 否则 Vite 加载失败时 PM2 仍可能显示 online，却查不到原因。
      out_file: '/dev/null',
      // 端口被占用或配置有误时，重试几次后停在 errored，不无限重启。
      min_uptime: 5000,
      max_restarts: 5,
      restart_delay: 1000,
    },
  ],
}
