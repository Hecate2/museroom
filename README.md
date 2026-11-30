# 造家工坊

浏览器里的装修设计工具：画墙、识别户型、摆放家具、自定义墙面/门窗/家具颜色与局部板材，并在 3D 中查看。网页和户型图识别 API 由同一个 Python 服务提供，识别在本机完成，不上传图片。

## 1. 快速开始（推荐：一个服务搞定网页 + 识别）

需要 Python 3.10+（推荐 3.10–3.12；OpenCV 预编译包对 3.14 支持有限）。**户型图识别依赖另一个独立仓库 `fprec`，它不是本项目自带的。请先自行克隆**，建议放在与本项目同级的目录；也可以放到任意位置后用环境变量或启动参数指定。

```bash
# 1. 克隆本项目（若尚未克隆）
git clone git@github.com:Hecate2/museroom.git
cd museroom

# 2. 单独克隆识别器仓库（没有 SSH key 时改用 HTTPS 地址）
cd ..
git clone git@github.com:Hecate2/floor-plan.git
# 或：git clone https://github.com/Hecate2/floor-plan.git
cd museroom

# 3. 安装依赖并启动（网页与 /api/* 同源）
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
python3 server/app.py
```

识别器默认从项目同级目录 `../floor-plan` 读取。若放在别处：

```bash
export MUSEROOM_FPREC_ROOT=/path/to/floor-plan     # 方式一：环境变量
python3 server/app.py --fprec-root /path/to/floor-plan   # 方式二：启动参数
```

浏览器打开 <http://localhost:8765>。服务默认绑定 `127.0.0.1`，只在本机可访问。

常用参数：

```bash
python3 server/app.py --port 9000                  # 改端口
python3 server/app.py --host 0.0.0.0               # 允许局域网设备访问
python3 server/app.py --fprec-root /path/to/floor-plan
python3 server/app.py --venv-python /path/to/python
```

健康检查：<http://localhost:8765/api/health>。返回 `fprecAvailable: true` 才表示识别可用。

## 2. 只做设计（纯静态）

直接双击 `index.html` 即可使用全部编辑与 3D 功能；也可用任意静态服务器：

```bash
python3 -m http.server 8000   # 访问 http://localhost:8000
```

静态模式下若本机 8765 服务正在运行，识别仍可自动连接；否则识别按钮会提示启动服务。把本目录部署到 GitHub Pages / Nginx / OSS 等静态托管时，网页功能正常，但图片识别需要额外部署上面的 Python 服务（识别依赖本地 OpenCV，不能在纯静态托管里运行）。

## 3. 从户型图到完整设计的操作流程

1. 启动 `python3 server/app.py` 并打开 <http://localhost:8765>。
2. 点右上角 **识别户型图**，选择或拖入户型图图片（JPG / PNG / WebP，建议线条清晰、无明显透视）。
3. 点 **开始识别**。服务会识别墙体、门窗、房间，并按房间类型自动生成床、沙发、橱柜、卫浴等初始摆设。
4. 在 2D 画布上继续调整：
   - 工具条画墙、加门窗、识别房间、测量。
   - 从左侧把家具拖到房间；单击选中后可拖动、双击或按 `R` 旋转、`Delete` 删除。
   - 选中墙：改整面墙颜色、添加局部色板材、设置踢脚线；还可用「电器墙 / 整墙吊柜 / 插座排」一键密集布置。
   - 选中家具：改颜色、尺寸、旋转、离地高度；空调、电视、吊柜拖到墙边会自动贴墙。
   - 右侧主题区可一键换整套风格，或单独改主题色；手动指定的颜色不会被主题覆盖。
5. 在 2D 中选中一面墙，点顶部 **墙面设计** 进入墙面正视图：这里按真实比例显示整面墙、门窗、踢脚线、局部板材和挂墙家具。可切换「选择 / 调整」或「添加板材」工具：直接拖板材和四边改范围，拖挂墙物品改水平位置与离地高度，也可把左侧家具拖到墙面上挂墙。右侧属性面板可对选中的板材、门窗、家具精确输入数值和颜色。
6. 点 **3D 漫游** 查看真实门窗洞口、墙面局部色、踢脚线和高处柜体；可切换鸟瞰 / 俯视 / 正面，拖动家具，滚轮缩放。
7. 完成后点 **保存方案** 导出 JSON 备份；下次用 **打开** 恢复。

