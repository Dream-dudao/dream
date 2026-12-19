const {
  app, BrowserWindow, Menu, Tray, shell, ipcMain, dialog, nativeTheme,
  nativeImage, clipboard, ClipboardItem, desktopCapturer, session, powerMonitor, screen
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const APP_VERSION = require('./package.json').version;
// 更新源地址支持三处覆盖（优先级从高到低）：
//   1) 环境变量 DUCAO_UPDATE_URL
//   2) 用户目录下 update-server.json 里的 url 字段（换域名不用重装软件）
//   3) 内置兜底地址
function readBaseUrl() {
  if (process.env.DUCAO_UPDATE_URL) return process.env.DUCAO_UPDATE_URL.replace(/\/+$/, '');
  try {
    const f = path.join(app.getPath('userData'), 'update-server.json');
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j && j.url) return String(j.url).replace(/\/+$/, '');
    }
  } catch { /* 读不到就用内置地址 */ }
  return 'https://github.com/Dream-dudao/dream/releases/latest/download';
}
let BASE_URL = readBaseUrl();

// 直连 GitHub 在国内很不稳：实测连 266 字节的 version.json 都能连续 8 次超时，
// 大文件更是一传到一半就断 → md5 对不上 → 用户看到"更新失败"。
// 所以这里准备一串候选源，逐个尝试，谁通用谁。
// 加速镜像只是前缀形式的转发，换镜像不用改仓库地址。
const MIRROR_PREFIXES = [
  '',
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://ghproxy.net/'
];
// 仓库真实地址（镜像前缀是加在它前面的）
let REPO_BASE = BASE_URL.replace(/^https?:\/\/(ghfast\.top\/|gh-proxy\.com\/|ghproxy\.net\/)/, '');

function candidateUrls(file) {
  const list = [];
  for (const pre of MIRROR_PREFIXES) {
    const u = pre + REPO_BASE + '/' + file;
    if (!list.includes(u)) list.push(u);
  }
  return list;
}
// 主进程漏网的异常记日志继续跑，别弹系统错误框：弹窗会挡在界面前面，用户看不懂也没法关。
process.on('uncaughtException', (e) => {
  console.error('[main] 未捕获异常:', (e && e.stack) || e);
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'main-error.log'), new Date().toISOString() + ' ' + ((e && e.stack) || e) + '\n');
  } catch { /* 日志写不进去不影响别的 */ }
});
// 路径会在 app.whenReady() 里初始化，因为 app.getPath() 需要应用就绪。
let SITE, META, SETTINGS, BUNDLED, CLIPFILE;

// 首页四个分区。name 要跟站点里 data-open 的值一字不差，否则点卡片找不到入口。
const SECTIONS = [
  { id: 'game', label: '游戏', hue: 'rose', hint: '能玩的：后室、猜数字、炼油厂、商店模拟器' },
  { id: 'lab', label: '探究台', hue: 'olive', hint: '随机与涌现：蚂蚁、游走、扎堆、堵车' },
  { id: 'board', label: '棋 · 电路', hue: 'teal', hint: '围棋五子棋＋3D 电路仿真' },
  { id: 'tools', label: '工具', hue: 'violet', hint: '格式炼金台、计算器、MC 启动器' }
];
// 必须和内置 site.html 的 const PROJECTS / 卡片一一对应：openProject() 用这份名单做白名单，
// 少列一个，即使站点里有也会报「没有这个项目」，用户就觉得「项目缺失」。
const PROJECTS = [
  { name: '后室', sec: 'game', desc: '39 关后室探险：逐关解密、实体追捕、原版光影' },
  { name: '猜数字游戏', sec: 'game', desc: '猜数字小游戏，带难度和积分' },
  { name: '试试脚气', sec: 'game', desc: '签到积分商城：功能 buff 能叠加' },
  { name: '炼油厂·惊魂夜', sec: 'game', desc: '炼油厂模拟经营与惊魂夜玩法' },
  { name: '玉米银行', sec: 'game', desc: '玉米银行经营小游戏' },
  { name: '商店模拟器', sec: 'game', desc: '商店经营模拟 S2' },
  { name: '督导MC启动器', sec: 'tools', desc: '原版与模组一键下载安装启动器' },
  { name: '兰顿蚂蚁', sec: 'lab', desc: '二维元胞自动机：规则、方向、脏矩形渲染' },
  { name: '醉汉与小鸟', sec: 'lab', desc: '随机游走研究台：四台实验＋三维透视' },
  { name: '它在瞄准谁', sec: 'lab', desc: '扎堆探究：泊松、χ²、滑窗扫描、连跪 DP' },
  { name: '幽灵堵车', sec: 'lab', desc: '交通激波：时空图、基本图、掺老实车' },
  { name: '围棋五子棋', sec: 'board', desc: '围棋＋五子棋对战，AI 带定式库和打劫' },
  { name: '电路工作台', sec: 'board', desc: '3D 电路仿真、元件讲堂、故障与扫描台' },
  { name: '格式炼金台', sec: 'tools', desc: '浏览器内音视频互转：MP3／GIF／PDF／ZIP' },
  { name: '全能计算器', sec: 'tools', desc: '多模式计算器' },
  { name: '键盘检测工具', sec: 'tools', desc: '按键检测与键盘自检' }
];

const MATERIALS = ['auto', 'glass', 'opaque'];
const THEMES = ['auto', 'light', 'dark'];
const DEFAULTS = { material: 'auto', theme: 'auto', zoom: 1, alwaysOnTop: false, recent: [] };

let homeWin = null;
let siteWin = null;
const projectWins = new Map();
let settings = { ...DEFAULTS };
let status = { state: 'idle', localRev: '', remoteRev: '', bytes: 0, notes: '', mb: 0 };

let tray = null;
let quitting = false;
let pendingSource = null;           // getDisplayMedia 要拿的那一路源（由页面点选后写进来）
let recSession = null;              // { file, dir, name, stream, bytes, startedAt, ext }
let lastFinalized = null;           // 最近一次成功保存的结果：让 recStop 幂等，重复调用返回它而不是「现在没在录」
let recState = { active: false, paused: false, seconds: 0, file: '' };
let clipTimer = null;
let clipItems = [];
let clipEnabled = true;
let clipLastText = '';
let clipLastImage = '';

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// 设置只从两个入口进来（开机读文件／界面改一项），都过一遍校验，免得手改 JSON 改出个越界值。
function normalize(s) {
  const out = { ...DEFAULTS, ...s };
  if (!Array.isArray(out.recent)) out.recent = [];
  if (!(out.zoom >= 0.6 && out.zoom <= 2)) out.zoom = 1;
  // 旧存档里的 liquid/frosted/acrylic 都是页面模拟档，统一归到系统原生玻璃。
  if (['liquid', 'frosted', 'acrylic'].includes(out.material)) out.material = 'glass';
  if (!MATERIALS.includes(out.material)) out.material = 'auto';
  if (!THEMES.includes(out.theme)) out.theme = 'auto';
  out.alwaysOnTop = !!out.alwaysOnTop;
  return out;
}

function loadSettings() { settings = normalize(readJson(SETTINGS)); }

function saveSettings() {
  try { fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)); } catch { /* 写不进去只是丢外观偏好，不影响玩 */ }
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}

function setStatus(patch) {
  status = { ...status, ...patch };
  broadcast('ducao:status', status);
  return status;
}

// ── 玻璃只走系统原生层：macOS 的 NSVisualEffectView（vibrancy）、Windows 11 的 DWM 背景材质。
//    页面自己不做 blur／扫光——那层会把系统材质盖住，看着像玻璃其实是画的。──
function darwinMajor() { return parseInt(os.release(), 10) || 0; }
function winBuild() { const m = /\.(\d+)$/.exec(os.release()); return m ? parseInt(m[1], 10) : 0; }

function autoTier() {
  if (process.platform === 'darwin') return 'glass';
  if (process.platform === 'win32') return winBuild() >= 22621 ? 'glass' : 'opaque';
  return 'opaque';
}

function tier() { return settings.material === 'auto' ? autoTier() : settings.material; }

function themeState() {
  return { theme: settings.theme, dark: nativeTheme.shouldUseDarkColors };
}

// 外观只交给系统：themeSource 一变，所有页面的 prefers-color-scheme 和原生 vibrancy 一起跟着变。
// nativeTheme 只认 system/light/dark；界面上的 auto 就是 system，别把 'auto' 原样塞进去
// （塞了会同步抛异常，主进程根本没起来）。
function applyTheme() {
  nativeTheme.themeSource = settings.theme === 'auto' ? 'system' : settings.theme;
  const t = themeState();
  broadcast('ducao:theme', t);
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) applyMaterial(w);
  return t;
}

function setTheme(theme) {
  settings.theme = THEMES.includes(theme) ? theme : 'auto';
  saveSettings();
  applyTheme();
  broadcast('ducao:settings', settings);
  buildMenu();
}

// 原生层：把窗底交给系统合成，网页背景必须全透明才透得出来；不透明就退回纯色底。
function applyMaterial(w) {
  if (!w || w.isDestroyed()) return;
  const t = tier();
  const solid = t === 'opaque';
  const solidColor = nativeTheme.shouldUseDarkColors ? '#101311' : '#eef1ea';
  if (process.platform === 'darwin') {
    w.setVibrancy(solid ? null : 'under-window');
    w.setBackgroundColor(solid ? solidColor : '#00000000');
  } else if (process.platform === 'win32') {
    if (typeof w.setBackgroundMaterial === 'function') { try { w.setBackgroundMaterial(solid ? 'none' : 'acrylic'); } catch { /* 老 Windows 没这个 API */ } }
    w.setBackgroundColor(solid ? solidColor : '#00000000');
  }
  w.webContents.setZoomFactor(settings.zoom);
  w.setAlwaysOnTop(settings.alwaysOnTop);
  w.webContents.send('ducao:material', { tier: t, auto: autoTier(), material: settings.material });
}

function bindWindow(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    // 站点里项目卡片的"新窗口打开"在桌面端一律拦掉：blob 帧在 Electron 里容易开成白窗，
    // 站点自己会在 700 ms 后退回本页内嵌，那条路是实测通的。
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  applyMaterial(w);
}

function basePrefs() {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
    autoplayPolicy: 'no-user-gesture-required',
    spellcheck: false
  };
}

