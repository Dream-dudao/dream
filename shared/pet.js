// 宠物状态与互动（从 Mac 版 PetStore.swift 移植，数值与规则保持一致）
const store = require('./store');

const MOODS = {
  happy: '开心', excited: '兴奋', sleepy: '犯困', hungry: '饿了',
  love: '喜欢', angry: '生气', bored: '无聊', sad: '难过'
};

const FOODS = {
  carrot: { name: '胡萝卜', affection: 3, desc: '脆脆的日常口粮', color: '#e8933a' },
  apple:  { name: '苹果',   affection: 3, desc: '甜甜的水果',     color: '#e0483a' },
  fish:   { name: '小鱼干', affection: 6, desc: '很久没吃的高级货', color: '#3e86d8' },
  cookie: { name: '曲奇',   affection: 4, desc: '下午茶点心',     color: '#a06e4a' },
  cake:   { name: '蛋糕',   affection: 8, desc: '节日才有的惊喜', color: '#dc7aa8' },
  milk:   { name: '牛奶',   affection: 2, desc: '暖胃的小杯牛奶', color: '#6fc2b0' },
  bone:   { name: '骨头',   affection: 5, desc: '磨牙 best friend', color: '#d8b83e' },
  candy:  { name: '糖果',   affection: 1, desc: '太甜了，少吃点', color: '#a66ccd' }
};

const MOOD_LINES = {
  happy: '陪着我吧～', excited: '好开心！', sleepy: '有点困了…',
  hungry: '肚子饿了，喂点东西吧', love: '最喜欢你了～', angry: '哼，不理你了',
  bored: '好无聊，陪我玩会儿？', sad: '你是不是把我忘了…'
};

const DAILY_CHOICES = ['carrot', 'apple', 'milk', 'bone', 'cookie'];
const DAILY_QUOTA = 2;

function dateKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function defaultSave() {
  return {
    affection: 20, inventory: {}, checkInStreak: 0, totalCheckIns: 0,
    lastCheckIn: '', lastFed: Date.now(), lastPlay: Date.now(),
    bestHoops: 0, totalHoops: 0, bestMole: 0, bestCatch: 0
  };
}

class Pet {
  constructor() {
    const raw = store.read('pet.json', null);
    this.save = Object.assign(defaultSave(), raw || {});
    this.mood = 'happy';
    this.lastAction = '你好呀！';
    this.lastReward = [];
    this.moodUntil = 0;
    this.rapidPats = 0;
    this.lastPatAt = 0;
    this.lastInteraction = Math.max(this.save.lastFed, this.save.lastPlay);
    this._timer = setInterval(() => this.refresh(), 15000);
    this.refresh();
  }

  state() {
    return {
      mood: this.mood, moodLabel: MOODS[this.mood], line: this.lastAction,
      affection: this.save.affection, inventory: { ...this.save.inventory },
      streak: this.save.checkInStreak, totalCheckIns: this.save.totalCheckIns,
      canCheckIn: this.save.lastCheckIn !== dateKey(),
      lastReward: this.lastReward,
      bestHoops: this.save.bestHoops, totalHoops: this.save.totalHoops,
      bestMole: this.save.bestMole, bestCatch: this.save.bestCatch
    };
  }

  persist() { store.write('pet.json', this.save); }

  get affection() { return this.save.affection; }
  set affection(v) { this.save.affection = v; }

  addAffection(amount) {
    if (!amount) return;
    if (amount < 0) { this.affection = Math.max(0, this.affection + amount); return; }
    const a = this.affection;
    const factor = a < 35 ? 1.0 : a < 60 ? 0.55 : a < 80 ? 0.25 : a < 95 ? 0.1 : 0.03;
    const gain = Math.round(amount * factor);
    this.affection = Math.min(100, this.affection + gain);
  }

  flash(mood, line, seconds = 3.5) {
    this.mood = mood;
    this.lastAction = line;
    this.moodUntil = Date.now() + seconds * 1000;
    clearTimeout(this._resetWork);
    this._resetWork = setTimeout(() => this.refresh(), seconds * 1000);
  }

