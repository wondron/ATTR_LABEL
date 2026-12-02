# Linux 多属性图像标注工具

本目录是从当前标注工具生成的 Linux 独立运行包，供后续人工标注使用。工具会递归读取数据目录中的图片，并在图片旁保存同名 UTF-8 JSON 标注文件。页面会实时发现新增、修改、移动和删除的图片，也可查看当前目录中 11 个属性的标注分布。

人工标注与复核请参阅[《食物图像多属性标注规范》](docs/标注规范.md)，包含字段规则、会话确认的特殊情况、图例及检查清单。

## 环境要求

- Linux
- Python 3.10 或更高版本（推荐 Python 3.11）
- Node.js 22 或更高版本（用于 `cd frontend && npm run dev`，以及可选的前端构建；可装进现有 Conda 环境）
- 浏览器

## 安装

项目目录由启动脚本根据自身位置自动识别，不需要写进服务器配置。首次安装执行：

```bash
cd /项目实际路径/label_mulAtti
chmod +x build_frontend.sh
cp -n config/config.example.yaml config/config.yaml

# 编辑 config/config.yaml，按需填写本机数据目录等。不要提交 config/config.yaml。
# Python 默认使用当前环境，一般不必再配 CONDA_*。
# 使用该文件中计划使用的同一套 Python 安装依赖，例如：
#   conda run -n <环境名> python -m pip install -r requirements.txt
python3 -m pip install -r requirements.txt

# 安装前端依赖（日常启动不要求先构建静态产物）
cd frontend
npm ci
```

推荐把 Node 装进现有 Conda 环境，不需要 root：`conda install -n <环境名> -c conda-forge "nodejs>=22"`。也可以使用系统包或 nvm，再在 `config/config.yaml` 或进程环境中设置 `NODE_BIN_DIR`。若 npm 官方源访问慢或不通，可在 `config/config.yaml` 或进程环境中加一行 `npm_config_registry: https://registry.npmmirror.com`。`./build_frontend.sh` 与 `npm run dev` 使用相同的配置加载顺序：非空 `ENV_FILE`（必须是可读 YAML，否则以退出码 2 报错，不回退），否则只加载 `config/config.yaml`，都没有则使用代码缺省；不再读取仓库根目录 `.env`。若仍需生成静态产物（输出到 `backend/static/`，不提交到 git），可在仓库根目录运行 `./build_frontend.sh`，或在开发机执行 `cd frontend && npm ci && npm run build` 后再把整个 `backend/static/` 复制到目标机器的同一位置。

`cd frontend && npm run dev` 会按以下顺序只加载一份配置（不合并多文件）：非空 `ENV_FILE`（指向 YAML 文件，必须存在且可读，否则以退出码 2 报错，不回退）；否则只加载 `config/config.yaml`；都没有则使用代码缺省。请把常用配置写在 `config/config.yaml`。`config/config.example.yaml` 只是模板，运行时不会读取。不会读取仓库根目录 `.env` 或任何 `.env` 作为默认配置。Windows 与 Linux 都使用同一条命令。配置文件使用扁平的 `KEY: value` YAML，可用 `#` 写注释；路径含空格时加双引号。不要把配置文件当作可执行脚本 `source`。已存在的非空环境变量优先于文件中的同名项；空字符串视为未设置。改完配置后须先结束当前 `npm run dev`（Ctrl+C）再启动，不会热加载。

复制或挂载数据后，可以先做只读检查：

```bash
python3 verify_package.py /data/label-data
```

## 推荐部署方案

由于标注数据目录会经常变化，推荐使用：

```text
npm run dev（Vite 5173 + FastAPI 8577） → 固定入口 current_label_data → 当前实际数据目录
```

推荐把服务配置为读取项目下的 `current_label_data` 软链接。软件也提供网页文件夹选择器，可以像 Windows 资源管理器一样逐层点击 Linux 服务器上的目录，适合日常频繁更换标注位置，不依赖 Linux 服务器的图形桌面。外部程序向当前目录写入新图片后，页面通常会自动更新；即使文件系统监听不可用，也会通过周期校准补齐变化。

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