function homeWindow() {
  if (homeWin && !homeWin.isDestroyed()) return homeWin;
  homeWin = new BrowserWindow({
    width: 1180, height: 800, minWidth: 760, minHeight: 560,
    title: '督导的软件', show: false, backgroundColor: '#101311',
    // 侧栏布局要把红绿灯画到侧栏顶上（跟 App Store 一样），Windows 上仍用系统标题栏。
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: basePrefs()
  });
  homeWin.once('ready-to-show', () => homeWin.show());
  // 录屏器和计时器都活在首页渲染进程里：录着的时候关窗口只能收进菜单栏，真销毁等于丢录像。
  homeWin.on('close', (e) => {
    if (recState.active && !quitting) { e.preventDefault(); homeWin.hide(); }
  });
  homeWin.on('closed', () => { homeWin = null; });
  bindWindow(homeWin);
  return homeWin;
}

function siteWindow() {
  if (siteWin && !siteWin.isDestroyed()) return siteWin;
  siteWin = new BrowserWindow({
    width: 1360, height: 860, minWidth: 640, minHeight: 480,
    title: '督导的软件', show: false, backgroundColor: '#101311',
    webPreferences: basePrefs()
  });
  siteWin.__rev = null;
  // 站点里的"新窗口打开"在软件里一律改走独立项目窗口：先把站点自己的点击处理器截下来，
  // 否则它会先试 window.open(blob:) 再退回本页内嵌——那就成了"整个站点套一个项目"。
  siteWin.webContents.on('dom-ready', () => {
    siteWin.webContents.executeJavaScript(SITE_BRIDGE, true).catch(() => {});
    siteWin.webContents.executeJavaScript(SITE_HIDE_DL, true).catch(() => {});
  });
  siteWin.once('ready-to-show', () => { if (!process.env.DUCAO_OPENCHK) siteWin.show(); });
  siteWin.on('closed', () => { siteWin = null; });
  bindWindow(siteWin);
  return siteWin;
}

function currentRev() {
  const meta = readJson(META);
  const base = readJson(path.join(__dirname, 'baseline.json')) || { rev: '内置' };
  return meta ? meta.rev : '内置 ' + base.rev;
}

// 8 MB 的站点算一次 md5 要几十毫秒，首页每次刷新都要用，所以按 大小＋mtime 缓存。
// 缓存只能放在外面的 Map 上：字符串是原始值，往它身上挂属性会静默丢掉（第一版就栽在这儿，md5 显示 undefined）。
const digestCache = new Map();

