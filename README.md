# Linux 多属性图像标注工具

本目录是从当前标注工具生成的 Linux 独立运行包，供后续人工标注使用。工具会递归读取数据目录中的图片，并在图片旁保存同名 UTF-8 JSON 标注文件。页面会实时发现新增、修改、移动和删除的图片，也可查看当前目录中 11 个属性的标注分布。

人工标注与复核请参阅[《食物图像多属性标注规范》](docs/标注规范.md)，包含字段规则、会话确认的特殊情况、图例及检查清单。

## 环境要求

- Linux 或 Windows
- Python 3.10 或更高版本（推荐 Python 3.11）
- Node.js 22.18+ 或 24.12+（运行前端，以及可选的静态构建；可装进现有 Conda 环境）
- PM2（在后台运行前端）：`npm install -g pm2`
- Bash（运行后端脚本；Windows 请用 Git Bash，不要用 PowerShell 里的 `bash`，它可能是 WSL）
- 浏览器

## 安装

项目目录由启动脚本根据自身位置自动识别，不需要写进服务器配置。首次安装执行：

```bash
cd /项目实际路径/label_mulAtti
chmod +x build_frontend.sh scripts/backend.sh scripts/monitor.sh
cp -n config/config.example.yaml config/config.yaml

# 编辑 config/config.yaml，按需填写本机数据目录等。不要提交 config/config.yaml。
# Python 默认使用当前环境；也可在该文件中用 PYTHON_BIN 或 CONDA_* 固定一个环境。
# 用后端实际使用的那套 Python 安装依赖，例如：
#   conda run -n <环境名> python -m pip install -r requirements.txt
python3 -m pip install -r requirements.txt

# 安装前端依赖（日常启动不要求先构建静态产物）
cd frontend
npm ci
npm install -g pm2
```

推荐把 Node 装进现有 Conda 环境，不需要 root：`conda install -n <环境名> -c conda-forge "nodejs>=22"`。也可以使用系统包或 nvm，再在 `config/config.yaml` 或进程环境中设置 `NODE_BIN_DIR`。若 npm 官方源访问慢或不通，可在 `config/config.yaml` 或进程环境中加一行 `npm_config_registry: https://registry.npmmirror.com`。若需生成静态产物（输出到 `backend/static/`，不提交到 git），可在仓库根目录运行 `./build_frontend.sh`，或在开发机执行 `cd frontend && npm ci && npm run build` 后再把整个 `backend/static/` 复制到目标机器的同一位置。