可用 `LABEL_DATA_DIR` 指定初始数据目录，或在启动时写入 `cd frontend && npm run dev -- /本次使用的数据目录`。需要临时改用另一份文件时可设置 `ENV_FILE=/其他路径/config.yaml`（或相对仓库根的路径），该文件必须是可读的 YAML。已存在的非空环境变量优先于配置文件中的同名项。

`LABEL_ALLOWED_DATA_ROOTS` 限制网页只能切换到该目录及其子目录，不要设置成 `/`。多个数据根目录使用当前平台的路径分隔符（Python 的 `os.pathsep`）：Linux 用冒号 `:`，例如 `/data/label-tasks:/mnt/label-archive`；Windows 用分号 `;`，例如 `D:\label-tasks;E:\label-archive`。修改配置后请先结束当前的 `npm run dev`（Ctrl+C），再重新执行 `cd frontend && npm run dev`。Python 默认使用当前环境：Windows 使用 `PATH` 中的 `python`，其他系统使用 `python3`。不必先填写 `CONDA_*` 才能启动。也可用 `PYTHON_BIN` 直接指定解释器；`CONDA_BASE_DIR` / `CONDA_ENV_NAME` 仅在显式配置时才会用于解析，模板默认不启用。

### 3. 启动服务

部署时先拉取代码并安装前端依赖，再在 `frontend/` 目录启动开发和后端服务：

```bash
cd /项目实际路径/label_mulAtti
git pull
cd frontend
npm ci
npm run dev
```

也可以直接指定本次使用的数据目录：

```bash
cd frontend
npm run dev -- /实际/标注数据目录
```

浏览器打开 `http://127.0.0.1:5173/` 即可标注。该命令会同时启动 Vite（5173）和 FastAPI（默认 `127.0.0.1:8577`），页面里的 `/api` 请求由 Vite 代理到后端。不要再运行已删除的 `start.sh` 或 `restart.sh`。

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

弹窗也保留了“地址”输入栏；已知服务器绝对路径时，可直接输入 `/data/label-tasks/task-20260813` 并点击“转到”。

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

# 更新固定入口，然后重新执行 npm run dev
ln -sfnT "$NEW_DATA_DIR" "$PROJECT_DIR/current_label_data"
readlink -f "$PROJECT_DIR/current_label_data"
# 若服务已在运行，先在该终端按 Ctrl+C 结束，再启动：
cd "$PROJECT_DIR/frontend"
npm run dev

