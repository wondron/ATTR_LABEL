# Linux 多属性图像标注工具

本目录是从当前标注工具生成的 Linux 独立运行包，供后续人工标注使用。工具会递归读取数据目录中的图片，并在图片旁保存同名 UTF-8 JSON 标注文件。页面会实时发现新增、修改、移动和删除的图片，也可查看当前目录中 11 个属性的标注分布。

人工标注与复核请参阅[《食物图像多属性标注规范》](docs/标注规范.md)，包含字段规则、会话确认的特殊情况、图例及检查清单。

## 环境要求

- Linux
- Python 3.10 或更高版本（推荐 Python 3.11）
- Node.js 22 或更高版本（用于构建前端；可装进现有 Conda 环境）
- 浏览器

## 安装

项目目录由启动脚本根据自身位置自动识别，不需要写进服务器配置。首次安装执行：

```bash
cd /项目实际路径/label_mulAtti
chmod +x start.sh restart.sh build_frontend.sh
cp -n .env.example .env

# 编辑 .env 后，使用其中配置的 Conda 环境安装依赖
set -a
source ./.env
set +a
if [[ -n "$CONDA_ENV_NAME" ]]; then
  "$CONDA_BASE_DIR/bin/conda" run -n "$CONDA_ENV_NAME" \
    python -m pip install -r requirements.txt
else
  python3 -m pip install -r requirements.txt
fi

# 构建前端（产物输出到 annotation_app/static/，不提交到 git）
./build_frontend.sh
```

推荐把 Node 装进现有 Conda 环境，不需要 root：`conda install -n <环境名> -c conda-forge "nodejs>=22"`。也可以使用系统包或 nvm，再在 `.env` 中设置 `NODE_BIN_DIR`。若 npm 官方源访问慢或不通，可在 `.env` 中加一行 `npm_config_registry=https://registry.npmmirror.com`。服务器无法安装 Node 时，可在开发机检出同一提交后运行 `cd frontend && npm ci && npm run build`，再把整个 `annotation_app/static/` 复制到服务器的同一位置。

`start.sh` 和 `restart.sh` 都会读取项目根目录的 `.env`，并使用配置的 Conda 环境。`restart.sh` 通过 `nohup` 在后台运行服务，SSH 断开后进程仍会继续运行。启动前会检查前端构建；尚未构建或与当前代码不一致时打印警告，服务仍会照常启动。

复制或挂载数据后，可以先做只读检查：

```bash
python3 verify_package.py /data/label-data
```

## 推荐部署方案

由于标注数据目录会经常变化，推荐使用：

