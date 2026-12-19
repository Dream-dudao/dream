const { contextBridge, ipcRenderer, webUtils } = require('electron');

function text(s) {
  const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
  switch (s.state) {
    case 'checking': return '正在检查更新…';
    case 'downloading': return '正在下载新版 ' + mb(s.bytes || 0) + '：已收 ' + (s.mb || 0).toFixed(1) + ' MB';
    case 'updated': return '已更新到 ' + s.remoteRev + '（' + mb(s.bytes || 0) + '）' + (s.notes ? ' · ' + s.notes : '');
    case 'latest': return '已是最新版 ' + (s.remoteRev || s.localRev) + ' · 16 个项目离线也能玩';
    case 'offline': return '没联网，玩的是本地版本 ' + s.localRev + ' · ' + (s.notes || '');
    case 'error': return '这次没更新成：' + (s.notes || '未知原因') + ' · 仍用本地版本';
    default: return '';
  }
}

contextBridge.exposeInMainWorld('ducao', {
  status: () => ipcRenderer.invoke('ducao:status'),
  info: () => ipcRenderer.invoke('ducao:info'),
  check: () => ipcRenderer.invoke('ducao:check'),
  enter: () => ipcRenderer.invoke('ducao:enter'),
  open: (name) => ipcRenderer.invoke('ducao:open', name),
  openProject: (name) => ipcRenderer.invoke('ducao:openProject', name),
  back: () => ipcRenderer.send('ducao:back'),
  restore: () => ipcRenderer.invoke('ducao:restore'),
  setSettings: (patch) => ipcRenderer.invoke('ducao:settings', patch),
  reveal: (what) => ipcRenderer.invoke('ducao:reveal', what),
  browser: () => ipcRenderer.invoke('ducao:browser'),
  privacy: (kind) => ipcRenderer.invoke('ducao:privacy', kind),

  // ── 灵动岛（island.html 专用桥接）──
  // 通用调用与订阅：island.js 用 api.call(channel) / api.on(channel, cb)。
  call: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, cb) => {
    const wrapped = (_e, ...args) => cb(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  islandReady: () => ipcRenderer.send('island-ready'),
  islandHover: () => ipcRenderer.send('island-hover'),
  islandLeave: () => ipcRenderer.send('island-leave'),
  islandCollapse: () => ipcRenderer.send('island-collapse'),

  onStatus: (cb) => {
    ipcRenderer.on('ducao:status', (_e, s) => cb(s));
    ipcRenderer.invoke('ducao:status').then(cb);
  },
  onSettings: (cb) => ipcRenderer.on('ducao:settings', (_e, s) => cb(s)),
  onMaterial: (cb) => ipcRenderer.on('ducao:material', (_e, m) => cb(m)),
  onTheme: (cb) => ipcRenderer.on('ducao:theme', (_e, t) => cb(t)),

  // 录屏／截图
  recSources: () => ipcRenderer.invoke('rec:sources'),
  recPick: (id) => ipcRenderer.invoke('rec:pick', id),
  recStart: (ext) => ipcRenderer.invoke('rec:start', ext),
  recChunk: (buf) => ipcRenderer.invoke('rec:chunk', buf),
  recStop: () => ipcRenderer.invoke('rec:stop'),
  recList: () => ipcRenderer.invoke('rec:list'),
  recReveal: (file) => ipcRenderer.invoke('rec:reveal', file),
  recState: (s) => ipcRenderer.send('rec:state', s),
  onRecCommand: (cb) => ipcRenderer.on('ducao:rec-command', (_e, c) => cb(c)),
  shotSave: (payload) => ipcRenderer.invoke('shot:save', payload),
  shotCopy: (dataUrl) => ipcRenderer.invoke('shot:copy', dataUrl),
  shotReveal: (file) => ipcRenderer.invoke('shot:reveal', file),

  // 剪贴板历史
  clipList: () => ipcRenderer.invoke('clip:list'),
  clipToggle: (on) => ipcRenderer.invoke('clip:toggle', on),
  clipWrite: (item) => ipcRenderer.invoke('clip:write', item),
  clipRemove: (id) => ipcRenderer.invoke('clip:remove', id),
  clipFav: (id) => ipcRenderer.invoke('clip:fav', id),
  clipClear: () => ipcRenderer.invoke('clip:clear'),
  onClip: (cb) => ipcRenderer.on('ducao:clip', (_e, p) => cb(p)),

  // 系统状态／文件校验
  sysInfo: () => ipcRenderer.invoke('sys:info'),
  filePick: () => ipcRenderer.invoke('file:pick'),
  fileHash: (file) => ipcRenderer.invoke('file:hash', file),
  onHash: (cb) => ipcRenderer.on('ducao:hash', (_e, p) => cb(p)),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  text
});

// 站点页面（不是启动页、首页、项目外壳）才挂这条状态提示；那三个页面自己有完整文案，别叠两层。
// 只挂顶层 frame：preload 会在 iframe 里也执行，项目内容不该被塞一条更新提示。
if (window.top === window && !/\/(launcher|home|project|island)\.html$/.test(location.pathname)) {
  const show = (s) => {
    let el = document.getElementById('ducao-badge');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ducao-badge';
      el.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;max-width:52vw;' +
        'padding:7px 12px;border-radius:9px;font:12px/1.5 -apple-system,"PingFang SC",sans-serif;' +
        'color:#dfe6cf;background:rgba(18,22,17,.82);border:1px solid rgba(196,204,120,.34);' +
        'box-shadow:0 6px 22px rgba(0,0,0,.35);cursor:pointer;transition:opacity .5s;pointer-events:auto';
      el.addEventListener('click', () => { el.style.opacity = '0'; });
      document.body.appendChild(el);
    }
    el.textContent = text(s);
    el.style.opacity = '1';
    clearTimeout(el.__t);
    el.__t = setTimeout(() => { el.style.opacity = '0'; }, 9000);
  };
  window.addEventListener('DOMContentLoaded', () => {
    ipcRenderer.invoke('ducao:status').then((s) => { if (s.state !== 'idle') show(s); });
    ipcRenderer.on('ducao:status', (_e, s) => { if (document.getElementById('ducao-badge')) show(s); });
  });
}