# 确认服务和实际数据目录
curl -fsS http://127.0.0.1:8577/api/v1/config | python3 -m json.tool
```

重启后，浏览器刷新页面即可载入新目录。不要在有人尚未保存标注时切换目录。

如果所有标注数据都位于同一个规模不大的公共父目录下，也可以直接把软链接指向这个父目录。工具会递归读取其子目录，这样新增子目录后通常只需刷新浏览器，不必切换服务；但父目录图片很多时，首次扫描和页面加载会变慢。

### 5. 访问方式

日常启动后，请在运行 `npm run dev` 的那台机器上用浏览器打开：

```text
http://127.0.0.1:5173/
```

Vite 默认只监听本机 `127.0.0.1:5173`，后端默认是 `127.0.0.1:8577`。`npm run dev` 会把 Vite 的 `/api` 代理目标设为后端实际监听的地址和端口，修改 `LABEL_HOST`、`LABEL_PORT` 后无需再改 `frontend/vite.config.ts`；监听 `0.0.0.0` 时代理连接本机 `127.0.0.1`。

确认 `config/config.yaml` 中包含与此一致的监听配置（若未设置，`npm run dev` 也使用这些运行时缺省）：

```yaml
LABEL_HOST: 127.0.0.1
LABEL_PORT: 8577
```

配置修改后，先用 Ctrl+C 结束当前进程，再执行 `cd frontend && npm run dev`。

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

指定该目录启动（在仓库根目录设置环境变量，或把路径写在命令后面）：

```bash
cd frontend
LABEL_DATA_DIR=/data/label-data npm run dev
```

或：

```bash
cd frontend
npm run dev -- /data/label-data
```

没有传数据目录时，默认使用本工具包中的空目录 `10-temp_label`（运行时缺省），或已加载的配置文件中的 `LABEL_DATA_DIR`：

```bash
cd frontend
npm run dev
```

浏览器访问：

```text
http://127.0.0.1:5173/
```

Windows 与 Linux 都使用同一条 `cd frontend && npm run dev` 命令。请在运行该命令的机器上打开 5173 端口。

`config/config.yaml` 配置项与额外环境变量。下表「运行时缺省」是文件与进程环境都未设置时的代码缺省。Python 默认使用当前环境，模板不再填写 Conda 安装路径或环境名。

| 变量 | 运行时缺省 | 说明 |
| --- | --- | --- |
| `ENV_FILE` | 未设置时仅尝试 `config/config.yaml`，没有则走代码缺省 | 显式指定要加载的 YAML 配置文件（相对路径相对仓库根）。非空时只加载该文件，不存在或不可读则以退出码 2 报错，不回退 |
| `CONDA_BASE_DIR` | 空 | 完全可选的 Conda 安装目录。仅当显式设置了非空 `CONDA_ENV_NAME` 时才需要且必须非空；不是启动前必填项。模板默认不启用 |
| `CONDA_ENV_NAME` | 空；此时默认使用当前环境（Windows 为 `PATH` 中的 `python`，其他系统为 `python3`） | 完全可选的 Conda 环境名。未设置时不走 Conda 解析，不是启动前必填项。模板默认不启用 |
| `PYTHON_BIN` | 空，再走当前环境（Windows `python`，其他系统 `python3`） | 可选，直接指定 Python 解释器。若同时显式配置了 `CONDA_*`，`PYTHON_BIN` 仍优先 |
| `NODE_BIN_DIR` | 空（使用 PATH 或已配置 Conda 环境中的 node） | 可选，指定 Node 可执行文件所在目录。`npm run dev` 与 `./build_frontend.sh` 都从 YAML 或进程环境读取 |
| `LABEL_DATA_DIR` | `10-temp_label` | 未向 `npm run dev` 传入数据目录参数时使用的目录 |
| `LABEL_HOST` | `127.0.0.1` | FastAPI 监听地址；`npm run dev` 与直接运行 `python -m backend` 使用同一缺省，并读取同一套 YAML；开发启动默认本机回环，以配合 Vite 代理 |
| `LABEL_PORT` | `8577` | FastAPI 端口；`npm run dev` 会让 Vite 的 `/api` 代理跟随该端口（直接运行 `vite` 时也按此变量回退） |
| `LABEL_ALLOWED_DATA_ROOTS` | 空（仅允许初始数据目录） | 网页允许切换的数据根目录；多个路径用当前平台的 `os.pathsep` 分隔（Linux `:`，Windows `;`）。不要设置为 `/` |
| `LABEL_WATCH_INTERVAL` | `2` | 目录校准间隔（秒），即新照片最迟出现在列表中的大致延迟；调小会增加 CPU 占用 |

后端官方入口是仓库根目录下的 `python -m backend`，由 `npm run dev` 调用，不要把后端逻辑搬到 Node。如需单独调试后端（不启动 Vite，也没有 `/api` 代理），可以在仓库根运行：

```bash
python -m backend \
  --data-dir /data/label-data \
  --host 127.0.0.1 \
  --port 8577 \
  --no-browser