```text
nohup 后台进程 → 固定入口 current_label_data → 当前实际数据目录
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

`.env` 不提交到 Git。每台服务器从模板复制一份后修改：

```bash
cp -n .env.example .env
```

然后编辑 `.env`，例如：

```dotenv
CONDA_BASE_DIR=/root/miniconda3
CONDA_ENV_NAME=wondron
LABEL_DATA_DIR=/实际项目路径/label_mulAtti/current_label_data
LABEL_ALLOWED_DATA_ROOTS=/允许浏览的数据根目录
LABEL_HOST=0.0.0.0
LABEL_PORT=8577
```

第一个启动参数可临时覆盖数据目录，例如 `./restart.sh /本次使用的数据目录`。需要使用其他配置文件时可设置 `ENV_FILE=/其他路径/.env`。`.env` 会被 Bash `source`，只写简单的 `KEY=value`，路径含空格时加双引号，不要在其中执行命令。

`LABEL_ALLOWED_DATA_ROOTS` 限制网页只能切换到该目录及其子目录，不要设置成 `/`。多个数据根目录使用英文冒号分隔，例如 `/data/label-tasks:/mnt/label-archive`。修改配置后重新执行 `./restart.sh` 即可生效。Conda 环境名配置为空时，脚本改用 `PATH` 中的 `python3`；也可以用 `PYTHON_BIN` 直接指定虚拟环境或系统 Python。

### 3. 使用 nohup 启动或重启

部署时先拉取代码并构建前端，再使用包内的 `restart.sh` 停止旧进程并通过 `nohup` 后台启动：

```bash
cd /项目实际路径/label_mulAtti
git pull
./build_frontend.sh
./restart.sh
```

也可以直接指定本次使用的数据目录：

```bash
./restart.sh /实际/标注数据目录
```

脚本把 PID 写入 `annotation.pid`，日志写入 `annotation.log`，并检查 `/api/v1/health`。服务开始监听后会在后台建立图片路径索引，健康响应中的 `initial_scan_complete` 表示这次初始扫描是否完成；该值为 `false` 时接口已经可用，扫描完成后列表会自动刷新。启动和切换文件夹时只扫描图片路径及文件元数据，标注筛选与统计仍读取同名 JSON；点击图片后才读取并校验该图片的内容。尚未写完或损坏的图片也会列出路径，预览时会提示重试。左上角仅显示目录末尾三级，悬停可查看完整路径。

健康接口在数据目录不存在、不可读、不可写或不可进入时返回 HTTP `503` 和 `status: "degraded"`。`restart.sh` 的等待时间是真实墙钟时间，超时时会直接显示最后一次 `curl` 错误和最近 40 行服务日志。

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

网页切换不会修改 `current_label_data` 软链接或 `.env`，所以新浏览器会话或服务重启后会回到配置的初始目录。需要让新目录长期作为默认值时，请使用下面的命令行方式更新软链接。

也可以在服务器命令行更新软链接并重启服务：

```bash
PROJECT_DIR=/项目实际路径/label_mulAtti
NEW_DATA_DIR=/新的/标注数据目录

# 确认新目录存在且当前用户可以读写
test -d "$NEW_DATA_DIR"
test -r "$NEW_DATA_DIR"
test -w "$NEW_DATA_DIR"

# 更新固定入口，然后重启服务
ln -sfnT "$NEW_DATA_DIR" "$PROJECT_DIR/current_label_data"
readlink -f "$PROJECT_DIR/current_label_data"
"$PROJECT_DIR/restart.sh"