function fileDigest(file) {
  if (!fs.existsSync(file)) return { bytes: 0, md5: '' };
  const st = fs.statSync(file);
  const key = st.size + ':' + st.mtimeMs;
  const hit = digestCache.get(file);
  if (!hit || hit.key !== key) digestCache.set(file, { key, md5: crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex') });
  return { bytes: st.size, md5: digestCache.get(file).md5 };
}

// 下载更新内容。国内网络连 GitHub 的 release-assets 很容易中途断流，
// 一次断掉就只剩半截文件 → md5 对不上 → 用户看到"更新失败"。
// 所以这里改成：断流/超时就带着已收到的字节数做 Range 续传，最多试 5 次。
function get(url, timeoutMs, onChunk, redirectsLeft, resumeFrom) {
  return new Promise((resolve, reject) => {
    const lib = /^https:\/\//i.test(url) ? https : http;
    const headers = { 'Cache-Control': 'no-cache', 'User-Agent': 'DucaoUpdater/1.0' };
    // 续传：带上已收到的长度，服务端返回 206 就接着往���拼
    if (resumeFrom > 0) headers.Range = 'bytes=' + resumeFrom + '-';
    const req = lib.get(url, { headers }, (res) => {
      // COS/GitHub 自定义域名偶尔会 301/302，跟着跳（最多 5 次，防环）
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if ((redirectsLeft === undefined ? 5 : redirectsLeft) <= 0) { reject(new Error('跳转过多')); return; }
        const next = new URL(res.headers.location, url).toString();
        get(next, timeoutMs, onChunk, (redirectsLeft === undefined ? 5 : redirectsLeft) - 1, resumeFrom).then(resolve, reject);
        return;
      }
      // 206 = 续传成功，接着拼；200 = 服务端不支持续传，从头收（丢弃之前的半截）
      const partial = res.statusCode === 206;
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      const chunks = [];
      let got = partial ? resumeFrom : 0;
      const base = got;
      res.on('data', (c) => { chunks.push(c); got += c.length; if (onChunk) onChunk(got - base); });
      res.on('end', () => resolve({ buf: Buffer.concat(chunks), from: base }));
      res.on('error', (e) => { e.partialBytes = got; reject(e); });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('超时 ' + timeoutMs + ' ms')));
    req.on('error', (e) => {
      // 超时/断流时把已收到的长度带出去，外层重试据此做 Range 续传
      if (e && e.partialBytes === undefined) e.partialBytes = 0;
      reject(e);
    });
  });
}

// 带重试与断点续传的下载。失败重试时把已收到的字节数带上继续传。
async function download(url, timeoutMs, onChunk, maxTries) {
  const tries = maxTries || 5;
  let got = 0;
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await get(url, timeoutMs, onChunk, undefined, got);
      return r.buf;
    } catch (e) {
      lastErr = e;
      // 断流：把已收到的长度记下来，下次用 Range 续
      if (e && e.partialBytes) got = e.partialBytes;
      if (i < tries - 1) {
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
  }
  throw lastErr || new Error('下载失败');
}

// 依次尝试各个镜像源，第一个成功的返回。
// 直连 GitHub 在国内时好时坏，镜像源作为备胎能显著提高成功率。
async function downloadAny(file, timeoutMs, onChunk, perTry) {
  const urls = candidateUrls(file);
  let lastErr = null;
  for (let i = 0; i < urls.length; i++) {
    try {
      return await download(urls[i], timeoutMs, onChunk, perTry || 4);
    } catch (e) {
      lastErr = e;
      console.warn('[update] 源失败：' + urls[i] + ' → ' + (e && e.message));
    }
  }
  throw lastErr || new Error('所有更新源都连不上');
}

function seedSite() {
  if (fs.existsSync(SITE)) return;
  try { fs.copyFileSync(BUNDLED, SITE); } catch (e) { setStatus({ state: 'error', notes: '内置基线解不出来：' + e.message }); }
}

async function checkUpdate(manual) {
  const meta = readJson(META) || {};
  const base = readJson(path.join(__dirname, 'baseline.json')) || { rev: '内置' };
  const localRev = meta.rev || ('内置 ' + base.rev);
  setStatus({ state: 'checking', localRev, notes: manual ? '手动检查中' : '' });
  let remote;
  try {
    // 发布源同时有两个清单：version.json 给网页版（file=index.html，项目用 window.__P
    // 动态加载，桌面软件抠不到）；native-version.json 才是桌面版专用（file=site.html，
    // 内嵌 const PROJECTS，离线可玩）。桌面软件必须优先读后者，否则更新会把网页版
    // 写进 userData/site.html，点项目就报"站点里没有这个项目"。旧发布源没有
    // native-version.json 时再回退到 version.json，保证自定义源/老仓库仍可用。
    let vbuf = null;
    try { vbuf = await downloadAny('native-version.json', 8000, null, 2); }
    catch { vbuf = await downloadAny('version.json', 8000, null, 2); }
    remote = JSON.parse(vbuf.toString('utf8'));
  } catch (e) {
    return setStatus({ state: 'offline', remoteRev: '', notes: '连不上 ' + BASE_URL.replace(/^https?:\/\//, '') + '（' + e.message + '）' });
  }
  setStatus({ remoteRev: remote.rev, notes: remote.notes || '' });
  if (remote.rev === meta.rev) return setStatus({ state: 'latest' });
  if (remote.rev === base.rev && !fs.existsSync(META)) return setStatus({ state: 'latest' });
  // 防降级：内置安装包可能比发布源还新（例如修复了项目缺失、内置了 16 项目站点，
  // 但 GitHub 清单还没跟上）。rev 形如 T70/T71，取数字比较；远端不比内置新就别覆盖，
  // 否则会把用户刚升级好的 16 项目站点又刷回旧的 15 项目版。
  const revNum = (r) => { const m = String(r || '').match(/\d+/); return m ? parseInt(m[0], 10) : -1; };
  if (revNum(remote.rev) > 0 && revNum(remote.rev) <= revNum(base.rev))
    return setStatus({ state: 'latest', notes: '内置内容已比更新源更新，保留本地版本' });

  try {
    const total = remote.bytes || 0;
    // 10 MB 分块下载会回调上百次，每次都广播会把首页的更新面板重绘上百遍；
    // 进度条按 120 ms 节流，末次（end 之前）仍由下面的 updated 状态兜底。
    let lastPush = 0;
    // download() 自带断点续传重试：国内网络连 GitHub 的 release-assets 很容易中途断流，
    // 一次断掉就只剩半截 → md5 不符 → 用户看到"下载校验不过"。这里最多试 5 次。
    const buf = await downloadAny(remote.file || 'index.html', 90000, (got) => {
      const now = Date.now();
      if (total && now - lastPush > 120) { lastPush = now; setStatus({ state: 'downloading', mb: got / 1048576, bytes: total }); }
    }, 4);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    if (remote.md5 && md5 !== remote.md5) return setStatus({ state: 'error', mb: 0, notes: '下载校验不过（md5 不符），继续用本地版本' });
    if (total && buf.length !== total) return setStatus({ state: 'error', mb: 0, notes: '下载长度不符（' + buf.length + '/' + total + '），继续用本地版本' });
    // 内容校验：桌面站点必须内嵌 const PROJECTS。网页版 index.html 用 window.__P
    // 动态加载项目，没有这段注入，写进去会让"打开项目"全部失效。宁可不更新也不能污染。
    if (buf.indexOf(Buffer.from('const PROJECTS = ')) < 0)
      return setStatus({ state: 'error', mb: 0, notes: '更新包不是桌面站点（缺项目数据），已跳过，保留本地版本' });
    const tmp = SITE + '.part';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, SITE);
    fs.writeFileSync(META, JSON.stringify({ rev: remote.rev, version: remote.version || '', md5, bytes: buf.length, notes: remote.notes || '', updated: remote.updated || '', checkedAt: new Date().toISOString() }, null, 2));
    setStatus({ state: 'updated', mb: buf.length / 1048576, bytes: buf.length, localRev: remote.rev });
  } catch (e) {
    setStatus({ state: 'error', mb: 0, notes: '更新失败：' + e.message });
  }
  return status;
}

// 内容换了版，站点窗口里那份旧的必须丢掉：__rev 对不上，下次点卡片会重新 loadFile。
function invalidateSite() {
  if (siteWin && !siteWin.isDestroyed()) siteWin.__rev = null;
}

function openSnippet(name) {
  const sel = JSON.stringify('[data-open=' + JSON.stringify(name) + ']');
  return '(function(){var b=document.querySelector(' + sel + ');' +
    'if(!b)return{ok:false,why:"站点里没有这个入口"};b.click();return{ok:true};})()';
}

// 软件里的站点只留"开源项目"：切换条（开源项目／下载软件）整条拿掉，下载面板也不挂出来。
// 网页本身不改，浏览器打开还是完整两栏；只在这个窗口里藏。
const SITE_HIDE_DL = `(function () {
  if (window.__ducaoHideDl) return 'already';
  window.__ducaoHideDl = 1;
  var st = document.createElement('style');
  st.id = 'ducao-hide-dl';
  st.textContent = '.switch-wrap{display:none!important}#dlPane{display:none!important}';
  (document.head || document.documentElement).appendChild(st);
  return 'ok';
})()`;

// 站点点击桥：把 [data-open] 的点击抢过来（捕获阶段先于站点自己的处理器），交给主进程开独立窗口。
const SITE_BRIDGE = `(function () {
  if (window.__ducaoProjBridge) return 'already';
  window.__ducaoProjBridge = 1;
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-open]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.ducao.openProject(el.getAttribute('data-open'));
  }, true);
  return 'ok';
})()`;

// 项目源码是构建时注入站点的 `const PROJECTS = {…}`（JSON）。在 Node 侧直接抠出来，
// 点项目就不必先把 8 MB 站点整页载进来——"打开整个项目文件"就是这么来的。
const sourceCache = new Map();
// 项目源码是构建时注入站点的 `const PROJECTS = {…}`（JSON）。桌面软件必须用这份
// 离线站点；网页版 index.html 用 window.__P 动态加载项目，抠不到 PROJECTS。
// 自动更新若误把网页版写进 SITE，就回退到打包内置的站点，避免"项目不存在"。
function projectSources() {
  if (!fs.existsSync(SITE)) seedSite();
  const files = [SITE, BUNDLED].filter((f) => f && fs.existsSync(f));
  for (const file of files) {
    const st = fs.statSync(file);
    const key = file + '|' + st.size + '|' + st.mtimeMs;
    const hit = sourceCache.get('p');
    if (hit && hit.key === key) return hit.map;
    const s = fs.readFileSync(file, 'utf8');
    const at = s.indexOf('const PROJECTS = ');
    const start = at < 0 ? -1 : s.indexOf('{', at);
    if (start < 0) continue;
    let depth = 0, inStr = false, esc = false, i = start;
    for (; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { i++; break; } }
    }
    let map = null;
    try { map = JSON.parse(s.slice(start, i)); } catch { continue; }
    sourceCache.set('p', { key, map });
    return map;
  }
  return null;
}

// 同一版内容重复打开同一个项目时，文件已经在 userData 里了，没必要再写一遍。
const projectFiles = new Map();

function writeProjectFile(name, html, key) {
  const dir = path.join(app.getPath('userData'), 'projects');
  fs.mkdirSync(dir, { recursive: true });
  const slug = name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  const file = slug + '-' + crypto.createHash('md5').update(name).digest('hex').slice(0, 8) + '.html';
  const full = path.join(dir, file);
  const hit = projectFiles.get(name);
  if (hit && hit.key === key && fs.existsSync(full)) return file;
  fs.writeFileSync(full, html, 'utf8');
  projectFiles.set(name, { key, file });
  return file;
}

// 一个项目一个独立窗口：窗口里只有项目自己的那份 HTML，上面一条"返回站点"。
function openProject(name) {
  const map = projectSources();
  if (!map || !map[name]) return { ok: false, why: '站点里没有这个项目：' + name };
  const alive = projectWins.get(name);
  if (alive && !alive.isDestroyed()) { alive.show(); alive.focus(); return { ok: true, focused: true }; }
  let file;
  try { file = writeProjectFile(name, map[name], (sourceCache.get('p') || {}).key || ''); } catch (e) { return { ok: false, why: '项目文件写不出来：' + e.message }; }
  // 项目文件在 userData 下，外壳在 __dirname（打包后在 app.asar 里）：必须传绝对 file:// 地址，
  // 用相对路径 'projects/…' 会去 asar 里面找，直接 ERR_FILE_NOT_FOUND。
  const abs = path.join(app.getPath('userData'), 'projects', file);
  const quiet = !!process.env.DUCAO_OPENCHK;
  const w = new BrowserWindow({
    width: 1280, height: 840, minWidth: 720, minHeight: 520,
    title: name, show: false, backgroundColor: '#0b0d0f',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 12 },
    webPreferences: basePrefs()
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.loadFile(path.join(__dirname, 'project.html'), { query: { u: pathToFileURL(abs).href, n: name } });
  if (!quiet) w.once('ready-to-show', () => w.show());
  projectWins.set(name, w);
  w.on('closed', () => { if (projectWins.get(name) === w) projectWins.delete(name); });
  settings.recent = [name, ...settings.recent.filter((n) => n !== name)].slice(0, 6);
  saveSettings();
  broadcast('ducao:settings', settings);
  return { ok: true, file };
}

function loadSite(w) {
  return new Promise((resolve, reject) => {
    const off = () => { w.webContents.removeListener('did-finish-load', onOk); w.webContents.removeListener('did-fail-load', onBad); };
    const onOk = () => { off(); resolve(); };
    const onBad = (_e, code, desc) => { off(); reject(new Error('载入站点失败 ' + code + ' ' + desc)); };
    w.webContents.once('did-finish-load', onOk);
    w.webContents.once('did-fail-load', onBad);
    w.loadFile(SITE);
  });
}

async function showSite(name) {
  if (name && !PROJECTS.some((p) => p.name === name)) return { ok: false, why: '没有这个项目：' + name };
  const w = siteWindow();
  const rev = currentRev();
  try {
    if (w.__rev !== rev) { await loadSite(w); w.__rev = rev; }
  } catch (e) {
    return { ok: false, why: e.message };
  }
  if (!process.env.DUCAO_OPENCHK) w.show();
  if (!name) return { ok: true };
  let r;
  try { r = await w.webContents.executeJavaScript(openSnippet(name), true); } catch (e) { r = { ok: false, why: e.message }; }
  if (r && r.ok) {
    settings.recent = [name, ...settings.recent.filter((n) => n !== name)].slice(0, 6);
    saveSettings();
    broadcast('ducao:settings', settings);
  }
  return r;
}

// 首页已经开着就不要再 loadFile：录屏、计时这些都在页面里跑，重载等于把它们掐了。
function showHome(key) {
  const w = homeWindow();
  const url = w.webContents.getURL();
  const go = () => {
    if (key && !w.isDestroyed()) w.webContents.executeJavaScript('window.__setView && window.__setView(' + JSON.stringify(key) + ')').catch(() => {});
  };
  if (!/\/home\.html/.test(url)) {
    w.loadFile(path.join(__dirname, 'home.html'), key ? { query: { v: key } } : undefined);
  } else {
    go();
  }
  w.show();
  w.focus();
}

function restoreBundled() {
  try {
    fs.copyFileSync(BUNDLED, SITE);
    if (fs.existsSync(META)) fs.unlinkSync(META);
    invalidateSite();
    const d = fileDigest(SITE);
    setStatus({ state: 'latest', localRev: currentRev(), bytes: d.bytes, notes: '已还原成随包版本' });
    return { ok: true, ...d, rev: currentRev() };
  } catch (e) {
    return { ok: false, why: e.message };
  }
}

// ── 自制小工具：录屏、截图、剪贴板、计时器（页面内）、系统状态、文件校验 ──

function dirOf(kind) {
  const base = kind === 'rec'
    ? (() => { try { return app.getPath('videos'); } catch { return app.getPath('home'); } })()
    : (() => { try { return app.getPath('pictures'); } catch { return app.getPath('home'); } })();
  const dir = path.join(base, kind === 'rec' ? '督导录屏' : '督导截图');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + '-' + p(d.getMinutes()) + '-' + p(d.getSeconds());
}

function safeName(s, fallback) {
  const clean = String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/^\.+/, '').trim().slice(0, 60);
  return clean || fallback;
}

// macOS 要在系统设置里给「屏幕录制／麦克风」授权；一键把人送到对应面板。
function openPrivacy(kind) {
  if (process.platform !== 'darwin') return { ok: false, why: '这个入口只给 macOS 用' };
  const url = kind === 'mic'
    ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
    : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
  shell.openExternal(url);
  return { ok: true };
}

// getDisplayMedia 不弹系统选择器：页面先 rec:pick 点好源，这里按 id 交回给 Chromium。
function setupCapture() {
  try {
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        let src = pendingSource ? sources.find((s) => s.id === pendingSource) : null;
        if (!src && pendingSource && pendingSource.startsWith('screen:')) src = sources.find((s) => s.id.startsWith('screen:'));
        if (!src) src = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
        const wantAudio = !!request.audioRequested && process.platform === 'win32';
        callback({ video: src, ...(wantAudio ? { audio: 'loopback' } : {}) });
      } catch {
        callback({});
      }
    });
  } catch { /* 旧版 Electron 没这个接口时，仍可用老 chromeMediaSource 路径 */ }
}

function sourceList() {
  return desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 360, height: 220 },
    fetchWindowIcons: true
  }).then((sources) => sources.map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : ''
  })));
}

function startRecording(ext) {
  if (recSession) return { ok: false, why: '已经在录了' };
  const dir = dirOf('rec');
  const e = ext === 'webm' ? 'webm' : 'mp4';
  let name = '录屏 ' + stamp() + '.' + e;
  let file = path.join(dir, name);
  let n = 2;
  while (fs.existsSync(file)) { name = '录屏 ' + stamp() + ' (' + n++ + ').' + e; file = path.join(dir, name); }
  const stream = fs.createWriteStream(file, { flags: 'w' });
  stream.on('error', () => {});
  recSession = { file, dir, name, stream, bytes: 0, startedAt: Date.now(), ext: e };
  recState = { active: true, paused: false, seconds: 0, file };
  rebuildTrayMenu();
  return { ok: true, file, dir, name };
}