```

## 进程管理

启动或再次启动统一执行：

```bash
cd /项目实际路径/label_mulAtti/frontend
npm run dev
```

`npm run dev` 在前台同时运行 Vite 和 FastAPI。在该终端按 Ctrl+C 会结束这两个进程。退出当前 SSH 或关闭终端后，服务会停止。已删除 `start.sh`、`restart.sh` 以及 `annotation.pid` / `annotation.log` 的 nohup 托管流程；不要再查找或运行这些脚本。若需要在 SSH 断开后继续运行，请自行用 tmux、systemd 等托管上述命令。

服务关闭时会主动结束网页的 SSE 实时更新连接，并为其他 HTTP 请求设置 5 秒的退出宽限。

启动后可检查后端健康状态：

```bash
curl -fsS http://127.0.0.1:8577/api/v1/health
```

若端口仍被其他进程占用，可检查：

```bash
ss -ltnp | grep -E ':5173|:8577'
```

## 数据筛查

点击左侧“数据筛查”，在弹窗中设置 11 项属性的筛选条件，再点击“应用筛选”。默认每项为“不限”；可选择“默认值”或填写指定值，食物名称和菜谱名称还支持“包含关键词”。数值按相等匹配，多选属性命中任一勾选值即可，不同属性需同时满足。条件可与文件名搜索、标注状态筛选叠加。

食物名称、菜谱名称和设备型号还可选择 **已填写（非空且非“无”）**，无需指定具体值：去除首尾空白后，值不为空且不为“无”即匹配；空值（`null`）不匹配。多项同时启用时，对应属性都必须已填写。

层位还可选择 **多层（勾选两层及以上）** 或 **单层（只勾一层）**，不用勾选具体层号，便于集中复核多层摆放的标注（训练只使用最上层）。按勾选的不同层数判断，“无”不计；未标注的图像按默认值“无”处理，两种都不匹配。

筛选使用已保存的标注。没有 JSON 的图像以及缺失的属性按默认值匹配：食物名称、菜谱名称为“无”，容器类型、附件类型、层位为 `["无"]`，数量、重量、型号和尺寸为未指定（`null`）。异常 JSON 不参与属性匹配，可通过“仅异常”状态单独查看。

列表和翻页只使用匹配结果。保存或实时更新后，若当前图像不再匹配且没有未保存修改，会自动选择剩余结果；没有结果时清空预览。未保存修改仍受保护，应用条件需要切换图像时会先提醒确认。

“重置条件”清空弹窗中的设置，点击“应用筛选”后生效；“取消”保留原筛选。左侧“清除”可直接清除属性条件，切换文件夹时也会重置条件。筛查不更改标注文件，下载仍针对当前文件夹的全部有效标注。

“属性统计”以当前列表的筛选结果为范围，同时应用文件名搜索、标注状态和已应用的数据筛查条件。统计总数、有效覆盖率和属性分布都按这一范围计算；属性分布仅汇总其中已保存且有效的 JSON。未保存的修改不计入分布；筛选无结果时显示空统计。统计弹窗打开期间，列表发生更新会重新汇总。

## 拍摄计划

点击标注台右上角的“拍摄计划”，或直接访问 `/shooting-plan`。计划页面会在新标签页打开，可先编排拍摄任务，再回到标注台工作。

所有食物共用一套条件：填写食物列表，勾选容器和配件，设置层位起止范围、分量规格数量及每种情况采集的张数。层位范围包含起止值，例如 1～3 表示分别在第 1、2、3 层拍摄；3 个分量规格显示“小、中、大”，其他规格数量按 1 至 N 编号。分量规格用于拍摄计划，与标注中的“食物尺寸”分别设置。

“每种食物目标张数”留空时保留全部组合；填写后，对每一种食物分别进行纯随机、无放回抽样。例如，鸡翅和土豆的目标均设为 100，最终各保留 100 张，合计 200 张。抽样按单张拍摄任务进行，因此各组合保留的张数可能不同，部分组合可能未被选中。目标不能超过单种食物的完整计划张数。

点击“生成计划”后预览结果，再下载 TXT。每行表示一种拍摄情况及其最终张数，按“名称 → 容器 → 配件 → 层位 → 分量规格”排序。下载使用当前已生成的结果，不会再次抽样；修改条件后需重新生成。拍摄计划不读取或修改图片和标注文件。

## 下载与删除

- 顶栏“下载已标注数据”将当前文件夹及其子目录中的已保存原图和 `标注数据.xlsx` 打包为 `当前文件夹名称.zip`。Excel 每张图片一行，按照片文件名、食物名称、菜谱名称、食物数量、总重量（g）、主食材重量（g）、含水质量（g）、设备型号、容器类型、附件类型、层位、食物尺寸分列；多选值用“、”分隔，空值留空，子目录同名照片用相对路径区分。未保存的表单修改不计入导出。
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
cd frontend
npm run dev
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
    "food_count": 8,
    "quality": 663.7,
    "main_food_quality": null,
    "water_quality": null,
    "device_model": "C9277A",
    "container_type": ["无"],
    "accessory_type": ["烤盘"],
    "rack_level": ["5"],
    "food_size": 10
  }
}
```