# 确认服务和实际数据目录
ps -fp "$(cat "$PROJECT_DIR/annotation.pid")"
curl -fsS http://127.0.0.1:8577/api/v1/config | python3 -m json.tool
```

重启后，浏览器刷新页面即可载入新目录。不要在有人尚未保存标注时切换目录。

如果所有标注数据都位于同一个规模不大的公共父目录下，也可以直接把软链接指向这个父目录。工具会递归读取其子目录，这样新增子目录后通常只需刷新浏览器，不必切换服务；但父目录图片很多时，首次扫描和页面加载会变慢。

### 5. 访问方式

服务默认监听 `0.0.0.0:8577`。多台电脑可以直接在浏览器中访问：

```text
http://<服务器IP>:<LABEL_PORT>/
```

服务器安全组和防火墙需要放行 TCP 8577。建议仅允许需要使用标注工具的固定公网 IP 或可信内网网段访问。

确认 `.env` 中包含正确的监听配置：

```text
LABEL_HOST=0.0.0.0
LABEL_PORT=8577
```

配置修改后重新执行启动脚本：

```bash
./restart.sh
```

此工具没有登录鉴权。不要向整个公网（`0.0.0.0/0`）放行 8577，否则任何能连接该端口的人都可能浏览或修改标注数据。

## 启动

把待标注图片放入任意目录。已有标注时，把 JSON 与对应图片放在同一目录，并保持文件名主体一致：

```text
/data/label-data/
├── 子目录/
│   ├── food_001.jpg
│   └── food_001.json
└── food_002.png
```

指定该目录启动：

```bash
LABEL_HOST=0.0.0.0 LABEL_PORT=8577 ./start.sh /data/label-data
```

没有传数据目录时，默认使用本工具包中的空目录 `10-temp_label`：

```bash
./start.sh
```

浏览器访问：

```text
http://<服务器IP>:<LABEL_PORT>/
```

从其他电脑访问时使用同一地址。若无法连接，请确认云服务器安全组和系统防火墙已对这些电脑的来源 IP 放行 TCP 8577。

`.env` 配置项与额外环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ENV_FILE` | `.env` | 可指定其他 `.env` 文件 |
| `CONDA_BASE_DIR` | `/root/miniconda3` | Conda 安装目录 |
| `CONDA_ENV_NAME` | `wondron` | Conda 环境名；配置为空时使用 `PATH` 中的 `python3` |
| `PYTHON_BIN` | 由 Conda 配置解析 | 直接指定 Python 时优先于 Conda 配置 |
| `NODE_BIN_DIR` | 空（使用 PATH 或 Conda 环境中的 node） | 可选，指定 Node 可执行文件所在目录，供 `./build_frontend.sh` 使用 |
| `LABEL_DATA_DIR` | `10-temp_label` | 未传第一个参数时使用的数据目录 |
| `LABEL_HOST` | `0.0.0.0` | 监听所有服务器网卡，供其他电脑连接 |
| `LABEL_PORT` | `8577` | 服务端口 |
| `LABEL_ALLOWED_DATA_ROOTS` | 空（仅初始目录） | 网页允许切换的数据根目录；多个路径用 `:` 分隔。不要设置为 `/` |
| `LABEL_WATCH_INTERVAL` | `2` | 目录校准间隔（秒），即新照片最迟出现在列表中的大致延迟；调小会增加 CPU 占用 |
| `WAIT_SECONDS` | `20` | `restart.sh` 等待健康接口的最长秒数 |
| `STOP_WAIT_SECONDS` | `20` | 重启时等待旧进程正常退出的秒数，超时后核对身份并强制停止 |

也可以绕过启动脚本直接运行：

```bash
python3 run_annotation_ui.py \
  --data-dir /data/label-data \
  --host 0.0.0.0 \
  --port 8577 \
  --no-browser
```

## nohup 进程管理

启动或重启统一执行：

```bash
cd /项目实际路径/label_mulAtti
./restart.sh
```

`restart.sh` 会安全核对 `annotation.pid` 指向的进程，停止旧实例，再使用 `nohup` 启动新实例。退出当前 SSH 或终端后服务仍会继续运行；但服务器重启或进程异常退出后，`nohup` 不会自动恢复。

重启时先发送 `SIGTERM`，默认等待 20 秒（可在 `.env` 中设置 `STOP_WAIT_SECONDS`），超时后重新核对脚本路径和进程启动时间，再向同一个旧实例发送 `SIGKILL`，最多再等 5 秒。强制停止会中断正在处理的请求，重启前请保存标注并等下载完成。僵尸进程（状态 `Z`）已退出，不会因 `/proc/PID` 仍存在而阻止重启；真正无法退出时，脚本会保留 PID 文件并显示进程状态及最近日志。

服务关闭时会主动结束网页的 SSE 实时更新连接，并为其他 HTTP 请求设置 5 秒的退出宽限。旧版本可能在端口已释放后仍等待 SSE 连接，因此 `lsof -i:8577` 没有输出也不代表 Python 进程已退出。遇到旧版本的“10 秒内没有退出”时，可查看 `ps -o pid,ppid,stat,wchan:32,args -p "$(cat annotation.pid)"` 和 `tail -n 40 annotation.log`；日志中的 `Waiting for connections to close` 表示仍在等待连接结束。更新重启脚本及服务代码后，直接再执行 `bash restart.sh` 即可停止卡住的旧实例并启动修复后的服务。

查看进程、健康状态和实时日志：

```bash
ps -fp "$(cat annotation.pid)"
curl -fsS http://127.0.0.1:8577/api/v1/health
tail -f annotation.log
```