function finalizeRecording() {
  return new Promise((resolve) => {
    if (!recSession) {
      // 幂等：页面因 track ended / beforeunload / 手动停止多处重复调用 recStop 时，
      // 第一次已经 finalize 并把结果缓存下来，后面的调用直接返回同一份成功结果，
      // 不再误报「现在没在录」——这正是「结束保存不了」的根因。
      if (lastFinalized) return resolve({ ...lastFinalized, cached: true });
      return resolve({ ok: false, why: '现在没在录' });
    }
    const s = recSession;
    recSession = null;
    // start() 一上来就清空上次缓存，保证新的一段录制不会拿到旧结果。
    lastFinalized = null;
    s.stream.end(() => {
      let bytes = s.bytes;
      try { bytes = fs.statSync(s.file).size; } catch { /* 空文件就按写进去的算 */ }
      const r = { ok: true, file: s.file, dir: s.dir, name: s.name, bytes, seconds: Math.round((Date.now() - s.startedAt) / 1000) };
      lastFinalized = r;
      recState = { active: false, paused: false, seconds: 0, file: '' };
      rebuildTrayMenu();
      resolve(r);
    });
  });
}

function listRecordings() {
  const dir = dirOf('rec');
  let files = [];
  try {
    files = fs.readdirSync(dir)
      .filter((f) => /\.(mp4|webm|mov)$/i.test(f))
      .map((f) => {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        return { name: f, path: p, bytes: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 24);
  } catch { /* 目录刚建也可能读不到 */ }
  return { dir, files };
}

// ── 剪贴板历史：主进程一直看着（窗口关掉、App 在后台也照样记）──

function clipSave() {
  try {
    const items = clipItems.filter((i) => i.type === 'text').slice(0, 60);
    fs.writeFileSync(CLIPFILE, JSON.stringify({ enabled: clipEnabled, items }, null, 2));
  } catch { /* 历史丢了不影响用 */ }
}

function clipLoad() {
  const j = readJson(CLIPFILE);
  if (j) {
    clipEnabled = j.enabled !== false;
    clipItems = Array.isArray(j.items) ? j.items.filter((i) => i && i.type === 'text' && typeof i.text === 'string').slice(0, 60) : [];
  }
}

function clipBroadcast(payload) {
  broadcast('ducao:clip', payload);
}

function clipPush(item) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const full = { id, fav: false, at: Date.now(), ...item };
  clipItems.unshift(full);
  if (clipItems.length > 80) clipItems = clipItems.slice(0, 80);
  clipSave();
  clipBroadcast({ action: 'new', item: full });
  return full;
}

function startClipWatcher() {
  if (clipTimer) return;
  // Electron 45 的 clipboard 换成了 Web Clipboard 那套异步 API：readText 返回 Promise，
  // writeImage/writeText/availableFormats 都没了，图片要 read() 拿 ClipboardItem 再取 Blob。
  let busy = false;
  clipTimer = setInterval(async () => {
    if (!clipEnabled || busy) return;
    busy = true;
    try {
      const text = await clipboard.readText();
      if (typeof text === 'string' && text) {
        if (text === clipLastText) return;
        clipLastText = text;
        clipPush({ type: 'text', text: text.slice(0, 20000), full: text.length });
        return;
      }
      let hasImg = false;
      try { hasImg = await clipboard.has('image/png'); } catch { hasImg = false; }
      if (!hasImg) return;
      const items = await clipboard.read();
      const it = items.find((i) => i.types.includes('image/png'));
      if (!it) return;
      const blob = await it.getType('image/png');
      const buf = Buffer.from(await blob.arrayBuffer());
      if (!buf.length || buf.length > 4 * 1048576) return;
      const sig = crypto.createHash('md5').update(buf).digest('hex');
      if (sig === clipLastImage) return;
      clipLastImage = sig;
      const img = nativeImage.createFromBuffer(buf);
      const size = img.isEmpty() ? { width: 0, height: 0 } : img.getSize();
      clipPush({ type: 'image', data: 'data:image/png;base64,' + buf.toString('base64'), bytes: buf.length, w: size.width, h: size.height });
    } catch { /* 剪贴板被别的进程占着时读会抛，下一轮再看 */ }
    finally { busy = false; }
  }, 900);
}

function pngClipItem(buf) {
  return new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) });
}

// ── 文件校验：一次读完，三种摘要一起算 ──

function hashFile(file, sender) {
  return new Promise((resolve) => {
    let st;
    try { st = fs.statSync(file); } catch { return resolve({ ok: false, why: '文件不存在' }); }
    if (!st.isFile()) return resolve({ ok: false, why: '这好像不是文件' });
    const md5 = crypto.createHash('md5');
    const sha1 = crypto.createHash('sha1');
    const sha256 = crypto.createHash('sha256');
    let got = 0;
    let last = 0;
    const rs = fs.createReadStream(file);
    rs.on('data', (b) => {
      md5.update(b); sha1.update(b); sha256.update(b);
      got += b.length;
      const now = Date.now();
      if (sender && !sender.isDestroyed() && now - last > 220) {
        last = now;
        sender.send('ducao:hash', { file, pct: st.size ? Math.min(99, Math.round(got / st.size * 100)) : 99 });
      }
    });
    rs.on('end', () => resolve({
      ok: true, path: file, name: path.basename(file), bytes: st.size, mtime: st.mtimeMs,
      md5: md5.digest('hex'), sha1: sha1.digest('hex'), sha256: sha256.digest('hex')
    }));
    rs.on('error', (e) => resolve({ ok: false, why: e.message }));
  });
}

function cpuSnapshot() {
  return os.cpus().map((c) => {
    const t = c.times;
    return { total: t.user + t.nice + t.sys + t.idle + t.irq, idle: t.idle };
  });
}

// os.freemem() 在 macOS 上只算完全空闲的页（32G 机器能报出 0.5G），
// 真正的"可用"要把 inactive 也算进来，所以这里直接读 vm_stat。
function memoryInfoRaw() {
  const total = os.totalmem();
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('vm_stat', { encoding: 'utf8' });
      const pg = Number((out.match(/page size of (\d+) bytes/) || [])[1]) || 16384;
      const pages = (label) => {
        const m = out.match(new RegExp(label + ':\\s+(\\d+)'));
        return m ? Number(m[1]) : 0;
      };
      const free = (pages('Pages free') + pages('Pages speculative')) * pg;
      const inactive = pages('Pages inactive') * pg;
      const available = Math.min(total, free + inactive);
      return { total, free, available, used: Math.max(0, total - available) };
    } catch { /* 没有 vm_stat 就退回 os.freemem */ }
  }
  if (process.platform === 'linux') {
    try {
      const mi = fs.readFileSync('/proc/meminfo', 'utf8');
      const kb = (k) => {
        const m = mi.match(new RegExp('^' + k + ':\\s+(\\d+) kB', 'm'));
        return m ? Number(m[1]) * 1024 : 0;
      };
      const available = kb('MemAvailable') || kb('MemFree');
      return { total, free: kb('MemFree'), available, used: Math.max(0, total - available) };
    } catch { /* 继续走通用分支 */ }
  }
  const free = os.freemem();
  return { total, free, available: free, used: Math.max(0, total - free) };
}

// vm_stat 是起子进程读的，首页系统面板 2 秒刷一次，没必要每轮都起一次；
// 缓存 2.5 秒，把子进程频率砍半，内存"可用"本来也是几秒一变。
let memCache = { at: 0, val: null };
function memoryInfo() {
  const now = Date.now();
  if (memCache.val && now - memCache.at < 2500) return memCache.val;
  const val = memoryInfoRaw();
  memCache = { at: now, val };
  return val;
}

let battCache = { at: 0, val: null, pctAt: 0, pct: null };

function batteryInfo() {
  const now = Date.now();
  // pmset 同样是子进程；电量百分比变化慢，5 秒一读足够。
  if (battCache.val && now - battCache.at < 5000) return battCache.val;
  let val = { present: false, pct: null, onAC: true, state: '', remaining: '' };
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' });
      const onAC = /'AC Power'/.test(out);
      const line = (out.match(/^\s*-\w*Battery[^\n]*$/m) || [])[0] || '';
      if (line && !/no battery/i.test(out)) {
        const pct = Number((line.match(/(\d+)%/) || [])[1]);
        const stateRaw = ((line.match(/%;\s*([^;]+);/) || [])[1] || '').trim();
        const state = /^finishing/i.test(stateRaw) ? 'finishing'
          : /^charging/i.test(stateRaw) ? 'charging'
            : /^discharging/i.test(stateRaw) ? 'discharging'
              : /^charged/i.test(stateRaw) ? 'charged'
                : /^AC attached/i.test(stateRaw) ? 'ac'
                  : /^not charging/i.test(stateRaw) ? 'not-charging' : '';
        const rem = (line.match(/(\d+:\d+)\s+remaining/) || [])[1] || '';
        val = { present: true, pct: Number.isFinite(pct) ? pct : null, onAC, state, remaining: rem };
      }
    } catch { /* pmset 不在就按没有电池算 */ }
  } else if (process.platform === 'win32') {
    let onAC = true;
    try { onAC = !powerMonitor.isOnBatteryPower(); } catch { onAC = true; }
    if (now - battCache.pctAt > 30000 || battCache.pct == null) {
      battCache.pctAt = now;
      try {
        const o = execFileSync('wmic', ['path', 'Win32_Battery', 'get', 'EstimatedChargeRemaining', '/value'], { encoding: 'utf8', windowsHide: true });
        const m = o.match(/EstimatedChargeRemaining=(\d+)/);
        battCache.pct = m ? Number(m[1]) : null;
      } catch { battCache.pct = null; }
    }
    if (battCache.pct != null) val = { present: true, pct: battCache.pct, onAC, state: onAC ? 'ac' : 'discharging', remaining: '' };
    else val = { present: false, pct: null, onAC, state: '', remaining: '' };
  } else {
    try {
      let pct = null, state = '';
      for (const b of ['BAT0', 'BAT1', 'BAT2']) {
        try {
          pct = Number(fs.readFileSync('/sys/class/power_supply/' + b + '/capacity', 'utf8').trim());
          state = fs.readFileSync('/sys/class/power_supply/' + b + '/status', 'utf8').trim().toLowerCase();
          break;
        } catch { /* 换下一个电池 */ }
      }
      if (pct != null) val = { present: true, pct, onAC: state === 'charging' || state === 'full', state, remaining: '' };
    } catch { /* 没电池 */ }
  }
  battCache = { ...battCache, at: now, val };
  return val;
}