`recipe_name` 表示菜谱名称，填写已确认的菜谱或成菜名称，为自由文本，默认值为“无”；未填写或旧标注缺少此字段时也使用“无”。界面中位于“食物数量”同一行的左侧；`food_name` 仍填写当前图片中可辨认的食物名称。

`main_food_quality` 表示主食材重量（g），位于总重量之后；`water_quality` 表示含水质量（g）。两者均支持整数或小数，保存为浮点数；未填写或旧标注缺少对应字段时默认为 `null`。

设备型号可选值为 `config/labels.json` 中配置的具体型号（当前为 `C9277A`、`CQ09-i9`、`C87-i7Pro`、`DB677`），以及 `"未知"`（其他厂商的一体机）和 `"无"`（不是一体机内部）；默认 `null` 表示“未指定”，即型号待核实。三者含义不同：导出训练数据时，“未知”参与是否一体机及食物、容器、附件训练，但不参与型号与层位；“无”是非一体机样本；“未指定”默认不导出。历史标注中的 `"未知型号"` 读取为 `"未知"`。工具兼容读取历史标注；在 Linux 上重新保存后，`image_root` 会自动写成图片所在的实际 Linux 目录。

## 标注选项配置

`config/labels.json` 定义具体型号、容器类别、附件类别和各字段默认值，修改后重启 `npm run dev` 生效；内容有误时服务启动会报出具体原因：

- `device_models`：每个型号写 `name`、`rack_count`（导轨层数）和 `floor_usable`（能否直接放底板）。层位选项按最大的 `rack_count` 自动生成，导出训练数据时也按这两项校验层位。
- `container_types`、`accessory_types`：容器、附件类别，顺序即界面中的顺序。
- `defaults`：新建标注时表单预填的值，例如整批都是同一型号时可把 `device_model` 设为该型号；不影响读取已有 JSON。
- 容器、附件、层位的“无”，附件的“遮挡”，以及型号的“未知”“无”由程序自动加入，不要写进列表。
- 新增型号后，还要在 dinov3_machine 的 `configs/device_profile.json` 中补充该型号；增删或调整容器、附件类别会改变训练的类别表，需要同步 dinov3_machine 配置中的 `labels` 并重新训练。

## 导出 dinov3_machine 训练数据

`scripts/export_dinov3_dataset.py` 把已保存的标注转换成 dinov3_machine 的训练数据：生成 `<输出根目录>/<YYYYMMDD>/{train,val,test}`，每张图片旁边一个同名 JSON（dinov3_machine 的规范格式），另附 `split_summary.json` 和 `conversion_report.json`（跳过的样本、原因及警告）。源目录只读，同日重复导出会另建目录。在仓库根目录、已按 `requirements.txt` 安装依赖的 Python 环境中运行：

```bash
python scripts/export_dinov3_dataset.py \
  --src /data/06-多属性/00-dataset \
  --dst ../dinov3_machine/data/01-train_data \
  --device-profile ../dinov3_machine/configs/device_profile.json
```

把打印的输出目录写入 dinov3_machine 配置的 `data.root`，先运行其 `script/02-checkTrainData.py` 预检，再开始训练。