后端、前端代理和 `./build_frontend.sh` 按同一顺序只加载一份配置（不合并多文件）：非空 `ENV_FILE`（指向 YAML 文件，必须存在且可读，否则报错，不回退）；否则只加载 `config/config.yaml`；都没有则使用代码缺省。请把常用配置写在 `config/config.yaml`。`config/config.example.yaml` 只是模板，运行时不会读取。不会读取仓库根目录 `.env` 或任何 `.env` 作为默认配置。配置文件使用扁平的 `KEY: value` YAML，可用 `#` 写注释；路径含空格时加双引号。不要把配置文件当作可执行脚本 `source`。已存在的非空环境变量优先于文件中的同名项；空字符串视为未设置。配置不会热加载，修改后需重启，见[进程管理](#进程管理)。

复制或挂载数据后，可以先做只读检查：

```bash
python3 verify_package.py /data/label-data
```

## 推荐部署方案

由于标注数据目录会经常变化，推荐使用：

```text
浏览器 → 前端 Vite :5173（PM2） ──/api 代理──→ 后端 FastAPI :8577（nohup） → 固定入口 current_label_data → 当前实际数据目录
```

前端和后端是两个独立的进程，分别启动、停止和查看日志，重启其中一个不影响另一个。

推荐把服务配置为读取项目下的 `current_label_data` 软链接。软件也提供网页文件夹选择器，可以像 Windows 资源管理器一样逐层点击服务器上的目录，适合日常频繁更换标注位置，不依赖 Linux 服务器的图形桌面。外部程序向当前目录写入新图片后，页面通常会自动更新；即使文件系统监听不可用，也会通过周期校准补齐变化。

### 1. 创建当前数据目录软链接

把 `/实际/标注数据目录` 替换成图片和同名 JSON 所在的目录：

```bash
PROJECT_DIR=/项目实际路径/label_mulAtti
DATA_DIR=/实际/标注数据目录

test -d "$DATA_DIR"
ln -sfnT "$DATA_DIR" "$PROJECT_DIR/current_label_data"
readlink -f "$PROJECT_DIR/current_label_data"
```

`current_label_data` 必须是软链接；如果该位置已经存在真实文件或真实目录，`ln` 会失败，此时不要强制删除，应先检查里面是否有数据。

### 2. 修改服务器配置

`config/config.yaml` 不提交到 Git。每台设备从模板复制一份后修改：

```bash
cp -n config/config.example.yaml config/config.yaml
```

然后编辑 `config/config.yaml`，例如：

```yaml
LABEL_DATA_DIR: /实际项目路径/label_mulAtti/current_label_data
LABEL_ALLOWED_DATA_ROOTS: /允许浏览的数据根目录
LABEL_HOST: 127.0.0.1
LABEL_PORT: 8577
```

可用 `LABEL_DATA_DIR` 指定初始数据目录，或在启动时写入 `scripts/backend.sh start /本次使用的数据目录`。需要临时改用另一份文件时可设置 `ENV_FILE=/其他路径/config.yaml`（或相对仓库根的路径），该文件必须是可读的 YAML。已存在的非空环境变量优先于配置文件中的同名项。

`LABEL_ALLOWED_DATA_ROOTS` 限制网页只能切换到该目录及其子目录，不要设置成 `/`。多个数据根目录使用当前平台的路径分隔符（Python 的 `os.pathsep`）：Linux 用冒号 `:`，例如 `/data/label-tasks:/mnt/label-archive`；Windows 用分号 `;`，例如 `D:\label-tasks;E:\label-archive`。修改后执行 `scripts/backend.sh restart`。后端默认使用当前环境的 Python：Windows 使用 `PATH` 中的 `python`，其他系统使用 `python3`。要固定使用某个 Conda 环境，可在配置中填写 `CONDA_BASE_DIR` 和 `CONDA_ENV_NAME`，也可用 `PYTHON_BIN` 直接指定解释器。

### 3. 启动服务

启动后端（在仓库根目录）：

```bash
cd /项目实际路径/label_mulAtti
scripts/backend.sh start
# 也可以直接指定本次使用的数据目录
scripts/backend.sh start /实际/标注数据目录
```

启动前端（在 `frontend/` 目录）：

```bash
cd frontend
pm2 start ecosystem.config.cjs
```

启动资源监控（在仓库根目录），每分钟记录一次服务器和前后端的资源占用，卡顿时用来查原因，见[资源监控](#资源监控)：

```bash
scripts/monitor.sh start
```

浏览器打开 `http://127.0.0.1:5173/` 即可标注（端口可用 `LABEL_WEB_PORT` 修改）。页面中的 `/api` 请求由前端代理到后端（默认 `127.0.0.1:8577`）。先启动哪一个都可以；后端未启动时页面能打开，但接口会返回 502。

服务开始监听后会在后台建立图片路径索引，健康响应中的 `initial_scan_complete` 表示这次初始扫描是否完成；该值为 `false` 时接口已经可用，扫描完成后列表会自动刷新。启动和切换文件夹时只扫描图片路径及文件元数据，标注筛选与统计仍读取同名 JSON；点击图片后才读取并校验该图片的内容。尚未写完或损坏的图片也会列出路径，预览时会提示重试。左上角仅显示目录末尾三级，悬停可查看完整路径。

健康接口在数据目录不存在、不可读、不可写或不可进入时返回 HTTP `503` 和 `status: "degraded"`。后端健康检查示例：`curl -fsS http://127.0.0.1:8577/api/v1/health`。

验证当前实际读取的数据目录：

```bash
curl -fsS http://127.0.0.1:8577/api/v1/config | python3 -m json.tool
```

返回结果中的 `data_dir` 应当是软链接指向的实际数据目录；`allowed_data_roots` 应当只包含允许网页浏览的公共数据根目录。

### 4. 日常切换标注数据

最方便的方式是在网页右上角点击“切换文件夹”，然后在弹窗中选择目录：

1. 单击文件夹将其选中。
2. 双击文件夹或选中后按 `Enter` 进入下一层。
3. 使用“上一级”、面包屑或“刷新”浏览目录。
4. 确认“当前选择”正确后，点击“选择此文件夹”。

弹窗也保留了“地址”输入栏；已知服务器绝对路径时，可直接输入 `/data/label-tasks/task-20260813`（服务运行在 Windows 上时为 `D:\label-tasks\task-20260813`，正反斜杠都可以）并点击“转到”。

目录必须已经存在，位于 `LABEL_ALLOWED_DATA_ROOTS` 配置的根目录内，并且运行服务的用户拥有读取、写入和进入目录的权限。这里输入的是服务器路径，不是操作电脑上的本地路径。

切换只对当前浏览器会话生效：不同电脑或不同浏览器可以各自选择目录，互不影响。同一浏览器中的多个标签页会共享选择；其中一个标签页切换后，其他旧标签页会停止读写并提示刷新，防止写入错误目录。

网页切换不会修改 `current_label_data` 软链接或 `config/config.yaml`，所以新浏览器会话或服务重启后会回到配置的初始目录。需要让新目录长期作为默认值时，请使用下面的命令行方式更新软链接。

也可以在服务器命令行更新软链接并重启服务：

```bash
PROJECT_DIR=/项目实际路径/label_mulAtti
NEW_DATA_DIR=/新的/标注数据目录

# 确认新目录存在且当前用户可以读写
test -d "$NEW_DATA_DIR"
test -r "$NEW_DATA_DIR"
test -w "$NEW_DATA_DIR"

# 更新固定入口，然后重启后端（前端不用动）
ln -sfnT "$NEW_DATA_DIR" "$PROJECT_DIR/current_label_data"
readlink -f "$PROJECT_DIR/current_label_data"
"$PROJECT_DIR/scripts/backend.sh" restart

# 确认服务和实际数据目录
curl -fsS http://127.0.0.1:8577/api/v1/config | python3 -m json.tool
```

重启后，浏览器刷新页面即可载入新目录。不要在有人尚未保存标注时切换目录。

如果所有标注数据都位于同一个规模不大的公共父目录下，也可以直接把软链接指向这个父目录。工具会递归读取其子目录，这样新增子目录后通常只需刷新浏览器，不必切换服务；但父目录图片很多时，首次扫描和页面加载会变慢。

### 5. 访问方式

日常启动后，请在运行前端的那台机器上用浏览器打开：

```text
http://127.0.0.1:5173/
```

Vite 默认只监听本机 `127.0.0.1:5173`，后端默认是 `127.0.0.1:8577`。前端启动时从同一份配置读取 `LABEL_HOST`、`LABEL_PORT` 作为 `/api` 代理目标，不用改 `frontend/vite.config.ts`；监听 `0.0.0.0` 时代理连接本机 `127.0.0.1`。前后端不在同一台机器时，用 `LABEL_API_TARGET` 直接填写后端地址，例如 `http://10.0.0.5:8577`。前端端口默认为 5173，可在 `config/config.yaml` 中用 `LABEL_WEB_PORT` 修改；端口被占用时前端会报错退出，不会自动换用其他端口。

确认 `config/config.yaml` 中包含与此一致的监听配置（未设置时也使用这些缺省值）：

```yaml
LABEL_HOST: 127.0.0.1
LABEL_PORT: 8577
```

修改 `LABEL_HOST` 或 `LABEL_PORT` 后，后端和前端都要重启：`scripts/backend.sh restart`，`pm2 restart attr-label-frontend`。只修改 `LABEL_WEB_PORT` 时重启前端即可。

此工具没有登录鉴权。若自行把 Vite 或后端改到监听 `0.0.0.0` 并向外网开放，必须通过安全组或防火墙限制来源，不能向整个公网（`0.0.0.0/0`）放行。

## 启动

把待标注图片放入任意目录。已有标注时，把 JSON 与对应图片放在同一目录，并保持文件名主体一致：

```text
/data/label-data/
├── 子目录/
│   ├── food_001.jpg
│   └── food_001.json
└── food_002.png
```

指定该目录启动后端：

```bash
scripts/backend.sh start /data/label-data
```

没有传数据目录时，使用配置中的 `LABEL_DATA_DIR`，未配置则为本工具包中的空目录 `10-temp_label`。命令行中的相对路径从仓库根目录算起。再启动前端：

```bash
cd frontend
pm2 start ecosystem.config.cjs
```

浏览器访问：

```text
http://127.0.0.1:5173/
```

Windows 与 Linux 使用相同的命令；Windows 的后端命令在 Git Bash 中运行。

`config/config.yaml` 配置项与额外环境变量。下表「运行时缺省」是文件与进程环境都未设置时的代码缺省。

| 变量 | 运行时缺省 | 说明 |
| --- | --- | --- |
| `ENV_FILE` | 未设置时仅尝试 `config/config.yaml`，没有则走代码缺省 | 显式指定要加载的 YAML 配置文件（相对路径相对仓库根）。非空时只加载该文件，不存在或不可读则以退出码 2 报错，不回退 |
| `CONDA_BASE_DIR` | 空 | 完全可选的 Conda 安装目录。仅当显式设置了非空 `CONDA_ENV_NAME` 时才需要且必须非空；不是启动前必填项。模板默认不启用 |
| `CONDA_ENV_NAME` | 空；此时默认使用当前环境（Windows 为 `PATH` 中的 `python`，其他系统为 `python3`） | 完全可选的 Conda 环境名。未设置时不走 Conda 解析，不是启动前必填项。模板默认不启用 |
| `PYTHON_BIN` | 空，再走当前环境（Windows `python`，其他系统 `python3`） | 可选，直接指定 Python 解释器。若同时显式配置了 `CONDA_*`，`PYTHON_BIN` 仍优先 |
| `NODE_BIN_DIR` | 空（使用 PATH 或已配置 Conda 环境中的 node） | 可选，指定 Node 可执行文件所在目录，供 `./build_frontend.sh` 使用。PM2 不读取该项，见[进程管理](#进程管理) |
| `LABEL_DATA_DIR` | `10-temp_label` | 启动后端时没有传数据目录参数所使用的目录 |
| `LABEL_HOST` | `127.0.0.1` | 后端监听地址，默认只监听本机，由前端代理访问 |
| `LABEL_PORT` | `8577` | 后端端口；前端的 `/api` 代理跟随该端口 |
| `LABEL_WEB_PORT` | `5173` | 前端端口，即浏览器访问的端口 |
| `LABEL_API_TARGET` | 空（由 `LABEL_HOST`、`LABEL_PORT` 推导） | 可选，前端 `/api` 代理的后端地址，用于前后端不在同一台机器的情况 |
| `LABEL_ALLOWED_DATA_ROOTS` | 空（仅允许初始数据目录） | 网页允许切换的数据根目录；多个路径用当前平台的 `os.pathsep` 分隔（Linux `:`，Windows `;`）。不要设置为 `/` |
| `LABEL_WATCH_INTERVAL` | `2` | 目录校准间隔（秒），即新照片最迟出现在列表中的大致延迟；调小会增加 CPU 占用 |

后端入口是仓库根目录下的 `python -m backend`，`scripts/backend.sh` 只负责用 nohup 在后台运行它。需要在前台调试时：

```bash
# 后端（仓库根目录）
python -m backend --data-dir /data/label-data --no-browser
# 前端（frontend/ 目录），只启动 Vite；先用 pm2 stop 停掉占用同一端口的前端
npm run dev
```

## 进程管理

后端（仓库根目录；Windows 在 Git Bash 中运行）：

| 命令 | 作用 |
| --- | --- |
| `scripts/backend.sh start [数据目录]` | 用 nohup 在后台启动，等到开始监听才返回；启动失败时打印日志并以非 0 退出 |
| `scripts/backend.sh stop` | 停止 |
| `scripts/backend.sh restart [数据目录]` | 重启；修改 `config/` 下的配置或后端代码后执行 |
| `scripts/backend.sh status` | 查看是否在运行，未运行时退出码为 1 |
| `tail -f logs/backend-$(date +%F).log` | 查看当天的日志，PID 记录在 `logs/backend.pid` |

前端（`frontend/` 目录）：

| 命令 | 作用 |
| --- | --- |
| `pm2 start ecosystem.config.cjs` | 后台启动 |
| `pm2 stop attr-label-frontend` | 停止 |
| `pm2 restart attr-label-frontend` | 重启；修改监听地址、端口或 `vite.config.ts` 后执行，改页面源码会自动热更新 |
| `pm2 list`、`pm2 logs attr-label-frontend` | 查看状态、实时查看输出 |

后端日志按日期分文件：`logs/backend-2026-12-02.log`。跨过零点后自动写入新文件，不需要重启；同一天内重启会接着写当天的文件。只保留最近 5 天（含当天），更早的文件在启动或跨天时自动删除。在前台直接运行 `python -m backend` 时仍输出到终端，加 `--log-dir <目录>` 才写文件。

执行 `pm2 start ecosystem.config.cjs` 时，先用当前激活的 Conda 环境中的 Node，没有或版本不符再用全局的（`PATH` 中的 `node`），都不行就报错，不启动。启动后固定使用这个 Node；要换环境，先激活新环境，再执行 `pm2 delete attr-label-frontend` 和 `pm2 start ecosystem.config.cjs`。

前端只保存报错日志（PM2 默认的日志目录），普通输出不保存。状态为 `errored`，或显示 `online` 但页面打不开时，用 `pm2 logs attr-label-frontend --err --lines 50 --nostream` 查看原因，例如端口被占用、换了 Node 后没有重新执行 `npm ci`。

资源监控（仓库根目录）用 `scripts/monitor.sh start`、`stop`、`restart`、`status` 管理，见[资源监控](#资源监控)。

关闭终端或退出 SSH 后，两个服务和资源监控都会继续运行。机器重启后需要重新启动；Linux 上可用 `pm2 startup` 和 `pm2 save` 让前端随系统启动，后端和资源监控没有自动启动，异常退出后也不会自动拉起。

更新代码后（`npm ci` 会替换前端正在使用的文件，先停前端）：

```bash
git pull
python3 -m pip install -r requirements.txt
scripts/backend.sh restart
scripts/monitor.sh restart
cd frontend
pm2 stop attr-label-frontend
npm ci
pm2 restart attr-label-frontend
```

Linux 上停止后端时会主动结束网页的 SSE 实时更新连接，并为其他 HTTP 请求设置 5 秒的退出宽限。Windows 上后端没有控制台，收不到终止信号，停止时直接结束进程；保存标注使用原子替换，不会留下写了一半的 JSON，但正在进行的下载会中断。

启动后可检查后端健康状态：

```bash
curl -fsS http://127.0.0.1:8577/api/v1/health
```

若端口仍被其他进程占用，可检查：

```bash
ss -ltnp | grep -E ':5173|:8577'
```

## 资源监控

页面卡顿时用资源监控查原因：它每分钟记录一次服务器、后端和前端的 CPU、内存、磁盘、网速和响应时间。它是独立于前后端的第三个进程，三者互不影响，先启动哪个都可以；后端卡死或退出时它照常记录。

**在页面上查看**：点标注台顶栏的“资源监控”，在新标签页打开（地址为 `/monitor`）。页面显示最新一组的各项数值和需要注意的情况，近 1、6 或 24 小时的趋势图（鼠标移到图上看每分钟的数值），以及整台服务器上 CPU、内存占用最多的进程，每分钟自动刷新。数据来自下面的记录文件，监控没有运行时页面会说明最后一次记录的时间。出现以下情况时页面会提示：服务器 CPU 或内存 ≥ 90%，1 分钟负载超过核心数，换入换出合计 ≥ 100 KB/s，iowait ≥ 20%，steal ≥ 10%，某块磁盘繁忙 ≥ 90%，后端 CPU ≥ 90%，后端没有响应、返回错误或响应 ≥ 1 秒，前端响应 ≥ 1 秒，这一组的统计时长与 60 秒相差较多，监控超过 3 分钟没有新记录。

| 命令（仓库根目录） | 作用 |
| --- | --- |
| `scripts/monitor.sh start` | 用 nohup 在后台启动；Python 与后端相同，需要 `requirements.txt` 中的 psutil |
| `scripts/monitor.sh stop` | 停止 |
| `scripts/monitor.sh restart` | 重启；修改端口配置或更新代码后执行 |
| `scripts/monitor.sh status` | 查看是否在运行和最新的记录文件，未运行时退出码为 1 |
| `python scripts/resource_monitor.py --once --interval 5` | 统计 5 秒后把一组打印到终端，不写文件，临时看一眼 |

记录按天分文件夹、按小时分文件，例如 `logs/monitor/2026-12-06/20.log` 是 12 月 6 日 20 点这一小时的记录，每到整分钟追加一组。只保留最近 10 天（含当天），更早的日期文件夹在跨天时自动删除。同一组的数值另写一行 JSON 到同名的 `.jsonl` 文件（如 `20.jsonl`），供页面读取。PID 记录在 `logs/monitor.pid`；监控自身的启动信息和出错原因写在 `logs/monitor.out`，每次启动时清空。

每组 6 行，都以记录时间开头。记录时间是整分钟；监控晚了 2 秒以上才采到数据时写实际时刻（例如 `20:41:03`），这本身说明服务器很卡：

```text
2026-12-06 20:41:00 服务器  CPU 23.5%（8 核，最忙核心 61.0%，iowait 2.1%，steal 0.0%）  负载 1.20 0.90 0.80  内存 61.2%（可用 5.8 GB，共 15.5 GB）  交换 0.0%（换入 0 B/s，换出 0 B/s）
2026-12-06 20:41:00 服务器  磁盘 读 1.2 MB/s 写 300.5 KB/s（最忙 sda 12.0%）  网络 eth0 收 2.1 MB/s（17.6 Mbit/s） 发 15.3 MB/s（128.3 Mbit/s）  本机回环 8.2 MB/s
2026-12-06 20:41:00 后端  PID 1234  CPU 12.0%  内存 180.2 MB  线程 12  句柄 35  磁盘 读 0 B/s 写 1.0 KB/s  网络 收 12.0 KB/s 发 8.1 MB/s  请求 340  进行中 3  响应 15 ms
2026-12-06 20:41:00 前端  PID 2345（含子进程 1 个）  CPU 1.0%  内存 95.3 MB  线程 11  句柄 40  磁盘 读 0 B/s 写 0 B/s  网络 收 20.0 KB/s 发 8.2 MB/s  请求 350  进行中 4  连接 12  客户端 3  响应 2.6 ms
2026-12-06 20:41:00 CPU 前五  95.0% python3[777] train.py  12.0% python3[1234] -m backend  1.0% node[2345] vite.js  …
2026-12-06 20:41:00 内存前五  2.1 GB java[999]  180.2 MB python3[1234] -m backend  …
```

CPU、读写速率、网速和请求数是这一分钟的平均值或合计，其余是记录时的值。各项含义：

- **服务器 CPU**：全部核心的平均占用。“最忙核心”接近 100% 而总体不高，通常是某个单线程程序占满了一个核心；iowait 高说明在等磁盘；steal 高（云服务器）说明宿主机把算力分给了别的虚拟机。iowait 和 steal 只有 Linux 有。
- **负载**：1、5、15 分钟内平均等着运行的进程数，长时间超过核心数就会卡。Windows 没有这一项。
- **内存、交换**：已用比例。换入、换出（只有 Linux 有）持续不为 0，说明内存不够、正在用磁盘顶替，这时会明显变慢。
- **磁盘**：整台服务器的读写速率；“最忙”是繁忙时间占比最高的一块盘，接近 100% 说明磁盘跟不上（只有 Linux 有）。
- **网络**：有流量的网卡（最多 3 块），括号里换算成 Mbit/s，便于与购买的带宽比较。“本机回环”是本机进程之间的流量，主要是前端转发给后端的请求，不占外网带宽。
- **后端、前端**：进程的 CPU 以占满一个核心为 100%，多线程可以超过 100%；前端包括 Vite 的子进程（esbuild）。后端主要在一个线程里处理请求，CPU 接近 100% 时请求就要排队。“句柄”在 Linux 上是打开的文件和网络连接数。“磁盘”是这个进程实际读写磁盘的量；Windows 上显示为“I/O”，还包括网络和设备的读写。
- **网络、请求、进行中、连接、客户端**：系统不提供按进程统计的网速，这几项由前端在程序里计数。前端一行是浏览器与前端之间的流量，后端一行是前端转发给后端的部分，监控自己的访问不计在内；“进行中”包括实时更新的长连接，每个打开的页面一个；“客户端”是来源 IP 的个数，大致就是正在使用的电脑数。前端更新到含此功能的代码后，要重启一次前端（`pm2 restart attr-label-frontend`）才有这几项，之前显示“未知”。
- **响应**：监控访问后端健康检查和前端统计接口所用的时间，直接反映卡不卡；失败时写出原因，例如“连接被拒绝”（没启动）、“超时”（卡住了）。
- **CPU 前五、内存前五**：整台服务器上占用最多的进程，用来发现本程序以外的原因；Python、Node 等进程后面写出脚本名或模块名。
- **统计 N 秒**：出现在服务器第一行末尾，表示这一组实际统计的时长与 60 秒相差较多，通常是监控刚启动，或者监控自己被拖慢了，后者本身就说明服务器很卡。

监控与后端、前端要用同一个账号运行，才能读到它们的进程信息。后端按 `scripts/backend.sh` 写的 `logs/backend.pid` 找，找不到时按 `LABEL_PORT` 找监听该端口的进程；前端按 `LABEL_WEB_PORT` 找。修改这两个端口后执行 `scripts/monitor.sh restart`。使用静态构建、由后端直接提供页面时没有前端进程，前后端的网速和请求数显示“未知”，其余照常。

## 保存并带入下一张

“保存并带入下一张”（快捷键 **R**）保存当前标注、进入下一张，并把勾选的属性带到下一张。带入哪些属性在保存按钮下方的“带入设置”中勾选，13 项属性都可以选，按钮下方一行显示当前带入的属性。没有设置过时带入食物名称、菜谱名称和设备型号。

- 设置保存在这台电脑的浏览器中（`localStorage`），不经过服务器：每台电脑各自设置，互不影响。同一台电脑换一个浏览器、清除浏览器数据或使用无痕窗口时需要重新设置；同一个浏览器里打开的多个标注页会同步。
- 只填入下一张还是默认值的属性（名称为“无”、数值为空、型号未指定、多选为“无”、数据类型为“无”等）；下一张已有不同的值时保留原值，并提示“保留已有……”。上一张是默认值的属性不带入。
- 带入的内容是未保存的修改，核对后保存才写入 JSON。一项都不勾选时，R 只保存并进入下一张。

## 数据筛查

点击左侧“数据筛查”，在弹窗中设置 13 项属性的筛选条件，再点击“应用筛选”。默认每项为“不限”；可选择“默认值”或填写指定值，食物名称、菜谱名称和菜谱食材列表还支持“包含关键词”（例如只填“苹果”）。数值按相等匹配，多选属性命中任一勾选值即可，不同属性需同时满足。条件可与文件名搜索、标注状态筛选叠加。

食物名称、菜谱名称、菜谱食材列表、设备型号和数据类型还可选择 **已填写（非空且非“无”）**，无需指定具体值：去除首尾空白后，值不为空且不为“无”即匹配；空值（`null`）不匹配。多项同时启用时，对应属性都必须已填写。

层位还可选择 **多层（勾选两层及以上）** 或 **单层（只勾一层）**，不用勾选具体层号，便于集中复核多层摆放的标注（训练只使用最上层）。按勾选的不同层数判断，“无”不计；未标注的图像按默认值“无”处理，两种都不匹配。

筛选使用已保存的标注。没有 JSON 的图像以及缺失的属性按默认值匹配：食物名称、菜谱名称、数据类型为“无”，容器类型、附件类型、层位为 `["无"]`，菜谱食材列表、数量、重量、型号和尺寸为未指定（`null`）。异常 JSON 不参与属性匹配，可通过“仅异常”状态单独查看。

列表和翻页只使用匹配结果。保存或实时更新后，若当前图像不再匹配且没有未保存修改，会自动选择剩余结果；没有结果时清空预览。未保存修改仍受保护，应用条件需要切换图像时会先提醒确认。

“重置条件”清空弹窗中的设置，点击“应用筛选”后生效；“取消”保留原筛选。左侧“清除”可直接清除属性条件，切换文件夹时也会重置条件。筛查不更改标注文件，下载仍针对当前文件夹的全部有效标注。

“属性统计”以当前列表的筛选结果为范围，同时应用文件名搜索、标注状态和已应用的数据筛查条件。统计总数、有效覆盖率和属性分布都按这一范围计算；属性分布仅汇总其中已保存且有效的 JSON。未保存的修改不计入分布；筛选无结果时显示空统计。统计弹窗打开期间，列表发生更新（至少每 15 秒一次）会在后台重新汇总，算好后直接替换数字，不清空内容，也不改变滚动位置。

## 标注规范

点击标注台右上角的“标注规范”，在新标签页查看 `docs/标注规范.md` 和图例，不影响正在标注的内容。能打开标注台的人都能看到规范全文，包括附录。

规范仍在 `docs/标注规范.md` 中修改，图例（PNG）放在 `docs/assets/annotation-guide/`。更新后刷新规范页就能看到，不用重启，也不会刷新正在标注的页面；使用静态构建时需要重新构建。页面支持标题、段落、表格、单层列表、勾选项、加粗、行内代码、图片和链接，改完后在 `frontend/` 下运行 `npm run test`，可以查出显示不了的写法。

## 拍摄计划

点击标注台右上角的“拍摄计划”，或直接访问 `/shooting-plan`。计划页面会在新标签页打开，可先编排拍摄任务，再回到标注台工作。

所有食物共用一套条件：填写食物列表，勾选容器和配件，设置层位起止范围、分量规格数量及每种情况采集的张数。层位范围包含起止值，例如 1～3 表示分别在第 1、2、3 层拍摄；3 个分量规格显示“小、中、大”，其他规格数量按 1 至 N 编号。分量规格用于拍摄计划，与标注中的“食物尺寸”分别设置。

“每种食物目标张数”留空时保留全部组合；填写后，对每一种食物分别进行纯随机、无放回抽样。例如，鸡翅和土豆的目标均设为 100，最终各保留 100 张，合计 200 张。抽样按单张拍摄任务进行，因此各组合保留的张数可能不同，部分组合可能未被选中。目标不能超过单种食物的完整计划张数。

点击“生成计划”后预览结果，再下载 TXT。每行表示一种拍摄情况及其最终张数，按“名称 → 容器 → 配件 → 层位 → 分量规格”排序。下载使用当前已生成的结果，不会再次抽样；修改条件后需重新生成。拍摄计划不读取或修改图片和标注文件。

## 下载与删除

- 顶栏“下载已标注数据”将当前文件夹及其子目录中的已保存原图和 `标注数据.xlsx` 打包为 `当前文件夹名称.zip`。Excel 每张图片一行，按照片文件名、食物名称、菜谱名称、菜谱食材列表、食物数量、总重量（g）、主食材重量（g）、含水质量（g）、设备型号、容器类型、附件类型、层位、食物尺寸、数据类型分列；多选值用“、”分隔，空值留空，子目录同名照片用相对路径区分。未保存的表单修改不计入导出。
- 没有可导出的标注时提示“暂无已标注数据可下载”；异常 JSON 会提示原因，修复后可重试。
- 预览下方“删除当前图像”或快捷键 **D** 都会先显示照片名及永久删除警告，确认后从磁盘删除原图和同名 JSON。输入框、选择框和可编辑区域中的 D 不触发删除。
- 删除后自动切到后面的照片；最后一张删除后显示空状态。失败时显示原因并核对磁盘状态；多个扩展名的图片共用一份 JSON 时拒绝删除。
- 新照片在文件元数据稳定后自动加入路径列表；目录扫描和周期校准均不读取图片内容，完整解码检查推迟到预览或导出时执行。启动或切换文件夹后先显示列表，点击图片才加载预览。实时事件前端合并等待为 80ms；服务端的文件监听器通常立即发现变化，另外每 2 秒校准一次（`LABEL_WATCH_INTERVAL`，没有监听器或网络文件系统漏报时依靠它）；浏览器事件连接中断时每 2 秒同步。实际速度受目录规模、磁盘及网络影响。同步保留当前选择、表单草稿和列表滚动位置。
- 同一文件夹无论有多少浏览器在使用，服务端只运行一份目录监听和标注缓存。校准时每个子文件夹只检查一次自身时间戳，只有最近有变化的文件夹（通常是当天正在采集的日期文件夹）才逐个检查照片；其余文件夹每 60 秒完整核对一次。因此历史日期文件夹较多时，CPU 占用也基本只与当天的照片数量有关。

- 预览下方的“下载当前图像”下载当前图像的原始文件，文件名与原图相同，不含标注。
- 点击图像列表标题旁的“多选”进入多选模式：勾选图像（按住 Shift 点选可连续选择），“全选”选择当前筛选结果。点击“下载所选”打包为 `文件夹名_N张.zip`，保留子目录结构，不含标注；只选一张时直接下载原图。单次最多 2000 张、合计 2 GB。下载时已被删除、仍在写入或未通过完整性检查的图像不会打包，清单见压缩包内的“未包含的文件.txt”。
- 选择只针对当前筛选结果：修改搜索、状态或数据筛查条件后，不再匹配的图像会自动取消勾选；切换文件夹会退出多选。

更新后安装依赖并重启服务，以启用 Excel 导出和图片完整性检查：

```bash
python3 -m pip install -r requirements.txt
scripts/backend.sh restart
```

开发验证：`python3 -m unittest discover -s tests -v`，以及 `cd frontend && npm run test`。

## 标注文件格式

支持的图片扩展名为 `.bmp`、`.gif`、`.jpeg`、`.jpg`、`.png`、`.tif`、`.tiff`、`.webp`。保存后的 JSON 结构如下：

```json
{
  "image": "food_001.jpg",
  "image_name": "food_001.jpg",
  "image_root": "/data/label-data/子目录",
  "annotation_version": "1.7",
  "updated_at": "2026-08-13T00:00:00.000Z",
  "annotations": {
    "food_name": "包子",
    "recipe_name": "香菇鲜肉包",
    "recipe_ingredients": "面粉 猪肉 香菇",
    "food_count": 8,
    "quality": 663.7,
    "main_food_quality": null,
    "water_quality": null,
    "device_model": "C9277A",
    "container_type": ["无"],
    "accessory_type": ["烤盘"],
    "rack_level": ["5"],
    "food_size": 10,
    "data_type": "无"
  }
}
```

`recipe_name` 表示菜谱名称，填写已确认的菜谱或成菜名称，为自由文本，默认值为“无”；未填写或旧标注缺少此字段时也使用“无”。界面中位于“食物数量”同一行的左侧；`food_name` 仍填写当前图片中可辨认的食物名称。

`recipe_ingredients` 表示菜谱食材列表，只能有中文和空格，食材之间用一个空格分开，例如 `"苹果 香蕉 葡萄"`；默认为空，保存为 `null`，旧标注缺少此字段时也是 `null`。界面中在“菜谱名称”一行的下方，独占一行。保存时全角空格、连续空格统一为一个半角空格，首尾空格去掉。含有中英文标点符号（如“，”“、”“,”“;”）、英文字母、数字或其他符号时不能保存：离开输入框或点保存时弹窗提醒，输入框下方列出要删除的字符。

`data_type` 表示数据类型，单选，默认 `"无"`；其余取值在 `config/labels.json` 的 `data_types` 中配置，当前为 `"计划外"`。界面中在“附件层位”的下方；旧标注缺少此字段时为 `"无"`。

`main_food_quality` 表示主食材重量（g），位于总重量之后；`water_quality` 表示含水质量（g）。两者均支持整数或小数，保存为浮点数；未填写或旧标注缺少对应字段时默认为 `null`。

设备型号可选值为 `config/labels.json` 中配置的具体型号（当前为 `C9277A`、`CQ09-i9`、`C87-i7Pro`、`CT7A-C2U`），以及 `"未知"`（其他厂商的一体机）和 `"无"`（不是一体机内部）；默认 `null` 表示“未指定”，即型号待核实。三者含义不同：导出训练数据时，“未知”参与是否一体机及食物、容器、附件训练，但不参与型号与层位；“无”是非一体机样本；“未指定”默认不导出。历史标注中的 `"未知型号"` 读取为 `"未知"`。工具兼容读取历史标注；在 Linux 上重新保存后，`image_root` 会自动写成图片所在的实际 Linux 目录。

## 标注选项配置

`config/labels.json` 定义具体型号、容器类别、附件类别、数据类型和各字段默认值，修改后执行 `scripts/backend.sh restart` 生效；内容有误时服务启动会报出具体原因：

- `device_models`：每个型号写 `name`、`rack_count`（导轨层数）和 `floor_usable`（能否直接放底板）。层位选项按最大的 `rack_count` 自动生成，导出训练数据时也按这两项校验层位。
- `container_types`、`accessory_types`：容器、附件类别，顺序即界面中的顺序。
- `data_types`：数据类型的可选值（当前为 `"计划外"`），顺序即界面中的顺序，可以为空列表；“无”由程序自动加在最前面。删除某个值前先确认没有图片使用它，否则这些 JSON 会校验不通过，标注台显示“JSON 异常”。
- `defaults`：新建标注时表单预填的值，例如整批都是同一型号时可把 `device_model` 设为该型号；不影响读取已有 JSON。补全旧标注的脚本也使用这些值（见下一节）。
- 容器、附件、层位、数据类型的“无”，附件的“遮挡”，以及型号的“未知”“无”由程序自动加入，不要写进列表。
- 新增型号后，还要在 dinov3_machine 的 `configs/device_profile.json` 中补充该型号；增删或调整容器、附件类别会改变训练的类别表，需要同步 dinov3_machine 配置中的 `labels` 并重新训练。
- 删除型号前，先确认没有图片使用它：`grep -rl --include='*.json' '"型号名"' /标注数据目录`。已标成该型号的 JSON 会校验不通过，标注台显示“JSON 异常”，导出时跳过。

## 补全旧标注缺少的字段

早期保存的 JSON 没有后来新增的字段（例如 `device_model`、`recipe_ingredients`、`data_type`）。`scripts/fill_missing_fields.py` 按 `config/labels.json` 中 `defaults` 的值把缺少的字段补进去。在仓库根目录运行，使用与后端相同的账号和 Python 环境；先预览，确认后再写入：

```bash
python scripts/fill_missing_fields.py /标注数据目录            # 只预览，不改任何文件
python scripts/fill_missing_fields.py /标注数据目录 --write    # 写入
```

- 只处理图片旁边的同名 JSON（含子目录），只添加缺少的字段；已有的值（包括 `null`）、其他内容和 `updated_at` 都不变。补完不用重启后端。
- 写入前会把要改的原文件打包成 `logs/json-backup_<目录名>_<时间>.zip`。恢复时运行 `python -m zipfile -e logs/<备份文件> /标注数据目录`；补全之后又保存过的标注也会退回旧内容。
- `device_model` 默认是 `null`（“未指定”），补上后导出训练数据时仍默认跳过这些图片。某个目录确定都是同一型号时，先把 `defaults.device_model` 改成该型号，只对这个目录运行，再改回来。顺序不能反：已经补成 `null` 的，再次运行不会改。
- 食物、容器、附件的“无”表示确认没有。预览中出现 `food_name`、`container_type` 或 `accessory_type` 时，先确认图片里确实没有；只想补某几个字段时用 `--field device_model`（可重复）。
- 尽量在没有人标注时运行。别人正在编辑的图片被补全后，对方保存时会提示“保存冲突”，需要切换图片后重新进入。

## 导出 dinov3_machine 训练数据

`scripts/export_dinov3_dataset.py` 把已保存的标注转换成 dinov3_machine 的训练数据：生成 `<输出根目录>/<YYYYMMDD>/{train,val,test}`，每张图片旁边一个同名 JSON（dinov3_machine 的规范格式），另附 `split_summary.json` 和 `conversion_report.json`（跳过的样本、原因及警告）。源目录只读，同日重复导出会另建目录。在仓库根目录、已按 `requirements.txt` 安装依赖的 Python 环境中运行；示例假定 `dinov3_machine` 与本仓库在同一级目录。先预览，确认后再导出：

```bash
# 1. 预览：不写训练数据，日志存到 logs/export.log，终端只留进度条
mkdir -p logs
python scripts/export_dinov3_dataset.py \
  --src /标注数据目录 \
  --dst ../dinov3_machine/data/01-train_data \
  --device-profile ../dinov3_machine/configs/device_profile.json \
  --dry-run > logs/export.log

# 2. 看末尾的汇总，再按目录统计因没填型号而跳过的图片
tail -n 25 logs/export.log
grep '^\[跳过\].*型号未指定' logs/export.log | cut -d/ -f1,2 | sort | uniq -c

# 3. 没有问题，去掉 --dry-run 再运行一次，正式导出
```

运行时显示各阶段的进度条，并逐张打印跳过和警告的原因，最后汇总。进度条写到标准错误，日志写到标准输出，不加 `> logs/export.log` 时都显示在终端。

正式导出前核对：

- **型号只看 JSON 里的 `device_model`，不看文件夹名。** 放在某个型号的文件夹里、但没填型号的图片同样会跳过。
- **非一体机（“无”）不能是 0 张。** 训练集全是一体机内部的图片时，模型学不会判断“不是一体机”，训练只警告、不报错。非一体机图片没填型号时，用下面的 `--non-oven-dir` 按目录补充；目录里混有其他厂商的一体机时，先在标注台标成“未知”，否则会被当成非一体机。
- **各型号的张数。** 训练时各内腔组被抽到的概率相等，图片很少的型号会反复使用同几张图，容易过拟合，指标也不可靠。
- **“设备型号不在型号配置表中”。** 该型号在 `labels.json` 中有、在 `--device-profile` 中没有，它的图片会全部跳过，先补上型号配置。
- 图片和 JSON 要在同一个文件夹且同名；JSON 中的 `image_root` 与实际路径不一致没有影响。

导出完成后会打印输出目录，把它写入 dinov3_machine 配置的 `data.root`，再做预检和训练，步骤见该仓库 README 的“从标注到部署”。

转换规则：

- 设备型号：具体型号为一体机样本；“未知”为外部设备内腔（`device_model="未知"`，不参与型号与层位训练）；“无”为非一体机样本；“未指定”默认跳过并列入报告。
- 没有“未知”“无”可选时标注的旧数据，可按目录补充型号为空的图片：非一体机所在目录用 `--non-oven-dir`，外部厂商设备用 `--external-dir`（均可重复）；确认全部是非一体机时可用 `--unspecified non_oven`。目录规则只作用于型号为空的图片，标注里已选的值优先。
- 附件“遮挡”原样导出，可以和看得清的附件同时出现；训练时只监督列出的附件（含“遮挡”），未列出的不参与。层位只识别最上层：多选时取最大的层号（`0` 为底板层）。
- 层位指附件所在的层，没有附件时为“无”。转轴烤叉、旋转烤串只看是否出现，判定层位时不算附件：只有它们时层位为“无”，和其他附件同时出现时按其他附件判定。附件为“无”（或只有转轴烤叉、旋转烤串）却选了层位、附件看得见却没选层位的图片照常导出，但会按类别打印警告，并逐张记在 `conversion_report.json`，便于回到标注台核对。
- 层位与型号不匹配的样本默认跳过（`--rack-mismatch unlabel` 改为保留样本、层位不参与训练）；未标注、JSON 无法通过校验、图片损坏或格式不受训练端支持的样本也会跳过，均记在 `conversion_report.json`。
- 按型号分层划分（默认 8:1:1，`--val-ratio`、`--test-ratio`、`--seed` 可调），内容相同的图片绑定到同一划分。`--dry-run` 只统计、不写文件。

## Linux 服务器注意事项

- 前端构建后的脚本和样式文件名带内容哈希；HTML 入口（`/`、`/shooting-plan`）以及未带哈希的 `/static/` 页面以 `Cache-Control: no-store` 下发，不缓存。带哈希的 `/static/assets/` 则可长期缓存。更新程序、重新构建并重启服务后，浏览器会取得新的 HTML 并加载对应的新资源，无需再强制刷新。
- 启动后端时通过 `scripts/backend.sh start /绝对数据路径` 或 `LABEL_DATA_DIR` 指定初始目录；启动后可以在网页中继续切换。
- 页面中的“切换文件夹”使用网页内的服务器目录浏览器：单击选择、双击进入，也可在地址栏填写服务器绝对路径（Linux 如 `/data/label`，Windows 如 `D:\label`）。无需图形桌面，并受 `LABEL_ALLOWED_DATA_ROOTS` 限制；未配置时只允许初始数据目录，不会浏览整个服务器。
- 新图片写入完成后会自动出现在列表中；`watchdog` 不可用或网络文件系统漏报事件时，服务仍会周期扫描校准。右上角“属性统计”只汇总已经保存且格式有效的 JSON，当前未保存表单和异常 JSON 不计入属性分布。
- 保存 JSON 时使用同目录原子替换；覆盖已有 JSON 会保留其权限位，新建 JSON 遵循服务进程的 `umask`，便于共享组数据集继续协作。
- 此工具本身不提供登录鉴权。前端和后端默认都只监听本机回环地址。若自行改为对外监听，必须通过云安全组和系统防火墙限制允许访问的来源 IP，不能向整个公网开放。
- `image_root` 只记录保存时图片所在目录，不用于定位图片，所以历史 JSON 中保留 Windows 路径也不影响读取。
- 层位应与设备型号匹配：`C9277A` 和 `C87-i7Pro` 可选 `0`（底板层）及 `1`–`5`；`CQ09-i9` 可选 `0` 及 `1`–`3`；`CT7A-C2U` 可选 `0` 及 `1`、`2`。设备型号为“未指定”“未知”或“无”时，层位应选“无”。当前页面不会自动拦截不匹配组合，保存前需人工确认，否则后续训练数据生成会跳过该标注。

## 当前标注数据

生成本工具包时，项目的 `00-dataset` 中共有 4554 组已配对的图片和 JSON，且全部可被当前标注工具读取。数据量约 1.15 GB，未重复复制进本工具包。需要继续修改这批标注时，可将整个 `00-dataset` 复制或挂载到本机，然后把它作为启动参数：

```bash
scripts/backend.sh start /data/06-多属性/00-dataset
```