// 首页系统面板每 2 秒拉一次；把上一次的 CPU 快照留着，间隔够就直接算差值，
// 不再每次都干等 420 ms，只有第一次（或隔太久）才现场采样。
let cpuPrev = null;

function cpuPctBetween(a, b) {
  let dt = 0, di = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dt += b[i].total - a[i].total;
    di += b[i].idle - a[i].idle;
  }
  return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - di / dt) * 100))) : 0;
}

async function cpuSample() {
  const now = Date.now();
  const snap = cpuSnapshot();
  const gap = cpuPrev ? now - cpuPrev.at : 0;
  // 间隔太短算不出差值；隔太久（面板关了很久）算出来的是"这半天平均"，也得现场重采。
  if (cpuPrev && gap >= 350 && gap <= 10000) {
    const pct = cpuPctBetween(cpuPrev.snap, snap);
    cpuPrev = { at: now, snap };
    return pct;
  }
  await new Promise((r) => setTimeout(r, 420));
  const after = cpuSnapshot();
  cpuPrev = { at: Date.now(), snap: after };
  return cpuPctBetween(snap, after);
}

async function sysInfo() {
  const cpuPct = await cpuSample();
  let disk = { total: 0, free: 0 };
  try {
    const st = fs.statfsSync(os.homedir());
    disk = { total: st.blocks * st.bsize, free: st.bfree * st.bsize };
  } catch { /* 某些文件系统不支持 statfs */ }
  let appMem = 0;
  try {
    appMem = app.getAppMetrics().reduce((s, m) => s + ((m.memory && m.memory.workingSetSize) || 0), 0) * 1024;
  } catch { /* 拿不到就算了 */ }
  const mem = memoryInfo();
  let battery = null;
  try { battery = batteryInfo(); } catch { battery = null; }
  let idle = 0;
  try { idle = powerMonitor.getSystemIdleTime(); } catch { idle = 0; }
  return {
    cpu: cpuPct,
    cores: os.cpus().length,
    cpuModel: (os.cpus()[0] || {}).model || '',
    memTotal: mem.total,
    memFree: mem.free,
    memUsed: mem.used,
    memAvailable: mem.available,
    appMem,
    diskTotal: disk.total,
    diskFree: disk.free,
    uptime: os.uptime(),
    load: os.loadavg(),
    host: os.hostname(),
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    battery,
    idle,
    recDir: dirOf('rec'),
    shotDir: dirOf('shot'),
    userData: app.getPath('userData')
  };
}

// ── 灵动岛：顶部居中的透明置顶胶囊，悬停黑色岛体展开面板 ──
// 移植自跨平台版（ducao-desktop）。折叠态窗口尺寸 == 岛体可见区，
// 不留透明留白，鼠标进入窗口即进入黑色岛体，杜绝透明区误触发展开。
const islandStore = require('./shared/store');
const { Pet: IslandPet } = require('./shared/pet');

let islandWindow = null;
let islandExpanded = false;
let islandPet = null;
let islandHoverTimer = null;
let islandLeaveTimer = null;

const ISLAND_SIZES = {
  notch:   { collapsed: [235, 52], expanded: [440, 560] },
  capsule: { collapsed: [196, 40], expanded: [420, 540] }
};

function islandSettings() {
  return islandStore.read('island-settings.json', {
    islandEnabled: true, islandForm: 'notch', islandScale: 1, islandOffset: 0
  });
}
function saveIslandSettings(s) { islandStore.write('island-settings.json', s); }

function islandBounds(expanded) {
  const s = islandSettings();
  const form = s.islandForm === 'capsule' ? 'capsule' : 'notch';
  const scale = Number(s.islandScale) || 1;
  const size = ISLAND_SIZES[form][expanded ? 'expanded' : 'collapsed'];
  const w = Math.round(size[0] * scale), h = Math.round(size[1] * scale);
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const x = Math.round(area.x + area.width / 2 - w / 2 + (Number(s.islandOffset) || 0));
  const y = process.platform === 'darwin' && form === 'capsule' ? area.y + 4 : display.bounds.y;
  return { x, y, width: w, height: h };
}

function createIslandWindow() {
  try {
    if (!islandSettings().islandEnabled) return;
    if (islandWindow && !islandWindow.isDestroyed()) return;
    if (!islandPet) islandPet = new IslandPet();
    const b = islandBounds(false);
    islandWindow = new BrowserWindow({
      ...b,
      transparent: true, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true, nodeIntegration: false, transparent: true
      }
    });
    islandWindow.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver', 0);
    islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
    islandWindow.loadFile(path.join(__dirname, 'island', 'island.html'));
    islandWindow.on('closed', () => { islandWindow = null; islandExpanded = false; });
    islandStore.logLine('island created');
  } catch (e) {
    console.error('[island] create failed:', e);
    islandStore.logLine('island create failed: ' + e.message);
  }
}

function setIslandExpanded(next) {
  if (!islandWindow || islandWindow.isDestroyed()) return;
  if (islandExpanded === next) return;
  islandExpanded = next;
  islandWindow.setBounds(islandBounds(next), false);
  islandWindow.webContents.send('island:expanded', next);
  islandStore.logLine('island ' + (next ? 'expand' : 'collapse'));
}
function resetIslandCollapse() { clearTimeout(islandLeaveTimer); islandLeaveTimer = null; }
function scheduleIslandCollapse() {
  clearTimeout(islandLeaveTimer);
  islandLeaveTimer = setTimeout(() => setIslandExpanded(false), 350);
}
function destroyIsland() {
  clearTimeout(islandHoverTimer); clearTimeout(islandLeaveTimer);
  if (islandWindow && !islandWindow.isDestroyed()) islandWindow.destroy();
  islandWindow = null; islandExpanded = false;
}

function registerIslandIPC() {
  ipcMain.handle('app:platform', () => process.platform);
  ipcMain.handle('settings:get', () => islandSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    const s = Object.assign(islandSettings(), patch);
    saveIslandSettings(s);
    if (islandWindow && !islandWindow.isDestroyed()) {
      islandWindow.setBounds(islandBounds(islandExpanded), false);
      islandWindow.webContents.send('island:settings', s);
    }
    return s;
  });
  if (!islandPet) islandPet = new IslandPet();
  ipcMain.handle('pet:state', () => islandPet.state());
  ipcMain.handle('pet:checkin', (_e, selected) => islandPet.checkIn(selected));
  ipcMain.handle('pet:pat', () => islandPet.pat());
  ipcMain.handle('pet:feed', (_e, food) => islandPet.feed(food));
  ipcMain.handle('pet:playIdle', () => islandPet.playIdle());

  ipcMain.handle('island:restart', () => { destroyIsland(); createIslandWindow(); });
  ipcMain.on('island-ready', () => {
    if (islandWindow) islandWindow.webContents.send('island:expanded', islandExpanded);
  });
  ipcMain.on('island-hover', () => {
    resetIslandCollapse();
    if (islandExpanded) return;
    clearTimeout(islandHoverTimer);
    islandHoverTimer = setTimeout(() => setIslandExpanded(true), 420);
  });
  ipcMain.on('island-leave', () => {
    clearTimeout(islandHoverTimer); islandHoverTimer = null;
    if (islandExpanded) scheduleIslandCollapse();
  });
  ipcMain.on('island-collapse', () => { resetIslandCollapse(); setIslandExpanded(false); });
}

// ── 菜单栏图标：关掉窗口 App 还在，点图标就能回来；录屏时显示"正在录" ──