- 设备型号：具体型号为一体机样本；“未知”为外部设备内腔（`device_model="未知"`，不参与型号与层位训练）；“无”为非一体机样本；“未指定”默认跳过并列入报告。
- 没有“未知”“无”可选时标注的旧数据，可按目录补充型号为空的图片：非一体机所在目录用 `--non-oven-dir`，外部厂商设备用 `--external-dir`（均可重复）；确认全部是非一体机时可用 `--unspecified non_oven`。目录规则只作用于型号为空的图片，标注里已选的值优先。
- 附件“遮挡”原样导出，训练时只监督“遮挡”，其他附件不参与。层位只识别最上层：多选时取最大的层号（`0` 为底板层）。
- 层位指附件所在的层，没有附件时为“无”。附件为“无”却选了层位、附件看得见却没选层位的图片照常导出，但会按类别打印警告，并逐张记在 `conversion_report.json`，便于回到标注台核对。
- 层位与型号不匹配的样本默认跳过（`--rack-mismatch unlabel` 改为保留样本、层位不参与训练）；未标注、JSON 无法通过校验、图片损坏或格式不受训练端支持的样本也会跳过，均记在 `conversion_report.json`。
- 按型号分层划分（默认 8:1:1，`--val-ratio`、`--test-ratio`、`--seed` 可调），内容相同的图片绑定到同一划分。`--dry-run` 只统计、不写文件。

## Linux 服务器注意事项

- 前端构建后的脚本和样式文件名带内容哈希；HTML 入口（`/`、`/shooting-plan`）以及未带哈希的 `/static/` 页面以 `Cache-Control: no-store` 下发，不缓存。带哈希的 `/static/assets/` 则可长期缓存。更新程序、重新构建并重启服务后，浏览器会取得新的 HTML 并加载对应的新资源，无需再强制刷新。
- 首次启动时通过 `cd frontend && npm run dev -- /绝对数据路径`、`LABEL_DATA_DIR` 指定初始目录；启动后可以在网页中继续切换。
- 页面中的“切换文件夹”使用网页内的服务器目录浏览器：单击选择、双击进入，也可在地址栏填写服务器绝对路径。无需 Linux 图形桌面，并受 `LABEL_ALLOWED_DATA_ROOTS` 限制；未配置时只允许初始数据目录，不会浏览整个服务器。
- 新图片写入完成后会自动出现在列表中；`watchdog` 不可用或网络文件系统漏报事件时，服务仍会周期扫描校准。右上角“属性统计”只汇总已经保存且格式有效的 JSON，当前未保存表单和异常 JSON 不计入属性分布。
- 保存 JSON 时使用同目录原子替换；覆盖已有 JSON 会保留其权限位，新建 JSON 遵循服务进程的 `umask`，便于共享组数据集继续协作。
- 此工具本身不提供登录鉴权。`npm run dev` 默认把 Vite 和 FastAPI 都绑定在本机回环地址。若自行改为对外监听，必须通过云安全组和系统防火墙限制允许访问的来源 IP，不能向整个公网开放。
- `image_root` 只记录保存时图片所在目录，不用于定位图片，所以历史 JSON 中保留 Windows 路径也不影响读取。
- 层位应与设备型号匹配：`C9277A` 和 `C87-i7Pro` 可选 `0`（底板层）及 `1`–`5`；`CQ09-i9` 可选 `0` 及 `1`–`3`；`DB677` 只能选 `1`、`2`。设备型号为“未指定”“未知”或“无”时，层位应选“无”。当前页面不会自动拦截不匹配组合，保存前需人工确认，否则后续训练数据生成会跳过该标注。

## 当前标注数据

生成本工具包时，项目的 `00-dataset` 中共有 4554 组已配对的图片和 JSON，且全部可被当前标注工具读取。数据量约 1.15 GB，未重复复制进本工具包。需要继续修改这批标注时，可将整个 `00-dataset` 复制或挂载到本机，然后把它作为启动参数：

```bash
cd frontend
npm run dev -- /data/06-多属性/00-dataset
```
