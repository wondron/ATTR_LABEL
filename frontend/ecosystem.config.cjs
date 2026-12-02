// PM2 配置：只管理前端，后端由 scripts/backend.sh 单独启动。
// 用法（在 frontend/ 下）：pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'attr-label-frontend',
      cwd: __dirname,
      // 直接运行 Vite 而不经过 npm：Windows 上 PM2 启动不了 npm.cmd，停止时也不会留下子进程。
      script: 'node_modules/vite/bin/vite.js',
      exec_mode: 'fork',
      instances: 1,
      // 源码变更由 Vite 热更新处理，不需要 PM2 重启进程。
      watch: false,
      // 不保存日志文件（PM2 在 Windows 上也识别 /dev/null）；pm2 logs 仍可实时查看。
      out_file: '/dev/null',
      error_file: '/dev/null',
      // 端口被占用或配置有误时，重试几次后停在 errored，不无限重启。
      min_uptime: 5000,
      max_restarts: 5,
      restart_delay: 1000,
    },
  ],
}