function trayImage() {
  const file = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', file));
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function rebuildTrayMenu() {
  if (!tray) return;
  const recLabel = recState.active
    ? '录制中 ' + fmtClock(recState.seconds) + (recState.paused ? '（已暂停）' : '')
    : '';
  const template = [
    { label: '督导的软件 ' + APP_VERSION, enabled: false },
    { type: 'separator' },
    { label: '打开首页', click: () => showHome('proj') },
    { label: islandSettings().islandEnabled ? '关闭灵动岛' : '开启灵动岛', click: () => {
      const s = islandSettings();
      s.islandEnabled = !s.islandEnabled;
      saveIslandSettings(s);
      if (s.islandEnabled) createIslandWindow(); else destroyIsland();
      rebuildTrayMenu();
    } },
    { label: '重新加载灵动岛', click: () => {
      if (islandWindow && !islandWindow.isDestroyed()) islandWindow.reload();
      else createIslandWindow();
    } },
    ...(recState.active
      ? [
          { label: recLabel, enabled: false },
          { label: '回到录屏台', click: () => showHome('rec') },
          { label: '停止并保存', click: () => broadcast('ducao:rec-command', { cmd: 'stop' }) }
        ]
      : [{ label: '开始录屏…', click: () => showHome('rec') }]),
    { label: '截图…', click: () => showHome('shot') },
    { type: 'separator' },
    {
      label: '打开项目',
      submenu: SECTIONS.map((sec) => ({
        label: sec.label,
        submenu: PROJECTS.filter((p) => p.sec === sec.id).map((p) => ({ label: p.name, click: () => openProject(p.name) }))
      }))
    },
    { label: '剪贴板历史', click: () => showHome('clip') },
    { label: '计时器', click: () => showHome('timer') },
    { label: '系统状态', click: () => showHome('sys') },
    { label: '文件校验', click: () => showHome('hash') },
    { type: 'separator' },
    { label: '打开录制文件夹', click: () => shell.openPath(dirOf('rec')) },
    { label: '打开截图文件夹', click: () => shell.openPath(dirOf('shot')) },
    { label: '检查更新…', click: async () => {
      const s = await checkUpdate(true);
      invalidateSite();
      dialog.showMessageBox({ type: 'info', title: '检查更新', message: s.state === 'updated' ? '已更新到 ' + s.remoteRev : s.state === 'latest' ? '已是最新版' : '没能更新', detail: s.notes || ('当前版本 ' + (s.remoteRev || s.localRev)) });
    } },
    { label: '外观设置', click: () => showHome('app') },
    { type: 'separator' },
    { label: '退出督导的软件', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(recState.active ? '督导的软件 · 录制中 ' + fmtClock(recState.seconds) : '督导的软件');
}

function buildTray() {
  if (tray) return;
  try {
    tray = new Tray(trayImage());
    rebuildTrayMenu();
    tray.on('click', () => showHome());
  } catch (e) {
    tray = null;
    console.error('TRAY_FAIL ' + e.message);
  }
}

function info() {
  const meta = readJson(META) || {};
  const base = readJson(path.join(__dirname, 'baseline.json')) || {};
  const live = fileDigest(SITE);
  const bundled = fileDigest(BUNDLED);
  return {
    appVersion: APP_VERSION,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    osLabel: process.platform === 'darwin'
      ? 'macOS（Darwin ' + darwinMajor() + '）· 系统原生 vibrancy'
      : process.platform === 'win32'
        ? 'Windows ' + os.release() + ' · ' + (winBuild() >= 22621 ? '系统 DWM 亚克力' : '不支持亚克力，纯色底')
        : process.platform + ' ' + os.release(),
    tier: tier(),
    autoTier: autoTier(),
    material: settings.material,
    theme: settings.theme,
    dark: nativeTheme.shouldUseDarkColors,
    zoom: settings.zoom,
    alwaysOnTop: settings.alwaysOnTop,
    recDir: dirOf('rec'),
    shotDir: dirOf('shot'),
    sections: SECTIONS,
    projects: PROJECTS,
    recent: settings.recent,
    url: BASE_URL,
    localRev: currentRev(),
    remoteRev: status.remoteRev || '',
    state: status.state,
    notes: meta.notes || base.notes || '',
    updated: meta.updated || '',
    checkedAt: meta.checkedAt || '',
    fromUpdate: fs.existsSync(META),
    sitePath: SITE,
    siteBytes: live.bytes,
    siteMd5: live.md5,
    bundledBytes: bundled.bytes,
    bundledMd5: bundled.md5,
    userData: app.getPath('userData')
  };
}

function boot() {
  const w = homeWindow();
  w.loadFile(path.join(__dirname, 'launcher.html'));
  (async () => {
    seedSite();
    // 启动页不再被网络拖住：检查更新最多占 1.2 秒，剩下的在后台继续跑；
    // 真在下载时首页先开（状态胶囊照常显示进度），下完广播 updated，首页会自己刷新。
    const checking = checkUpdate(false);
    await Promise.race([checking, new Promise((r) => setTimeout(r, 1200))]);
    if (homeWin && !homeWin.isDestroyed()) showHome();
  })();
}

function buildMenu() {
  const target = () => BrowserWindow.getFocusedWindow() || homeWin;
  const template = [
    {
      label: '督导的软件',
      submenu: [
        {
          label: '检查更新',
          accelerator: 'CmdOrCtrl+Shift+U',
          click: async (item) => {
            item.enabled = false;
            const s = await checkUpdate(true);
            item.enabled = true;
            invalidateSite();
            if (s.state === 'updated') {
              dialog.showMessageBox(target(), { type: 'info', title: '已更新', message: '已更新到 ' + s.remoteRev, detail: (s.notes || '') + '\n' + (s.bytes || 0).toLocaleString() + ' 字节，下次打开项目就是新版。' });
            } else if (s.state === 'latest') {
              dialog.showMessageBox(target(), { type: 'info', title: '已是最新', message: '当前就是最新版 ' + (s.remoteRev || s.localRev), detail: '更新源：' + BASE_URL });
            } else {
              dialog.showMessageBox(target(), { type: 'warning', title: '没能更新', message: s.state === 'offline' ? '连不上更新服务器' : '更新失败', detail: (s.notes || '') + '\n继续用本地版本 ' + s.localRev + '，游戏照常能玩。' });
            }
          }
        },
        { label: '回到首页', accelerator: 'CmdOrCtrl+Shift+H', click: () => showHome() },
        {
          label: '打开项目',
          submenu: SECTIONS.map((sec) => ({
            label: sec.label,
            submenu: PROJECTS.filter((p) => p.sec === sec.id).map((p) => ({ label: p.name, click: () => openProject(p.name) }))
          }))
        },
        {
          label: '外观',
          submenu: [
            {
              label: '跟随系统',
              type: 'radio',
              checked: settings.theme === 'auto',
              click: () => setTheme('auto')
            },
            {
              label: '浅色',
              type: 'radio',
              checked: settings.theme === 'light',
              click: () => setTheme('light')
            },
            {
              label: '深色',
              type: 'radio',
              checked: settings.theme === 'dark',
              click: () => setTheme('dark')
            }
          ]
        },
        { type: 'separator' },
        { label: '打开存档位置', click: () => shell.openPath(app.getPath('userData')) },
        { label: '打开录制文件夹', click: () => shell.openPath(dirOf('rec')) },
        { label: '用浏览器打开网站', click: () => shell.openExternal(BASE_URL) },
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '工具',
      submenu: [
        { label: '录屏台', click: () => showHome('rec') },
        { label: '截图台', click: () => showHome('shot') },
        { label: '剪贴板历史', click: () => showHome('clip') },
        { label: '计时器', click: () => showHome('timer') },
        { label: '系统状态', click: () => showHome('sys') },
        { label: '文件校验', click: () => showHome('hash') }
      ]
    },
    {
      label: '项目',
      submenu: [
        { role: 'reload', label: '重新载入' },
        { role: 'forceReload', label: '强制重新载入' },
        { accelerator: 'F11', label: '全屏', click: () => { const w = target(); if (w) w.setFullScreen(!w.isFullScreen()); } },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      label: '关于',
      submenu: [{
        label: '督导的软件 ' + APP_VERSION,
        click: () => dialog.showMessageBox(target(), {
          type: 'info',
          title: '关于',
          message: '督导的软件 ' + APP_VERSION,
          detail: '内容版本：' + (status.remoteRev || status.localRev || '—') + '\n更新源：' + BASE_URL + '\n界面材质：' + tier() + '\n\n12 个项目全部离线可玩；联网时启动会自动查更新。'
        })
      }]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('ready', () => {
  // 初始化路径（app.getPath() 需要应用就绪）。
  const userData = app.getPath('userData');
  SITE = path.join(userData, 'site.html');
  META = path.join(userData, 'update-meta.json');
  BUNDLED = path.join(__dirname, 'site.html');
    SETTINGS = path.join(userData, 'settings.json');
    CLIPFILE = path.join(userData, 'clipboard.json');
    BASE_URL = readBaseUrl(); // userData 就绪后再读一次，确保能吃到 update-server.json
    REPO_BASE = BASE_URL.replace(/^https?:\/\/(ghfast\.top\/|gh-proxy\.com\/|ghproxy\.net\/)/, '');
    loadSettings();
  // 自愈：本地站点若被网页版 index.html 污染（无 const PROJECTS），或是被打进旧版
  // 站点（缺「督导MC启动器」这类新项目），用打包内置的最新站点恢复它，并清掉更新
  // 元数据，让它下次能从正确的清单重新更新。老用户升级安装包后 SITE 仍是旧文件，
  // 靠这段把 15 项目补齐到 16 项目。
  try {
    if (fs.existsSync(SITE) && fs.existsSync(BUNDLED)) {
      const head = fs.readFileSync(SITE);
      const polluted = head.indexOf(Buffer.from('const PROJECTS = ')) < 0;
      const outdated = head.indexOf(Buffer.from('督导MC启动器', 'utf8')) < 0;
      if (polluted || outdated) {
        fs.copyFileSync(BUNDLED, SITE);
        try { if (fs.existsSync(META)) fs.unlinkSync(META); } catch {}
        try { console.warn(polluted ? '[site] 本地站点被网页版覆盖，已从内置恢复' : '[site] 本地站点是旧版（缺新项目），已升级到内置 16 项目版'); } catch {}
      }
    }
  } catch {}
  // 灵动岛：独立的用户数据子目录，避免和站点/设置文件冲突。
  islandStore.setBaseDir(path.join(userData, 'island-data'));
  registerIslandIPC();
  createIslandWindow();
  // 外观跟随系统（或用户手动指定），页面和 vibrancy 都由系统外观驱动。
  applyTheme();
  nativeTheme.on('updated', () => {
    broadcast('ducao:theme', themeState());
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) applyMaterial(w);
  });
  setupCapture();
  if (process.env.DUCAO_OPENCHK) {
    // 自检：站点点项目 → 只开一个"只有该项目 HTML"的独立窗口（站点内嵌 iframe 不增长）；
    // 项目窗口里没有别的项目入口、点「返回站点」项目窗口关闭且站点窗口出现。
    const name = process.env.DUCAO_OPENCHK;
    const t0 = Date.now();
    const w = new BrowserWindow({ width: 1360, height: 860, show: false, webPreferences: { ...basePrefs(), offscreen: true } });
    const probe = '(function(){var fs=document.querySelectorAll("iframe"),m=0;for(var i=0;i<fs.length;i++){var s=fs[i].getAttribute("srcdoc")||"";if(s.length>m)m=s.length;}return {frames:fs.length,maxSrcdoc:m,title:document.title};})()';
    const viewProbe = '(function(){var f=document.querySelector("iframe"),b=document.getElementById("back");' +
      'return{path:location.pathname,search:location.search,title:document.title,frames:document.querySelectorAll("iframe").length,' +
      'src:f?f.getAttribute("src"):"",back:!!b,backText:b?b.textContent.replace(/\\s+/g," ").trim():"",entries:document.querySelectorAll("[data-open]").length};})()';
    const say = (tag, extra) => console.log('OPENCHK ' + tag + ' ' + JSON.stringify(Object.assign({ t: Date.now() - t0 }, extra || {})));
    const evalIn = async (wc, code) => {
      const hang = new Promise((r) => setTimeout(() => r({ ok: false, err: 'evaluate 卡住（页面主线程没空回来）' }), 12000));
      try { return await Promise.race([wc.executeJavaScript(code, true).then((v) => ({ ok: true, v })), hang]); }
      catch (e) { return { ok: false, err: String(e && e.message || e) }; }
    };
    w.webContents.on('console-message', (_e, _lvl, msg) => say('page', { msg: msg.slice(0, 160) }));
    w.webContents.once('dom-ready', async () => {
      say('domready');
      // 跟真实站点窗口一样先挂桥：把 [data-open] 的点击抢到独立窗口。
      await w.webContents.executeJavaScript(SITE_BRIDGE, true).catch(() => {});
      const before = await evalIn(w.webContents, probe);
      say('before', before);
      if (!before.ok) { app.exit(1); return; }
      const clicked = await evalIn(w.webContents, openSnippet(name));
      say('clicked', { name, clicked });
      if (!clicked.ok) { app.exit(1); return; }
      setTimeout(async () => {
        const map = projectSources();
        const hasProject = !!map && !!map[name];
        const pw = projectWins.get(name);
        const hasWindow = !!pw && !pw.isDestroyed();
        const after = await evalIn(w.webContents, probe);
        const view = hasWindow ? await evalIn(pw.webContents, viewProbe) : { ok: false, err: '没开项目窗口' };
        say('after', { hasProject, hasWindow, after, view });
        // 唯一可见的 frame 应该是 project.html 包着那一份项目文件；没有任何 data-open 入口。
        // iframe 必须指向 userData 里的绝对 file://（相对路径在 asar 里会 ERR_FILE_NOT_FOUND）。
        const srcPath = view.ok && /^file:\/\//.test(view.v.src) ? decodeURIComponent(view.v.src.replace(/^file:\/\//, '')) : '';
        const srcOk = !!srcPath && fs.existsSync(srcPath) && /\/projects\//.test(srcPath) && /\.html$/.test(srcPath);
        say('src', { src: view.ok ? view.v.src : '', exists: !!srcPath && fs.existsSync(srcPath) });
        const standalone = view.ok && view.v.frames === 1 && /\/project\.html$/.test(view.v.path) &&
          /[?&]u=/.test(view.v.search) && srcOk && view.v.entries === 0 &&
          view.v.back && view.v.title === name;
        // 返回站点：项目窗口关闭，站点窗口由 back() 重新拉起。
        const back = hasWindow ? await evalIn(pw.webContents, 'window.ducao.back(), "sent"') : { ok: false, err: '没开项目窗口' };
        await new Promise((r) => setTimeout(r, 1800));
        const projectGone = !projectWins.has(name) || projectWins.get(name).isDestroyed();
        const siteBack = !!siteWin && !siteWin.isDestroyed() && siteWin !== w && /\/site\.html$/.test(siteWin.webContents.getURL());
        say('back', { back, projectGone, siteBack, siteUrl: siteWin && !siteWin.isDestroyed() ? siteWin.webContents.getURL() : '' });
        const ok = clicked.v.ok && after.ok && after.v.maxSrcdoc === before.v.maxSrcdoc &&
          after.v.frames === before.v.frames && hasProject && hasWindow && standalone && projectGone && siteBack;
        say(ok ? 'PASS' : 'FAIL_CHECK');
        app.exit(ok ? 0 : 1);
      }, 4000);
    });
    w.webContents.on('did-fail-load', (_e, c, d, m) => { if (m) say('FAIL', { code: c, desc: d }); });
    setTimeout(() => { say('TIMEOUT'); app.exit(1); }, 45000);
    seedSite();
    w.loadFile(SITE);
    return;
  }
  if (process.env.DUCAO_SMOKE) {
    // 不开窗口的自检：只跑"种基线→查更新→（可能）下载并校验"这一段，把结果打到 stdout。
    (async () => {
      seedSite();
      const s = await checkUpdate(false);
      console.log('SMOKE ' + JSON.stringify(s));
      const i = info();
      console.log('SMOKE_INFO ' + JSON.stringify({ tier: i.tier, autoTier: i.autoTier, osLabel: i.osLabel, sections: i.sections.length, projects: i.projects.length, rev: i.localRev, siteBytes: i.siteBytes, siteMd5: i.siteMd5 }));
      app.quit();
    })();
    return;
  }
  if (process.env.DUCAO_RECCHK) {
    // 录屏链路自检：选源 → getDisplayMedia → MediaRecorder → 分块走 IPC 落盘，录 2.5 秒。
    const w = new BrowserWindow({ width: 900, height: 600, show: false, webPreferences: { ...basePrefs(), offscreen: true } });
    const recScript = `(async function () {
      const out = {};
      try {
        const srcs = await window.ducao.recSources();
        out.sources = srcs.length;
        const src = srcs.find((s) => s.kind === 'screen') || srcs[0];
        if (!src) throw new Error('没有可录的源');
        out.picked = src.kind + ' ' + src.name;
        await window.ducao.recPick(src.id);
        const mime = ['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp9,opus','video/webm']
          .find((m) => MediaRecorder.isTypeSupported(m)) || '';
        out.mime = mime;
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false });
        out.tracks = stream.getVideoTracks().map((t) => t.getSettings().width + 'x' + t.getSettings().height);
        const start = await window.ducao.recStart(mime.indexOf('mp4') >= 0 ? 'mp4' : 'webm');
        if (!start.ok) throw new Error(start.why);
        const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4000000 } : undefined);
        rec.ondataavailable = async (ev) => {
          if (!ev.data || !ev.data.size) return;
          const buf = await ev.data.arrayBuffer();
          await window.ducao.recChunk(new Uint8Array(buf));
          out.chunks = (out.chunks || 0) + 1;
        };
        rec.start(500);
        await new Promise((r) => setTimeout(r, 2500));
        await new Promise((r) => { rec.onstop = r; rec.stop(); });
        await new Promise((r) => setTimeout(r, 400));
        stream.getTracks().forEach((t) => t.stop());
        out.saved = await window.ducao.recStop();
        out.list = (await window.ducao.recList()).files.slice(0, 3);
      } catch (e) { out.err = String(e && e.message || e); }
      return out;
    })()`;
    w.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 1200));
      let res;
      try { res = await w.webContents.executeJavaScript(recScript, true); }
      catch (e) { res = { err: String(e && e.message || e) }; }
      console.log('RECCHK ' + JSON.stringify(res));
      app.exit(res && res.saved && res.saved.bytes > 0 ? 0 : 1);
    });
    setTimeout(() => { console.log('RECCHK TIMEOUT'); app.exit(1); }, 30000);
    seedSite();
    w.loadFile(path.join(__dirname, 'home.html'));
    return;
  }
  if (process.env.DUCAO_SHOT) {
    // 离屏截图自检：首页真渲染出来再抓一帧，窗口不会闪到桌面上。
    const out = process.env.DUCAO_SHOT;
    const h = Number(process.env.DUCAO_SHOT_H) || 800;
    const w = new BrowserWindow({ width: 1180, height: h, show: false, webPreferences: { ...basePrefs(), offscreen: true } });
    let shot = false;
    const grab = () => {
      if (shot) return;
      shot = true;
      w.webContents.capturePage().then((img) => {
        fs.writeFileSync(out, img.toPNG());
        console.log('SHOT ' + JSON.stringify({ file: out, bytes: fs.statSync(out).size, tier: tier() }));
        app.quit();
      }).catch((e) => { console.log('SHOT_FAIL ' + e.message); app.exit(1); });
    };
    w.webContents.on('did-finish-load', async () => {
      // DUCAO_SHOT_K=upd 之类：截图前先把侧栏点到那个视图，不然只能拍到默认的「探索」。
      const k = process.env.DUCAO_SHOT_K;
      if (k) await w.webContents.executeJavaScript(
        '(function(){var b=document.querySelector(\'.row[data-k="' + k + '"]\');if(b)b.click();return !!b;})()', true);
      setTimeout(grab, k ? 900 : 1500);
    });
    w.webContents.on('did-fail-load', (_e, c, d) => { console.log('SHOT_FAIL ' + c + ' ' + d); app.exit(1); });
    setTimeout(() => { if (!shot) { console.log('SHOT_FAIL 超时没抓到帧'); app.exit(1); } }, 15000);
    seedSite();
    w.loadFile(path.join(__dirname, 'home.html'));
    return;
  }
  if (process.env.DUCAO_SITECHK) {
    // 站点自检：软件里的站点必须看不到「下载软件」那一栏和它的面板。
    const w = new BrowserWindow({ width: 1360, height: 860, show: false, webPreferences: { ...basePrefs(), offscreen: true } });
    w.webContents.once('did-finish-load', async () => {
      await w.webContents.executeJavaScript(SITE_HIDE_DL, true).catch(() => {});
      const probe = '(function(){var vis=function(el){return el?getComputedStyle(el).display:"missing";};' +
        'var sw=document.querySelector(".switch-wrap"),dl=document.getElementById("dlPane");' +
        'return{style:!!document.getElementById("ducao-hide-dl"),switchExists:!!sw,switchDisplay:vis(sw),' +
        'dlExists:!!dl,dlDisplay:vis(dl)};})()';
      let r;
      try { r = await w.webContents.executeJavaScript(probe, true); } catch (e) { r = { err: e.message }; }
      const ok = r && r.style && r.switchDisplay === 'none' && (!r.dlExists || r.dlDisplay === 'none');
      console.log('SITECHK ' + JSON.stringify(r));
      app.exit(ok ? 0 : 1);
    });
    setTimeout(() => { console.log('SITECHK TIMEOUT'); app.exit(1); }, 30000);
    seedSite();
    w.loadFile(SITE);
    return;
  }
  if (process.env.DUCAO_SYSCHK) {
    // 系统状态自检：内存必须按"可用"口径算，电池要能读出百分比。
    sysInfo().then((s) => {
      console.log('SYSCHK ' + JSON.stringify({
        cpu: s.cpu, memTotal: s.memTotal, memFree: s.memFree, memUsed: s.memUsed,
        memAvailable: s.memAvailable, battery: s.battery
      }));
      const m = s.memAvailable > 0 && s.memUsed > 0 && s.memUsed + s.memAvailable <= s.memTotal * 1.02;
      const b = process.env.DUCAO_SYSCHK === 'nobatt' || (s.battery && (s.battery.present ? s.battery.pct != null : true));
      console.log('SYSCHK ' + (m && b ? 'PASS' : 'FAIL'));
      app.exit(m && b ? 0 : 1);
    });
    return;
  }
  if (process.env.DUCAO_CLIPCHK) {
    // 剪贴板自检：走真实的 watcher 轮询（Electron 45 改成了异步 Web Clipboard API）。
    const say = (tag, extra) => console.log('CLIPCHK ' + tag + ' ' + JSON.stringify(extra || {}));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    clipLoad();
    (async () => {
      let orig = '';
      try { orig = await clipboard.readText(); } catch { orig = ''; }
      clipEnabled = true;
      clipItems = []; clipLastText = ''; clipLastImage = '';
      startClipWatcher();
      try {
        const marker = 'clipchk-text-' + Date.now();
        await clipboard.write([new ClipboardItem({ 'text/plain': marker })]);
        await wait(1500);
        const t0 = clipItems[0];
        say('text', { items: clipItems.length, type: t0 && t0.type, match: !!(t0 && t0.text === marker) });
        const png = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==').toPNG();
        await clipboard.write([pngClipItem(png)]);
        await wait(1500);
        const i0 = clipItems[0];
        say('image', { items: clipItems.length, type: i0 && i0.type, bytes: i0 && i0.bytes, w: i0 && i0.w, h: i0 && i0.h });
        // 再走一遍页面会用到的两条 IPC：历史里点「复制」和截图台「复制到剪贴板」
        const w = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
        await w.loadURL('data:text/html,<meta charset="utf-8"><title>clipchk</title>');
        const w1 = await w.webContents.executeJavaScript(`window.ducao.clipWrite({ type: 'text', text: 'ipc-write-marker' })`);
        await wait(300);
        const gotText = (await clipboard.readText()) === 'ipc-write-marker';
        const pngUrl = await w.webContents.executeJavaScript(`(function () { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 4, 4); return c.toDataURL('image/png'); })()`);
        const w2 = await w.webContents.executeJavaScript(`window.ducao.shotCopy(${JSON.stringify(pngUrl)})`);
        const gotImg = await clipboard.has('image/png');
        w.destroy();
        say('ipc', { write: !!(w1 && w1.ok), got: gotText, shot: !!(w2 && w2.ok), img: gotImg });
        const ok = !!(t0 && t0.type === 'text' && t0.text === marker && i0 && i0.type === 'image' && i0.bytes > 0 && w1 && w1.ok && gotText && w2 && w2.ok && gotImg);
        say(ok ? 'PASS' : 'FAIL');
        try { await clipboard.write([new ClipboardItem({ 'text/plain': orig || '' })]); } catch { /* 还原不了就算了 */ }
        app.exit(ok ? 0 : 1);
      } catch (e) {
        say('ERR', { msg: String((e && e.message) || e) });
        app.exit(1);
      }
    })();
    return;
  }
  if (process.env.DUCAO_TRAYCHK) {
    // 菜单栏常驻自检：托盘建得起来、主题三档切换不抛、关窗退到菜单栏后还能叫回来。
    const say = (tag, extra) => console.log('TRAYCHK ' + tag + ' ' + JSON.stringify(extra || {}));
    clipLoad(); buildTray(); boot();
    setTimeout(async () => {
      say('boot', { tray: !!tray, wins: BrowserWindow.getAllWindows().length });
      const info0 = { theme: settings.theme, dark: nativeTheme.shouldUseDarkColors };
      for (const t of ['dark', 'light', 'auto']) {
        setTheme(t);
        say('theme', { set: t, dark: nativeTheme.shouldUseDarkColors, source: nativeTheme.themeSource });
      }
      const w = homeWin;
      w.close();
      await new Promise((r) => setTimeout(r, 700));
      say('close', { destroyed: !w || w.isDestroyed(), tray: !!tray, wins: BrowserWindow.getAllWindows().length });
      showHome();
      await new Promise((r) => setTimeout(r, 1000));
      const back = !!homeWin && !homeWin.isDestroyed() && homeWin.isVisible();
      say('reopen', { visible: back, first: info0 });
      say(back && tray ? 'PASS' : 'FAIL');
      app.exit(back && tray ? 0 : 1);
    }, 3500);
    return;
  }
  clipLoad();
  startClipWatcher();
  buildMenu();
  buildTray();
  boot();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) boot(); else showHome(); });
});
// 关掉所有窗口不退出：App 留在菜单栏，点图标就回来。
app.on('window-all-closed', () => { if (!tray) app.quit(); });
app.on('before-quit', () => {
  quitting = true;
  if (clipTimer) { clearInterval(clipTimer); clipTimer = null; }
  clearTimeout(islandHoverTimer); clearTimeout(islandLeaveTimer);
  if (tray) { tray.destroy(); tray = null; }
});

