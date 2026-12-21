# 督导的软件（DucaoSoft）

> 把督导的网站装进桌面：一个 Electron 桌面壳，内置离线站点，启动自动查更新。macOS / Windows 双平台。

督导的软件是一个桌面应用，把网站里的 16 个项目打包成可离线运行的桌面程序，并提供灵动岛（宠物小助手）、录屏 / 截图、自动更新等原生能力。项目本体运行在内嵌的 WebView 里，桌面壳负责窗口、托盘、灵动岛、文件与更新。

## 功能

- **16 个离线项目**：后室、猜数字、签到商城、炼油厂、玉米银行、商店模拟器、MC 启动器、兰顿蚂蚁、醉汉与小鸟、扎堆探究、幽灵堵车、围棋五子棋、电路工作台、格式炼金台、全能计算器、键盘检测——断网也能玩。
- **灵动岛**（Windows 版）：屏幕顶部居中的黑色胶囊，悬停展开面板，可打卡、喂食、摸头、玩耍；胶囊 / 刘海双形态切换。
- **录屏 / 截图**：录屏按真实时间对齐，支持只录系统声音；截图保存到本地。
- **自动更新**：启动时比对版本号，内容有变自动拉取新站点；支持换源，不会把新版本回刷成旧的。
- **双击托盘 / 单实例**：托盘图标控制灵动岛显隐，重复启动自动聚焦已有窗口。

## 项目清单（16 个）

| 分区 | 项目 |
| --- | --- |
| 游戏 | 后室 · 猜数字游戏 · 试试脚气 · 炼油厂·惊魂夜 · 玉米银行 · 商店模拟器 |
| 探究台 | 兰顿蚂蚁 · 醉汉与小鸟 · 它在瞄准谁 · 幽灵堵车 |
| 棋 · 电路 | 围棋五子棋 · 电路工作台 |
| 工具 | 督导MC启动器 · 格式炼金台 · 全能计算器 · 键盘检测工具 |

## 下载

- **GitHub Releases**（安装包 + 更新清单）：<https://github.com/Dream-dudao/dream/releases/latest>
- 国内从 GitHub 下载较慢时，用本站高速镜像（分享码 `366QMOK74F`）。

| 平台 | 文件 |
| --- | --- |
| Windows x64 | `ducao-10.44.0-win-x64-setup.exe` |
| macOS arm64 | `ducao-10.37.0-mac-arm64.dmg` |

> 安装包未做代码签名。macOS 首次打开：系统设置 → 隐私与安全性 → 仍要打开；Windows 弹 SmartScreen：更多信息 → 仍要运行。

## 从源码运行

```bash
npm install
# 从 GitHub Releases 下载 site.html 放到项目根目录（见下方说明）
npm start
```

## 自己打包

```bash
npm run dist:mac   # macOS arm64 dmg
npm run dist:win   # Windows x64 NSIS 安装包
```

产物在 `dist/`。图标素材在 `build/`，图标生成脚本在 `tools/`（需 Swift / macOS）。

## 关于 site.html（重要）

`site.html` 是 **16 个项目的离线站点数据**，约 11 MB，由网站项目（`projects/p0.js` ~ `p15.js`）合并生成，属于运行时数据而非手写源码，因此不随本仓库分发。运行或打包前，从 [GitHub Releases](https://github.com/Dream-dudao/dream/releases/latest) 下载 `site.html` 放到项目根目录即可。

发版脚本 `publish.mjs` 用于把网站源生成新的 `site.html` 并同步更新清单。它读取的三个路径可用环境变量覆盖：

| 环境变量 | 含义 |
| --- | --- |
| `DUCAO_SITE_SRC` | 网站源 HTML |
| `DUCAO_APP_DIR` | 本项目根目录 |
| `DUCAO_WWW` | ServBay 网站目录 |

## 自动更新机制

更新源优先级（从高到低）：

1. 环境变量 `DUCAO_UPDATE_URL`
2. 用户目录 `update-server.json` 里的 `url` 字段（换域名不用重装）
3. 代码内置兜底地址

更新清单分两份：`version.json` 给网页版，`native-version.json` 给桌面版（指向 `site.html`）。软件会解析 `rev`（形如 `T70`）数字比较，**线上比内置旧时跳过**，防止把已修复的版本刷回去。

## 目录结构

```
main.js          主进程：窗口、托盘、灵动岛、更新、IPC
preload.js       渲染进程桥接（api.call / api.on）
home.html        主窗口界面
launcher.html    启动器界面
project.html     项目窗口界面
site.html        离线站点数据（从 Release 获取，见上）
baseline.json    内置站点版本基线
island/          灵动岛窗口（island.html / island.js / preview.html）
shared/          宠物状态与存储（pet.js / store.js）
assets/          托盘图标
scripts/         构建脚本
tools/           图标生成脚本（Swift）
publish.mjs      发版：生成站点数据 + 同步更新清单
```

## 说明

- 本仓库为个人项目，`license: UNLICENSED`。


## Windows 原生版

`native-win/` 是真正的 Windows 原生外壳（WPF + WebView2），功能比 Electron 版更完整：

- 灵动岛音乐页接 **SMTC 真实系统媒体**，天气页接**真实 API + 自动定位**（不再是占位界面）
- 原生录屏：GDI 抓屏 + WASAPI 系统声音 + MediaFoundation 编码 MP4，音视频按真实时间对齐
- 系统托盘、全局热键、开机自启、原生通知、单实例

编译与用法见 [`native-win/README.md`](native-win/README.md)。
