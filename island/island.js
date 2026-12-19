(function () {
  const api = window.ducao;
  const $ = (id) => document.getElementById(id);
  const island = $('island');
  const panel = $('panel');
  const glance = $('glance');

  let settings = { islandForm: 'notch' };
  let platform = '';

  // ── 时钟 ──
  function tickClock() {
    const d = new Date();
    $('clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // ── 形态 ──
  function applyForm() {
    const capsule = settings.islandForm === 'capsule';
    island.classList.toggle('notch', !capsule);
    island.classList.toggle('capsule', capsule);
    panel.classList.toggle('capsule', capsule);
    $('formVal').textContent = capsule ? '胶囊' : '刘海';
  }

  // ── 宠物 ──
  async function refreshPet() {
    const s = await api.call('pet:state');
    $('petLine').textContent = `${s.moodLabel} · ${s.line}`;
    $('affVal').textContent = `${s.affection} / 100`;
    $('affBar').style.width = s.affection + '%';
    $('streakVal').textContent = s.streak + ' 天';
    renderFoods(s.inventory);
  }

  const FOOD_ICONS = { carrot: '🥕', apple: '🍎', fish: '🐟', cookie: '🍪', cake: '🎂', milk: '🥛', bone: '🦴', candy: '🍬' };
  const FOOD_NAMES = { carrot: '胡萝卜', apple: '苹果', fish: '小鱼干', cookie: '曲奇', cake: '蛋糕', milk: '牛奶', bone: '骨头', candy: '糖果' };

  function renderFoods(inventory) {
    const box = $('foods');
    box.innerHTML = '';
    for (const [key, icon] of Object.entries(FOOD_ICONS)) {
      const n = inventory[key] || 0;
      const el = document.createElement('div');
      el.className = 'food' + (n === 0 ? ' zero' : '');
      el.innerHTML = `<span class="n">${icon}</span>${FOOD_NAMES[key]}<br>×${n}`;
      el.onclick = async () => {
        const r = await api.call('pet:feed', key);
        if (r.ok) await refreshPet();
        else $('petLine').textContent = lineOf(r) || '没有这种食物了';
      };
      box.appendChild(el);
    }
  }

  // ── 频谱动画（ unfolding 时在音乐页跳动，纯视觉）──
  const spectrum = $('spectrum');
  const bars = [];
  for (let i = 0; i < 24; i++) {
    const b = document.createElement('i');
    spectrum.appendChild(b);
    bars.push(b);
  }
  let spectrumTimer = null;
  let playing = false;
  function startSpectrum() {
    if (spectrumTimer) return;
    spectrumTimer = setInterval(() => {
      const t = Date.now() / 1000;
      bars.forEach((b, i) => {
        const h = playing
          ? 5 + Math.abs(Math.sin(t * 3.2 + i * 0.55) * Math.cos(t * 1.7 + i * 0.23)) * 26
          : 5;
        b.style.height = h.toFixed(0) + 'px';
      });
    }, 90);
  }
  function stopSpectrum() {
    if (!spectrumTimer) return;
    clearInterval(spectrumTimer);
    spectrumTimer = null;
    bars.forEach((b) => { b.style.height = '5px'; });
  }

  // ── 音乐页：Electron 端拿不到系统正在播放的媒体信息，这里只做外观占位 ──
  // 若主进程后续提供媒体通道，可在此处接真实曲目/进度/歌词。
  let demoPos = 0;
  let demoTimer = null;
  function setPlaying(on) {
    playing = on;
    $('playBtn').textContent = on ? '⏸' : '▶';
    if (on) {
      if (!demoTimer) demoTimer = setInterval(() => {
        demoPos = (demoPos + 1) % 297;
        updateSeek();
      }, 1000);
    } else if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
  }
  function updateSeek() {
    const pct = (demoPos / 297) * 100;
    $('seekFill').style.width = pct + '%';
    $('seekKnob').style.left = pct + '%';
    $('tCur').textContent = `${Math.floor(demoPos / 60)}:${String(demoPos % 60).padStart(2, '0')}`;
    $('tDur').textContent = '4:57';
  }

  $('playBtn').onclick = () => setPlaying(!playing);
  $('prevBtn').onclick = () => { demoPos = 0; updateSeek(); };
  $('nextBtn').onclick = () => { demoPos = 0; updateSeek(); };
  $('seekFill').parentElement.onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    demoPos = Math.max(0, Math.min(297, Math.round(((e.clientX - r.left) / r.width) * 297)));
    updateSeek();
  };
  updateSeek();

  // ── 图标栏切换 ──
  document.querySelectorAll('.ico-btn[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.ico-btn[data-tab]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      $('sec-' + btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'pet') refreshPet();
    };
  });

  $('btnCollapse').onclick = () => api.islandCollapse();

  // ── 宠物按钮 ──
  // 主进程各 pet:* 处理器的返回结构不统一：checkIn 返回 {rewards,state}，
  // pat/playIdle 返回 state() 本身（含 line），feed 返回 {ok,state}。
  // 统一从这里取台词：优先顶层的 line，其次 state.line，最后回退 state() 的 lastAction。
  function lineOf(r) {
    if (!r) return '';
    if (typeof r.line === 'string' && r.line) return r.line;
    if (r.state && typeof r.state.line === 'string' && r.state.line) return r.state.line;
    return '';
  }
  $('btnCheckin').onclick = async () => {
    const r = await api.call('pet:checkin', ['carrot', 'apple']);
    $('petLine').textContent = lineOf(r) || '打卡成功！';
    await refreshPet();
  };
  $('btnPat').onclick = async () => {
    const r = await api.call('pet:pat');
    $('petLine').textContent = lineOf(r);
    await refreshPet();
  };
  $('btnPlay').onclick = async () => {
    const r = await api.call('pet:playIdle');
    $('petLine').textContent = lineOf(r);
    await refreshPet();
  };
  $('btnForm').onclick = async () => {
    settings = await api.call('settings:set', { islandForm: settings.islandForm === 'notch' ? 'capsule' : 'notch' });
    applyForm();
  };

  // ── 悬停展开 / 收起（沿用原有窗口热点逻辑）──
  document.addEventListener('mouseenter', () => api.islandHover());
  document.addEventListener('mouseleave', () => api.islandLeave());

  api.on('island:expanded', (expanded) => {
    panel.classList.toggle('show', expanded);
    glance.style.opacity = expanded ? '0' : '1';
    if (expanded) {
      refreshPet();
      startSpectrum();
    } else {
      stopSpectrum();
    }
  });

  api.on('island:settings', (s) => { settings = s; applyForm(); });

  // ── 启动 ──
  async function init() {
    tickClock();
    setInterval(tickClock, 10000);
    settings = await api.call('settings:get');
    platform = await api.call('app:platform');
    $('platformVal').textContent = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : platform;
    applyForm();
    await refreshPet();
    api.islandReady();
  }
  init();
})();
