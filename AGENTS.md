# 实现代理须知

本仓库克隆自 `../ATTR_LABEL`（提交 `59d94b8`），要完成两件事：

1. 用 **Vue 3 + TypeScript** 重写前端。用户可见的行为、文案、快捷键和外观与旧版保持一致。
2. 新增**下载图像**：下载当前图像，或在列表中多选后打包下载。

后端（FastAPI，`backend/`）保留，只做文档列出的改动。官方入口为仓库根下的 `python -m backend`。

## 文档

| 文档 | 内容 | 何时读 |
| --- | --- | --- |
| [01-architecture.md](docs/rewrite/01-architecture.md) | 技术决策、目录结构、前端分层、构建部署、后端改动清单 | 开工前 |
| [02-milestones.md](docs/rewrite/02-milestones.md) | 里程碑 M0–M8、验收标准、旧测试移植表 | 开工前；每个里程碑开始时 |
| [03-api-contract.md](docs/rewrite/03-api-contract.md) | 全部接口、TypeScript 类型、错误码 | 写 API 层、处理错误时 |
| [04-frontend-behavior.md](docs/rewrite/04-frontend-behavior.md) | 必须保持的前端行为 | 实现每块界面前读对应小节 |
| [05-image-download.md](docs/rewrite/05-image-download.md) | 新功能规格 | M6 |

## 规则

1. 按里程碑顺序做，一次只做一个。做完更新下方进度表，单独提交，提交信息以 `M<编号>:` 开头。不要 push，不要改 git 远程配置。
2. 不修改 `../ATTR_LABEL`。M0 把旧前端移到 `legacy/`，只作参考，M8 才删除。
3. 后端只做 01 文档「后端改动清单」和 05 文档列出的改动。现有 Python 测试必须一直通过；只有清单点名的、依赖旧前端文件的断言可以改写。
4. 前端构建产物不进 git：`backend/static/` 已加入 `.gitignore`，其中任何文件都不要提交。Python 测试不依赖构建产物（用临时目录模拟）。日常启动与部署时前后端分开：后端用 `scripts/backend.sh`（nohup 运行 `python -m backend`，默认 127.0.0.1:8577），前端用 PM2 运行 Vite（127.0.0.1:5173，`/api` 代理到后端）；不要再把两者合并到一条命令。详见 01 文档第 6 节。可选的静态构建仍可用 `./build_frontend.sh`，产物不要提交。
5. 文案逐字沿用旧代码（`legacy/static/` 下的 `.js` 和 `.html`）；新功能文案用 05 文档给出的原文。保留旧 `index.html` 里的元素 id 和 class 名。
6. 文档与旧代码行为不一致时，以旧代码为准。文档没覆盖、又影响用户可见行为的取舍，选最保守的做法，并记到 `docs/rewrite/DECISIONS.md`（没有就新建；每条写日期、里程碑、决定、理由）。
7. 01 文档之外的新运行时依赖，先在 DECISIONS.md 写明理由再加。
8. 多个代理并行时（见 02 文档「并行」），各自在独立分支上工作，合并前跑全部测试。

## 命令

```bash
# 后端依赖与测试（Python ≥ 3.10，在仓库根目录）
python -m pip install -r requirements.txt
python scripts/make_sample_data.py ./sample-data          # M0 新增：生成样例数据
python -m unittest discover -s tests -v

# 前端（Node.js ≥ 22，在 frontend/ 目录下）
npm ci                # M0 首次用 npm install 生成 package-lock.json
npm run dev           # 前台只启动 Vite（http://127.0.0.1:5173，端口由 LABEL_WEB_PORT 设置），/api 代理到后端；后端需另行启动
npm run test          # Vitest
npm run type-check    # vue-tsc
npm run lint
npm run build         # 输出到 ../backend/static/（不进 git）；日常标注不必先构建

# 启动 / 部署（前后端分开；Windows 的 .sh 在 Git Bash 中运行）
# Python 默认使用当前环境，可在 config/config.yaml 中用 CONDA_* 或 PYTHON_BIN 指定（本机开发用 onnxgpu）。
scripts/backend.sh start [数据目录]    # 另有 stop / restart / status；日志按日期写入 logs/backend-YYYY-MM-DD.log
scripts/monitor.sh start               # 资源监控：每分钟写入 logs/monitor/YYYY-MM-DD/HH.log，保留 10 天；另有 stop / restart / status
cd frontend && pm2 start ecosystem.config.cjs    # 需先 npm install -g pm2；停止、重启、日志用 pm2 stop/restart/logs attr-label-frontend
```

与旧版对照：另开终端进入 `../ATTR_LABEL`，用 `--port 8578` 启动旧服务，指向同一份样例数据的**副本**（两个服务不要写同一个目录）。

## 进度

| 里程碑 | 内容 | 状态 | 提交 |
| --- | --- | --- | --- |
| M0 | 脚手架与构建切换 | 已完成 | f4d73f0 |
| M1 | API 层与领域逻辑 | 已完成 | 68d618a |
| M2 | 浏览与预览 | 已完成 | cc2278b |
| M3 | 编辑与保存 | 已完成 | 4a4ecdc |
| M4 | 实时同步与目录代际 | 已完成 | 12a957d |
| M5 | 删除、数据筛查、统计、切换文件夹、导出 | 已完成 | c6b07d9 |
| M6 | 新功能：下载图像 | 已完成 | 01870ac |
| M7 | 拍摄计划页 | 已完成 | 026395e |
| M8 | 对齐验收与收尾 | 已完成 | 本提交 |
