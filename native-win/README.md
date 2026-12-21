# 督导的软件 · Windows 原生版（WPF + WebView2）

追平 macOS 原生体验的第一版外壳。基于已编译验收通过的 WPF 灵动岛扩展而来：
灵动岛代码原样保留，新增系统托盘、原生主窗口（WebView2 承载 16 项目离线站点）、
开机自启、全局热键、原生通知。

## 这一版能做什么

- **系统托盘常驻**：双击打开主界面；右键菜单 = 打开主界面 / 显示隐藏灵动岛 / 截图 / 开机自启 / 退出
- **灵动岛**（已验收）：顶部胶囊 ♪/时钟/天气/电量，悬停展开音乐（SMTC 真实系统媒体）/天气/剪贴板三页，音量条，拖动记忆位置
- **主界面**：WebView2 加载同目录的 `site.html`（11MB 离线站点，16 个项目），点击项目卡片在独立原生窗口打开
- **截图**：`Ctrl+Alt+S` 或托盘菜单抓全屏（多显示器覆盖），PNG 存到 `%AppData%\DucaoNative\screenshots`，气泡通知
- **全局热键**：`Ctrl+Alt+I` 显示/隐藏灵动岛，`Ctrl+Alt+H` 打开主界面，`Ctrl+Alt+S` 截图
- **开机自启**：托盘菜单勾选，写 HKCU Run 键（无需管理员）
- **原生通知**：启动、自启切换、截图完成、异常均走 Windows 气泡通知
- **单实例**：重复启动不会开第二个

## 与 Electron 版的分工

| 能力 | 原生版 | Electron 版 |
|---|---|---|
| 灵动岛（SMTC/天气/剪贴板/音量） | ✅ 原生 | ✅ |
| 16 项目离线站点 | ✅ WebView2 承载 | ✅ |
| 托盘 / 开机自启 / 全局热键 / 原生通知 | ✅ | 部分 |
| 截图（全屏+热键） | ✅ 原生 | ✅ |
| 录屏 / 项目快速启动 | 🚧 后续迁移 | ✅ |

## 环境

- Windows 10 1809+ 或 Windows 11（含 ARM64）
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)
- WebView2 Runtime：Win11 一般已内置；若无，装 [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)

## 编译（ARM64 机器，如 Apple Silicon 上的 Win11 ARM 虚拟机）

自包含版（用户机器不用装 .NET）：

```powershell
cd <本目录>
.\build.ps1 -SelfContained -Arm64
```

产物：`bin\Release\net8.0-windows10.0.19041.0\win-arm64\publish\`
- `DucaoNative.exe`（自包含单文件，约 200MB+）
- `site.html`（**必须和 exe 放一起**，11MB 离线站点）

x64 机器把 `-Arm64` 去掉即可。也可双击 `build.bat arm64`（非自包含，需装 .NET 8）。

> 若 Restore 拉不到 WebView2 NuGet 包，确认能访问 api.nuget.org；本机 macOS 无法编译 WPF，只能靠报错文本定位。

## 验收清单（在 Windows 上逐项打勾）

**编译**
- [ ] `.\build.ps1 -SelfContained -Arm64` 成功，产物目录有 `DucaoNative.exe` 和 `site.html`
- [ ] 双击 exe 不闪退，托盘出现图标

**托盘 / 热键 / 自启 / 截图**
- [ ] 托盘右键菜单 5 项齐全；双击托盘打开主界面
- [ ] `Ctrl+Alt+I` 显示/隐藏灵动岛；`Ctrl+Alt+H` 打开主界面
- [ ] `Ctrl+Alt+S` 截图，气泡提示"截图已保存"，`%AppData%\DucaoNative\screenshots` 下有 PNG
- [ ] 勾选"开机自启"后 `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v DucaoNative` 能查到；再勾一次能删掉

**灵动岛**（回归上轮已验收项）
- [ ] 顶部胶囊显示时钟/天气/电量；悬停展开三页
- [ ] 音乐页显示"没有正在播放的音乐"（有音乐软件时跟随系统媒体）
- [ ] 天气页显示城市+温度+三天预报；剪贴板页能复制文字；音量条联动系统音量

**主界面 / 16 项目**
- [ ] 双击托盘打开主界面，看到 16 个项目卡片
- [ ] 点"猜数字游戏"→ 独立窗口打开，能玩
- [ ] 点"督导MC启动器"→ 独立窗口打开
- [ ] 重复启动 exe 不会开第二个实例

**反馈**
- [ ] 编译报错 / 运行异常 / 某项不符 → 把**完整报错文本**和**哪项没过**发回，我远程改

## 已知限制

- 灵动岛右键菜单的"退出"会关闭灵动岛窗口（托盘仍在），下次按 `Ctrl+Alt+I` 会重建——刻意设计，保证托盘常驻。
- 主界面的下载/更新面板已隐藏（离线站点，更新走后续原生更新逻辑）。
- 截图当前是全屏（多显示器拼成一张）；区域截图/录屏尚未迁入，仍用 Electron 版。