停止服务：

```bash
PID="$(cat annotation.pid)"
ps -fp "$PID"
kill "$PID"
rm -f annotation.pid
```

若端口仍被其他进程占用，可检查：

```bash
ss -ltnp | grep ':8577'
```

启动后可在服务器上检查健康状态：

```bash
curl -fsS http://127.0.0.1:8577/api/v1/health
```

## 数据筛查

点击左侧“数据筛查”，在弹窗中设置 11 项属性的筛选条件，再点击“应用筛选”。默认每项为“不限”；可选择“默认值”或填写指定值，食物名称和菜谱名称还支持“包含关键词”。数值按相等匹配，多选属性命中任一勾选值即可，不同属性需同时满足。条件可与文件名搜索、标注状态筛选叠加。

食物名称、菜谱名称和设备型号还可选择 **已填写（非空且非“无”）**，无需指定具体值：去除首尾空白后，值不为空且不为“无”即匹配；空值（`null`）不匹配。多项同时启用时，对应属性都必须已填写。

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
./restart.sh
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

设备型号可选值为 `C9277A`、`CQ09-i9`、`C87-i7Pro`、`DB677`。工具兼容读取历史标注；在 Linux 上重新保存后，`image_root` 会自动写成图片所在的实际 Linux 目录。

## Linux 服务器注意事项

- 前端构建后的脚本和样式文件名带内容哈希；HTML 入口（`/`、`/shooting-plan`）以及未带哈希的 `/static/` 页面以 `Cache-Control: no-store` 下发，不缓存。带哈希的 `/static/assets/` 则可长期缓存。更新程序、重新构建并重启服务后，浏览器会取得新的 HTML 并加载对应的新资源，无需再强制刷新。
- 首次启动时通过 `./start.sh /绝对数据路径`、`LABEL_DATA_DIR` 或 `--data-dir` 指定初始目录；启动后可以在网页中继续切换。
- 页面中的“切换文件夹”使用网页内的服务器目录浏览器：单击选择、双击进入，也可在地址栏填写服务器绝对路径。无需 Linux 图形桌面，并受 `LABEL_ALLOWED_DATA_ROOTS` 限制；未配置时只允许初始数据目录，不会浏览整个服务器。
- 新图片写入完成后会自动出现在列表中；`watchdog` 不可用或网络文件系统漏报事件时，服务仍会周期扫描校准。右上角“属性统计”只汇总已经保存且格式有效的 JSON，当前未保存表单和异常 JSON 不计入属性分布。
- 保存 JSON 时使用同目录原子替换；覆盖已有 JSON 会保留其权限位，新建 JSON 遵循服务进程的 `umask`，便于共享组数据集继续协作。
- 此工具本身不提供登录鉴权。当前配置监听 `0.0.0.0:8577` 供多台电脑连接，必须通过云安全组和系统防火墙限制允许访问的来源 IP，不能向整个公网开放。
- `image_root` 只记录保存时图片所在目录，不用于定位图片，所以历史 JSON 中保留 Windows 路径也不影响读取。
- 层位应与设备型号匹配：`C9277A` 和 `C87-i7Pro` 可选 `0`（底板层）及 `1`–`5`；`CQ09-i9` 可选 `0` 及 `1`–`3`；`DB677` 只能选 `1`、`2`。设备型号为空时，层位应选“无”。当前页面不会自动拦截不匹配组合，保存前需人工确认，否则后续训练数据生成会跳过该标注。

## 当前标注数据

生成本工具包时，项目的 `00-dataset` 中共有 4554 组已配对的图片和 JSON，且全部可被当前标注工具读取。数据量约 1.15 GB，未重复复制进本工具包。需要继续修改这批标注时，可将整个 `00-dataset` 复制或挂载到 Linux，然后把它作为启动参数：

```bash
./start.sh /data/06-多属性/00-dataset
```
