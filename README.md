# 造家工坊

一个纯前端的装修设计应用：在 2D 平面图上画墙、摆放家具、自由调整墙面/门窗/家具颜色与局部板材，并可切换到 3D 视图查看效果。户型图识别复用本地已有的 `fprec` 项目，识别结果会自动生成墙体、房间和初始家具摆设。

## 打开方式

- **只做设计**：直接双击 `index.html`，或在此目录运行 `python3 -m http.server 8000` 后访问 `http://localhost:8000`。所有编辑自动保存在浏览器本地，支持导出/导入 JSON。
- **使用户型图识别**：在此目录运行 `python3 server/app.py`，然后访问 `http://localhost:8765`。服务使用 `/Users/xinghao/Desktop/floor-plan/.venv` 中的 fprec，识别全程在本机完成。可用 `--fprec-root`、`--venv-python`、`--port` 调整路径与端口。

## 主要功能

- 墙体绘制与端点吸附、门/窗添加与拖动、房间自动识别与面积统计。
- 主题配色（6 套预设 + 自定义主题色），墙面/地面/门窗/家具均可单独覆盖颜色。
- 墙面包板：按沿墙范围与离地高度添加任意颜色的局部板材，并可设置踢脚线颜色与高度。
- 30 多种家具家电，支持拖放、拖动、旋转、改尺寸、锁定；可按房间类型一键智能布置。
- 3D 视图：真实门窗洞口、墙面局部色、踢脚线、程序化家具，支持视角旋转缩放与家具拖动。
- 撤销/重做、自动保存、JSON 备份与恢复、户型图图片识别。

## 测试

```bash
node tests/test-core.js
python3 server/test_convert.py
```

识别服务还可直接用示例图片验证：

```bash
curl -F image=@/Users/xinghao/Desktop/floor-plan/example.webp http://localhost:8765/api/recognize
```