快捷键：`V` 选择、`W` 画墙、`D` 门、`F` 窗、`R` 房间（选中家具时旋转）、`M` 测量、`H` 平移、`Ctrl+Z/Y` 撤销重做、`Delete` 删除、`Esc` 取消选择。

### Loft / 多层户型

左侧「楼层 / 夹层」面板管理楼层：

- 下拉框切换当前层。**2D 平面图和墙面设计只显示、编辑当前层**的墙、门窗、房间和家具；**3D 漫游同时显示所有楼层**，按标高上下堆叠。
- 「＋ 新增」在最上层之上加一层；「复制本层」连同墙、门窗、房间、家具一起复制并顺延标高；「删除」移除当前层及其对象（至少保留一层）。
- 「标高 cm」「层高 cm」按厘米输入（如 280 cm = 2800 mm）。家具的「离地 mm」是相对**所在层地面**的高度，因此壁挂电视、吊柜放到第二层时会自动处于第二层标高上。
- 识别多楼层户型图时**所有楼层都会导入**，每层标高按「下层墙高 + 200 mm 楼板」累计，可在面板中改；跨层对象 ID 自动加层后缀，门窗不会挂到别层的墙上。
- 需要楼梯时，从「其他」分类拖入「loft 楼梯」（默认高 2800 mm），放在下层即可让顶部接到上层地面。

旧版方案（无楼层数据）打开后自动归到第一层（标高 0），显示和编辑方式不变。

## 4. 布置结果保存在哪里？

保存在**当前浏览器的 localStorage**（键名 `museroom.plan.v3`），编辑后自动保存，刷新页面会恢复。

- 不上传服务器，不同浏览器 / 设备之间不自动同步。
- `localhost:8765`、`localhost:8000` 和 `file://` 属于不同来源，各自有独立存储。
- 清理浏览器站点数据会丢失方案，重要方案请用 **保存方案** 导出 JSON 文件备份。

## 5. 3D 渲染效果是否完整？

已实现：按真实厚度挤出的墙体、门窗洞口与门扇/玻璃、墙面局部色板材、踢脚线、房间地面配色、按主题着色的程序化家具、高处挂墙家具、多层按标高堆叠、鸟瞰/俯视/正面视角、旋转缩放、点击选中与拖动家具。

限制：家具是基础几何体组合的**风格化模型**，不是写实家具模型；没有实时日照、真实材质反射、纹理贴图和第一人称 WASD 漫游。它适合快速验证布局和配色，不替代效果图渲染。

## 6. 测试

```bash
node tests/test-core.js
python3 server/test_convert.py
```

用示例图片验证识别 API（服务启动后）：

```bash
curl -F image=@/path/to/your-floor-plan.jpg http://localhost:8765/api/recognize
```

## 7. 故障排查

- **识别按钮提示未检测到服务**：确认已运行 `python3 server/app.py`，并尽量通过 `http://localhost:8765` 访问页面。
- **`/api/health` 显示 `fprecAvailable: false`**：用 `--fprec-root` 或 `MUSEROOM_FPREC_ROOT` 指向包含 `fprec/cli.py` 的仓库。
- **识别报超时**：大图或低配机器可能需要更久；这是正常现象，控制台会打印识别日志。
- **页面打开但图片识别不可用**：纯静态托管没有 Python 运行环境，需要在本机或局域网另跑识别服务。

## 8. 项目结构

- `index.html` / `css/` / `js/`：纯前端应用（无需构建）。
- `js/draw2d.js`（平面）、`js/wallview.js`（墙面正视）、`js/render3d.js`（3D）。
- `js/vendor/`：本地 three.js r128，离线可用。
- `assets/icon.svg`：应用图标（大喷菇风格）。
- `server/app.py`：静态文件服务 + 户型图识别 API。
- `server/plan_convert.py`：fprec 结果转换为设计方案。
- `samples/`：预生成的识别示例方案。
- `tests/`：逻辑与转换测试。