ipcMain.handle('ducao:status', () => status);
ipcMain.handle('ducao:info', () => info());
ipcMain.handle('ducao:check', async () => { const s = await checkUpdate(true); invalidateSite(); return s; });
ipcMain.handle('ducao:enter', () => showHome());
ipcMain.handle('ducao:open', (_e, name) => (name ? openProject(name) : showSite(null)));
ipcMain.handle('ducao:openProject', (_e, name) => openProject(name));
ipcMain.on('ducao:back', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) w.close();
  showSite(null);
});
ipcMain.handle('ducao:restore', () => restoreBundled());
ipcMain.handle('ducao:settings', (_e, patch) => {
  const before = settings.theme;
  settings = normalize({ ...settings, ...patch });
  saveSettings();
  broadcast('ducao:settings', settings);
  if (before !== settings.theme) applyTheme();
  else for (const w of BrowserWindow.getAllWindows()) applyMaterial(w);
  buildMenu();
  return settings;
});
ipcMain.handle('ducao:reveal', (_e, what) => shell.openPath(what === 'userData' ? app.getPath('userData') : SITE));
ipcMain.handle('ducao:browser', () => shell.openExternal(BASE_URL));
ipcMain.handle('ducao:privacy', (_e, kind) => openPrivacy(kind));