  checkIn(selected = []) {
    const today = dateKey();
    if (today === this.save.lastCheckIn) {
      this.lastAction = '今天已经领过啦，明天再来～';
      return { rewards: [], state: this.state() };
    }
    const yesterday = dateKey(new Date(Date.now() - 86400000));
    this.save.checkInStreak = this.save.lastCheckIn === yesterday ? this.save.checkInStreak + 1 : 1;
    this.save.lastCheckIn = today;
    this.save.totalCheckIns += 1;

    let rewards = selected.filter(f => DAILY_CHOICES.includes(f)).slice(0, DAILY_QUOTA);
    if (!rewards.length) rewards = ['carrot', 'apple'];
    const streak = this.save.checkInStreak;
    if (streak >= 3) rewards.push('fish');
    if (streak >= 7) rewards.push('cake');
    if (streak >= 14) rewards.push('candy');
    for (const f of rewards) this.save.inventory[f] = (this.save.inventory[f] || 0) + 1;
    this.lastReward = rewards;
    this.lastInteraction = Date.now();
    this.persist();
    this.flash('excited', `打卡成功！领到 ${rewards.length} 份食物～`);
    return { rewards, state: this.state() };
  }

  pat() {
    const now = Date.now();
    this.rapidPats = (now - this.lastPatAt < 1200) ? this.rapidPats + 1 : 1;
    this.lastPatAt = now;
    this.lastInteraction = now;
    if (this.rapidPats >= 6) {
      this.rapidPats = 0;
      this.affection = Math.max(0, this.affection - 1);
      this.persist();
      this.flash('angry', '一直摸一直摸，烦啦！', 5);
      return this.state();
    }
    this.addAffection(1);
    this.persist();
    this.flash('love', '好舒服～蹭蹭你 ♥');
    return this.state();
  }

  feed(food) {
    if (!FOODS[food]) return { ok: false, state: this.state() };
    if ((this.save.inventory[food] || 0) <= 0) {
      this.lastAction = `没有${FOODS[food].name}了，打卡可以领哦`;
      return { ok: false, state: this.state() };
    }
    this.save.inventory[food] -= 1;
    this.save.lastFed = Date.now();
    this.lastInteraction = Date.now();
    if (food === 'candy') {
      this.affection = Math.max(0, this.affection - 1);
      this.persist();
      this.flash('angry', '太甜啦，不想吃这个…', 4);
    } else {
      this.addAffection(FOODS[food].affection);
      this.persist();
      this.flash(FOODS[food].affection >= 6 ? 'excited' : 'love', `好吃！谢谢你的${FOODS[food].name}～`);
    }
    return { ok: true, state: this.state() };
  }

  react(good, line, gain = 1) {
    this.save.lastPlay = Date.now();
    this.lastInteraction = Date.now();
    if (good) this.addAffection(gain);
    this.persist();
    this.flash(good ? 'excited' : (Math.random() < 0.5 ? 'bored' : 'sad'), line);
    return this.state();
  }

  finishGame(kind, score) {
    const key = { shoot: 'bestHoops', mole: 'bestMole', catchFood: 'bestCatch' }[kind];
    if (!key) return this.state();
    const isBest = score > this.save[key];
    if (isBest) this.save[key] = score;
    if (kind === 'shoot' && score > (this.save.totalHoops || 0)) this.save.totalHoops = score;
    this.persist();
    if (isBest && score > 0) this.flash('love', `新纪录 ${score}！你最棒啦 ♥`, 4.5);
    else if (score >= 8) this.flash('excited', `${score} 分！好厉害，再来一局？`, 4.5);
    else this.flash('happy', `这局 ${score} 分，陪我玩就很开心～`, 4.5);
    return this.state();
  }

  playIdle() {
    this.lastInteraction = Date.now();
    this.save.lastPlay = Date.now();
    this.addAffection(2);
    this.persist();
    this.flash('happy', '哈哈哈，好痒！');
    return this.state();
  }

  baseMood() {
    const now = Date.now();
    const sinceFed = now - this.save.lastFed;
    const sincePlay = now - this.save.lastPlay;
    const sinceTouch = now - this.lastInteraction;
    const H = 3600000;
    if (sinceTouch > 12 * H && this.affection < 35) return 'sad';
    if (sinceFed > 8 * H) return 'hungry';
    if (sinceTouch > 2 * H) return 'bored';
    if (sincePlay > 3 * H) return 'sleepy';
    return 'happy';
  }

  refresh() {
    if (Date.now() < this.moodUntil) return;
    const next = this.baseMood();
    if (this.mood !== next) {
      this.mood = next;
      this.lastAction = MOOD_LINES[next];
    }
  }
}

module.exports = { Pet, FOODS, MOODS, DAILY_CHOICES };