// 录屏／截图
ipcMain.handle('rec:sources', () => sourceList());
ipcMain.handle('rec:pick', (_e, id) => { pendingSource = String(id || ''); return { ok: !!pendingSource }; });
ipcMain.handle('rec:start', (_e, ext) => startRecording(ext));
ipcMain.handle('rec:chunk', (_e, chunk) => {
  if (!recSession) return 0;
  const buf = Buffer.from(chunk);
  recSession.stream.write(buf);
  recSession.bytes += buf.length;
  return recSession.bytes;
});
ipcMain.handle('rec:stop', () => finalizeRecording());
ipcMain.handle('rec:list', () => listRecordings());
ipcMain.handle('rec:reveal', (_e, file) => {
  const dir = dirOf('rec');
  if (file && path.resolve(file).startsWith(path.resolve(dir))) shell.showItemInFolder(file);
  else shell.openPath(dir);
  return { ok: true };
});
ipcMain.on('rec:state', (_e, s) => {
  const wasActive = recState.active;
  recState = {
    active: !!s.active,
    paused: !!s.paused,
    seconds: Number(s.seconds) || 0,
    file: s.file || ''
  };
  if (tray) {
    tray.setToolTip(recState.active ? '督导的软件 · 录制中 ' + fmtClock(recState.seconds) : '督导的软件');
    if (wasActive !== recState.active) rebuildTrayMenu();
  }
});

ipcMain.handle('shot:save', (_e, payload) => {
  try {
    const m = /^data:image\/png;base64,(.+)$/.exec(String(payload && payload.data || ''));
    if (!m) return { ok: false, why: '截图数据不对' };
    const buf = Buffer.from(m[1], 'base64');
    const dir = dirOf('shot');
    const base = '截图 ' + stamp();
    let file = path.join(dir, base + '.png');
    let n = 2;
    while (fs.existsSync(file)) file = path.join(dir, base + ' (' + n++ + ').png');
    fs.writeFileSync(file, buf);
    return { ok: true, file, dir, bytes: buf.length };
  } catch (e) {
    return { ok: false, why: e.message };
  }
});
ipcMain.handle('shot:copy', async (_e, dataUrl) => {
  try {
    const img = nativeImage.createFromDataURL(String(dataUrl || ''));
    if (img.isEmpty()) return { ok: false, why: '截图数据不对' };
    const buf = img.toPNG();
    await clipboard.write([pngClipItem(buf)]);
    return { ok: true, bytes: buf.length };
  } catch (e) {
    return { ok: false, why: e.message };
  }
});
ipcMain.handle('shot:reveal', (_e, file) => {
  const dir = dirOf('shot');
  if (file && path.resolve(file).startsWith(path.resolve(dir))) shell.showItemInFolder(file);
  else shell.openPath(dir);
  return { ok: true };
});

// 剪贴板历史
ipcMain.handle('clip:list', () => ({ enabled: clipEnabled, items: clipItems }));
ipcMain.handle('clip:toggle', (_e, enabled) => {
  clipEnabled = !!enabled;
  clipSave();
  clipBroadcast({ action: 'state', enabled: clipEnabled });
  return { ok: true, enabled: clipEnabled };
});
ipcMain.handle('clip:write', async (_e, item) => {
  try {
    if (item && item.type === 'image' && item.data) {
      const img = nativeImage.createFromDataURL(item.data);
      if (!img.isEmpty()) await clipboard.write([pngClipItem(img.toPNG())]);
    } else {
      const t = String((item && item.text) || '');
      await clipboard.write([new ClipboardItem({ 'text/plain': t })]);
      clipLastText = t;
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, why: e.message };
  }
});
ipcMain.handle('clip:remove', (_e, id) => {
  clipItems = clipItems.filter((i) => i.id !== id);
  clipSave();
  clipBroadcast({ action: 'remove', id });
  return { ok: true };
});
ipcMain.handle('clip:fav', (_e, id) => {
  const it = clipItems.find((i) => i.id === id);
  if (it) it.fav = !it.fav;
  clipSave();
  clipBroadcast({ action: 'fav', id, fav: it ? it.fav : false });
  return { ok: true, fav: it ? it.fav : false };
});
ipcMain.handle('clip:clear', () => {
  clipItems = [];
  clipSave();
  clipBroadcast({ action: 'clear' });
  return { ok: true };
});

// 系统状态／文件校验
ipcMain.handle('sys:info', () => sysInfo());
ipcMain.handle('file:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], title: '选择要校验的文件' });
  return { ok: !r.canceled, files: r.canceled ? [] : r.filePaths };
});
ipcMain.handle('file:hash', (e, file) => hashFile(String(file || ''), e.sender));
