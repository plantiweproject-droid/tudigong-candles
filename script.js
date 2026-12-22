'use strict';

/* =========================================================
   《土地公陪你吹蠟燭》V2
   - 只有玩家透過麥克風真實吹氣才會熄滅蠟燭
   - 土地公只做同步吹氣動畫，不會自己熄蠟燭
   - 一口連續吹氣 = 一個吹氣事件，依「最高強度 + 持續時間」決定可熄幾根
   ========================================================= */

// ================== 可調整參數（測試時主要調這裡） ==================
// 土地公吹氣影片（5 秒）的分段，單位：秒。換影片時依實際動作調整。
const VIDEO = {
  START_AT: 1.7,     // 玩家開始吹 → 從這裡播（跳過前面慢慢吸氣，反應比較快）：身體前傾、嘟嘴
  LOOP_START: 2.3,   // 持續吹氣段落：玩家一直吹就在這兩個時間點之間重複
  LOOP_END: 3.7,
  RELEASE_AT: 3.9,   // 玩家停了 → 從這裡播到結尾：放鬆回到原本姿勢
};

const CONFIG = {
  TOTAL: 18,              // 蠟燭總數
  ROUND_SECONDS: 20,      // 每局秒數；0 = 不限時（但不限時就一定會吹滿 18 根）

  CALIBRATE_MS: 1200,     // 開始前錄多久環境音當基準
  NOISE_MULT: 2.5,        // 吹氣門檻 = 環境音 RMS × 這個倍數
  MIN_RMS: 0.012,         // 門檻最低值，避免很安靜的房間太敏感

  // 頻譜平坦度：吹氣是「沙沙的」寬頻雜訊（數值高），
  // 說話、唱歌、音樂有明顯音高（數值低）。用來擋掉非吹氣聲音。
  FLATNESS_MIN: 0.05,

  // 強度級距：目前音量 ÷ 門檻
  LEVELS: { weak: 1.0, medium: 1.5, strong: 2.5, very: 4.0 },

  START_MS: 120,          // 吹氣特徵要連續出現多久，才成立一次吹氣事件
  END_MS: 180,            // 訊號中斷多久，視為這口氣結束
  COOLDOWN_MS: 600,       // 一口氣結束後的冷卻時間，期間不判定新吹氣
  STEP_MS: 350,           // 同一口氣每多吹這麼久，可在該級距內多熄一根
  STAGGER_MS: 90,         // 一次熄多根時，每根之間的間隔（視覺用）
};

// 每個強度級距一口氣可熄滅的數量 [最少, 最多]
const BUDGET = {
  weak:   [0, 0],   // 微弱：只搖晃火焰
  medium: [1, 2],
  strong: [2, 4],
  very:   [4, 6],
};

const BLESSINGS = [
  [0, 3,   '慢慢來，好運會來！'],
  [4, 8,   '福氣正在累積中！'],
  [9, 13,  '今年一定順順利利！'],
  [14, 17, '福氣滿滿，心想事成！'],
  [18, 18, '十八根全滅，好運大滿貫！'],
];

// ================== DOM ==================
const $ = id => document.getElementById(id);
const els = {
  stage: $('frame'), tdg: $('frame'), candles: $('flames'),
  score: $('score'), scoreText: $('scoreText'), remain: $('remain'),
  hint: $('hint'), meter: $('meterBar'), timer: $('timerBar'),
  start: $('start'), result: $('result'), finalScore: $('finalScore'),
  blessing: $('blessing'), replay: $('replay'), debug: $('debug'),
};

// 網址加 ?debug=1 會顯示即時數值，方便現場調參數
const QS = new URLSearchParams(location.search);
const DEBUG = QS.has('debug');
// 網址加 ?sens=1.5 可以讓吹氣更容易觸發（數字越大越敏感），現場不用改程式
const SENS = Math.min(4, Math.max(0.25, parseFloat(QS.get('sens')) || 1));
els.debug.hidden = !DEBUG;

// ================== 蠟燭 ==================
let candles = [];   // { el, lit, front, dist }
let order = [];     // 熄滅順序
let score = 0;

// 每根蠟燭「燭芯頂端」在圖片上的位置（%，以圖片左上角為 0,0）
// 換了場景圖就要重新標：網址加 ?edit=1，依序點 18 根燭芯，按「套用」即可
const DEFAULT_WICKS = [
  // 後排 10 根（左→右）
  [34.34, 76.19], [37.6, 75.33], [41.02, 74.91], [44.43, 74.63], [48.11, 74.41],
  [51.86, 74.36], [55.73, 74.63], [59.31, 74.91], [62.76, 75.37], [65.92, 76.07],
  // 前排 8 根（左→右）
  [35.74, 77.67], [39.71, 78.12], [43.62, 78.49], [47.59, 78.73],
  [51.95, 78.82], [56.15, 78.58], [60.16, 78.16], [63.48, 77.67],
];
const WICK_KEY = 'tudigong-wicks-v2';   // 換場景圖就改版本號，舊的標記才不會套到新圖
function loadWicks() {
  try {
    const saved = JSON.parse(localStorage.getItem(WICK_KEY));
    if (Array.isArray(saved) && saved.length === CONFIG.TOTAL) return saved;
  } catch (e) { /* 忽略 */ }
  return DEFAULT_WICKS;
}

function buildCandles() {
  els.candles.innerHTML = '';
  candles = [];
  const wicks = loadWicks();
  const ys = wicks.map(w => w[1]);
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  wicks.forEach(([x, y], i) => {
    const el = document.createElement('div');
    el.className = 'candle';
    el.style.left = x + '%';
    el.style.top = y + '%';
    el.style.setProperty('--dir', (0.8 + (i % 3) * 0.2).toFixed(2));
    el.innerHTML = '<div class="flame"></div>';
    els.candles.appendChild(el);
    candles.push({ el, lit: true, front: y > midY, dist: Math.abs(x - 50) });
  });
  // 熄滅順序固定：離玩家最近的前排先，從中間往兩邊
  order = [...candles].sort((a, b) => (b.front - a.front) || (a.dist - b.dist));
}

function updateScore() {
  els.score.textContent = String(score).padStart(2, '0');
  els.scoreText.textContent = score;
  els.remain.textContent = CONFIG.TOTAL - score;
}

// 每根蠟燭只會熄滅、計分一次
function extinguishNext() {
  const c = order.find(c => c.lit);
  if (!c) return;
  c.lit = false;
  c.el.classList.add('out');
  const smoke = document.createElement('div');
  smoke.className = 'smoke';
  c.el.appendChild(smoke);
  setTimeout(() => smoke.remove(), 1600);
  score++;
  updateScore();
  if (score >= CONFIG.TOTAL) endGame();
}

// ================== 麥克風 ==================
let audioCtx = null, analyser = null, stream = null, timeBuf, freqBuf;

async function openMic() {
  if (!window.isSecureContext) throw new Error('INSECURE');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('UNSUPPORTED');

  // iPhone 規定 AudioContext 要在點擊當下建立
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  audioCtx.resume();

  // 關掉降噪 / 自動增益，不然吹氣聲會被當成雜訊濾掉
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  await audioCtx.resume();

  const src = audioCtx.createMediaStreamSource(stream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.2;
  src.connect(analyser);
  timeBuf = new Float32Array(analyser.fftSize);
  freqBuf = new Float32Array(analyser.frequencyBinCount);
}

function closeMic() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (audioCtx) audioCtx.close();
  stream = audioCtx = analyser = null;
}

// 回傳 RMS 音量與頻譜平坦度
function analyse() {
  analyser.getFloatTimeDomainData(timeBuf);
  let sq = 0;
  for (let i = 0; i < timeBuf.length; i++) sq += timeBuf[i] * timeBuf[i];
  const rms = Math.sqrt(sq / timeBuf.length);

  analyser.getFloatFrequencyData(freqBuf);
  const binHz = audioCtx.sampleRate / analyser.fftSize;
  const lo = Math.max(1, Math.floor(100 / binHz));
  const hi = Math.min(freqBuf.length - 1, Math.floor(4000 / binHz));
  let logSum = 0, linSum = 0, n = 0;
  for (let i = lo; i <= hi; i++) {
    // 乘上頻率做「預強調」：吹氣的風切聲低頻特別重，補償後才看得出它是寬頻雜訊
    const p = Math.pow(10, Math.max(freqBuf[i], -140) / 10) * (i * binHz / 1000);
    logSum += Math.log(p);
    linSum += p;
    n++;
  }
  const flatness = n && linSum > 0 ? Math.exp(logSum / n) / (linSum / n) : 0;
  return { rms, flatness };
}

// 錄一段環境音，取第 80 百分位數當噪音基準
function calibrate(ms) {
  return new Promise(resolve => {
    const vals = [];
    const end = performance.now() + ms;
    (function step() {
      vals.push(analyse().rms);
      if (performance.now() < end) requestAnimationFrame(step);
      else {
        vals.sort((a, b) => a - b);
        resolve(vals[Math.floor(vals.length * 0.8)] || 0);
      }
    })();
  });
}

function micErrorText(e) {
  switch (e.name === 'Error' ? e.message : e.name) {
    case 'INSECURE':        return '需要 HTTPS 網址才能使用麥克風（電腦本機請用 localhost）';
    case 'UNSUPPORTED':     return '這個瀏覽器不支援麥克風，請用 Safari 或 Chrome 開啟';
    case 'NotAllowedError': return '麥克風權限被拒絕了，請在瀏覽器設定允許後再試一次';
    case 'NotFoundError':   return '找不到麥克風';
    default:                return '麥克風無法啟動，請用 Safari 或 Chrome 開啟再試一次';
  }
}

// ================== 吹氣事件判定 ==================
const LEVEL_ORDER = ['none', 'weak', 'medium', 'strong', 'very'];

let playing = false, threshold = 1, smooth = 0;
let state = 'idle';            // idle → pending → blowing → cooldown → idle
let pendingStart = 0, lastValid = 0, cooldownUntil = 0;
let ev = null;                 // 目前這口氣 { start, peak, counted }
let owed = 0, lastOutAt = 0;   // 已判定要熄、但還在依序播放的數量
let roundEnd = 0, blowCount = 0;

function levelOf(ratio) {
  const L = CONFIG.LEVELS;
  if (ratio >= L.very) return 'very';
  if (ratio >= L.strong) return 'strong';
  if (ratio >= L.medium) return 'medium';
  if (ratio >= L.weak) return 'weak';
  return 'none';
}

// 這口氣到目前為止「最多可以熄幾根」
function budgetFor(e, now) {
  const [min, max] = BUDGET[e.peak] || [0, 0];
  if (max === 0) return 0;
  const extra = Math.floor(Math.max(0, now - e.start - CONFIG.START_MS) / CONFIG.STEP_MS);
  return Math.min(max, min + extra);
}

function tick(now) {
  if (!playing) return;

  const { rms, flatness } = analyse();
  smooth += (rms - smooth) * 0.4;
  const ratio = smooth / threshold;
  const isBlowSound = ratio >= CONFIG.LEVELS.weak && flatness >= CONFIG.FLATNESS_MIN;
  const level = isBlowSound ? levelOf(ratio) : 'none';

  switch (state) {
    case 'idle':
      if (isBlowSound) { state = 'pending'; pendingStart = now; }
      break;

    case 'pending':
      if (!isBlowSound) state = 'idle';
      else if (now - pendingStart >= CONFIG.START_MS) {
        state = 'blowing';
        ev = { start: pendingStart, peak: level, counted: 0 };
        lastValid = now;
        blowCount++;
      }
      break;

    case 'blowing':
      if (isBlowSound) {
        lastValid = now;
        if (LEVEL_ORDER.indexOf(level) > LEVEL_ORDER.indexOf(ev.peak)) ev.peak = level;
        const b = budgetFor(ev, now);
        if (b > ev.counted) {           // 只加「新增」的額度，不會重複計分
          owed += b - ev.counted;
          ev.counted = b;
        }
      } else if (now - lastValid > CONFIG.END_MS) {
        state = 'cooldown';
        cooldownUntil = now + CONFIG.COOLDOWN_MS;
      }
      break;

    case 'cooldown':
      if (now >= cooldownUntil) state = 'idle';
      break;
  }

  // 依序熄滅（每根都來自真實吹氣事件）
  if (owed > 0 && now - lastOutAt >= CONFIG.STAGGER_MS) {
    owed--;
    lastOutAt = now;
    extinguishNext();
    if (!playing) return;
  }

  // 視覺回饋
  renderFlames(isBlowSound ? ratio : 0);
  tdgAnim.update(state === 'blowing');
  els.meter.style.width = isBlowSound ? Math.min(100, ratio / CONFIG.LEVELS.very * 100) + '%' : '0%';
  const hint = state === 'blowing' ? '土地公陪你一起吹！' : '請對著麥克風吹氣！';
  if (els.hint.textContent !== hint) els.hint.textContent = hint;

  // 計時
  if (CONFIG.ROUND_SECONDS > 0) {
    const left = roundEnd - now;
    els.timer.style.width = Math.max(0, left / (CONFIG.ROUND_SECONDS * 1000) * 100) + '%';
    if (left <= 0) { endGame(); return; }
  }

  if (DEBUG) {
    els.debug.textContent =
      `RMS ${rms.toFixed(3)}  門檻 ${threshold.toFixed(3)}  倍數 ${ratio.toFixed(2)}\n` +
      `平坦度 ${flatness.toFixed(3)}（需 ≥ ${CONFIG.FLATNESS_MIN}）\n` +
      `狀態 ${state}  目前強度 ${level}  本口最高 ${ev ? ev.peak : '-'}\n` +
      `第 ${blowCount} 口氣  待熄 ${owed}`;
  }

  requestAnimationFrame(tick);
}

// 微弱：輕微傾斜；中等：明顯傾斜；強烈以上：劇烈晃動
function renderFlames(ratio) {
  const L = CONFIG.LEVELS;
  let lean = 0;
  if (ratio >= L.weak) lean = 8 + Math.min(1, (ratio - L.weak) / (L.strong - L.weak)) * 24;
  els.stage.style.setProperty('--lean', lean.toFixed(1) + 'deg');
  els.stage.style.setProperty('--stretch', (1 - lean / 100).toFixed(2));
  els.stage.classList.toggle('gust', ratio >= L.strong);
}

// ================== 遊戲流程 ==================
// ================== 土地公吹氣影片 ==================
// 影片頭尾都是平常姿勢，暫停在第 0 秒時跟靜態圖一模一樣。
// 玩家開始吹 → 從頭播（吸氣→吹）；一直吹 → 在 LOOP 段落重複；停止 → 播完放鬆段後停回第 0 秒。
const tdgAnim = (() => {
  const v = $('tdgVideo');
  let ready = false, wantBlow = false;
  if (v) {
    const markReady = () => { if (ready) return; ready = true; v.currentTime = 0; v.classList.add('ready'); };
    v.addEventListener('loadeddata', markReady);
    if (v.readyState >= 2) markReady();   // 影片可能在程式執行前就已載好
    v.addEventListener('error', () => v.remove());
    v.addEventListener('ended', () => { v.pause(); v.currentTime = 0; });
    v.addEventListener('timeupdate', () => {
      // 還在吹氣就留在吹氣段落
      if (wantBlow && v.currentTime >= VIDEO.LOOP_END) v.currentTime = VIDEO.LOOP_START;
    });
  }
  return {
    // iOS 需要在使用者點擊時先播一次影片才允許之後自動播放
    unlock() {
      if (!v) return;
      const p = v.play();
      if (p) p.then(() => { v.pause(); v.currentTime = 0; }).catch(() => {});
    },
    update(blowing) {
      if (!v || !ready) { els.tdg.classList.toggle('blowing', blowing); return; }
      if (blowing && !wantBlow) {
        wantBlow = true;
        // 已經在放鬆段或停著 → 從吸氣開始；若還在吹氣段就接著吹
        if (v.paused || v.currentTime < VIDEO.START_AT || v.currentTime > VIDEO.LOOP_END) v.currentTime = VIDEO.START_AT;
        v.play().catch(() => {});
      } else if (!blowing && wantBlow) {
        wantBlow = false;
        // 直接跳到放鬆段，播完會自動停回第 0 秒
        if (v.currentTime < VIDEO.RELEASE_AT) v.currentTime = VIDEO.RELEASE_AT;
      }
    },
  };
})();

// ================== 開場待機動畫 ==================
// 三支影片頭尾都等於場景靜態圖，所以能直接接著播、隨時淡回靜態圖
const idleAnim = (() => {
  const CLIPS = ['assets/idle-a.mp4', 'assets/idle-c.mp4', 'assets/idle-b.mp4'];
  // idle-b 鏡頭會橫移：蛋糕往右移了多少（畫面寬度 %），每 0.25 秒一筆，讓火焰跟著走。換影片要重量
  const PAN = [
    ...Array(26).fill(0),
    .56, 2.78, 7.5, 14.44, 22.78, 29.72, 38.06, 46.39, 52.78, 54.72, 55.83,
    56.11, 56.11, 56.39, 56.11, 56.11, 56.11, 56.11, 56.39, 56.39, 56.39, 56.11, 56.11, 56.11, 56.39, 56.11, 56.39, 56.39,
    ...Array(16).fill(56.11),
    55.56, 54.72, 53.06, 50.56, 49.72, 45.83, 41.39, 36.67, 31.11, 26.67, 21.67, 16.94, 13.61, 8.33, 5.28, 2.5, .56,
  ];
  const v = $('idleVideo');
  let i = 0, on = false;

  function follow() {
    if (!on) return;
    let x = 0;
    if (v.src.endsWith('idle-b.mp4')) {
      const t = v.currentTime * 4, k = Math.floor(t);
      const a = PAN[k] || 0, b = PAN[k + 1] || 0;
      x = a + (b - a) * (t - k);
    }
    els.candles.style.transform = x ? `translateX(${x}%)` : '';
    requestAnimationFrame(follow);
  }
  function load() { v.src = CLIPS[i]; v.play().catch(() => {}); }   // 不能自動播放時，就停在靜態圖
  v.addEventListener('playing', () => { if (on) v.classList.add('on'); });
  v.addEventListener('ended', () => { i = (i + 1) % CLIPS.length; load(); });

  return {
    play() {
      if (on || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      on = true;
      load();
      requestAnimationFrame(follow);
    },
    stop() {
      on = false;
      v.pause();
      v.classList.remove('on');
      els.candles.style.transform = '';
    },
  };
})();

async function startGame() {
  idleAnim.stop();
  tdgAnim.unlock();
  els.start.hidden = true;
  els.result.hidden = true;
  buildCandles();
  score = 0; owed = 0; ev = null; state = 'idle'; blowCount = 0; smooth = 0;
  updateScore();
  els.timer.style.width = '100%';

  try {
    await openMic();
  } catch (e) {
    console.error(e);
    closeMic();
    els.hint.textContent = micErrorText(e);
    els.start.textContent = '再試一次';
    els.start.hidden = false;
    idleAnim.play();
    return;
  }

  els.hint.textContent = '保持安靜一下，正在校正環境音…';
  const base = await calibrate(CONFIG.CALIBRATE_MS);
  threshold = Math.max(base * CONFIG.NOISE_MULT, CONFIG.MIN_RMS) / SENS;

  els.hint.textContent = '請對著麥克風吹氣！';
  playing = true;
  lastOutAt = 0;
  roundEnd = performance.now() + CONFIG.ROUND_SECONDS * 1000;
  requestAnimationFrame(tick);
}

function blessingFor(n) {
  const row = BLESSINGS.find(([lo, hi]) => n >= lo && n <= hi);
  return row ? row[2] : BLESSINGS[0][2];
}

function endGame() {
  if (!playing) return;
  playing = false;
  closeMic();                                 // 停止麥克風偵測
  tdgAnim.update(false);                      // 土地公停止吹氣（影片播完放鬆段回到原姿勢）
  renderFlames(0);
  els.meter.style.width = '0%';

  const allOut = score >= CONFIG.TOTAL;
  els.hint.textContent = allOut ? '全部吹熄！' : '時間到！';
  els.finalScore.textContent = score;
  els.blessing.textContent = '土地公說：' + blessingFor(score);
  celebrate(allOut);
  setTimeout(() => { els.result.hidden = false; }, 700);
}

els.start.onclick = startGame;
els.replay.onclick = startGame;

// ================== 彩帶與煙火 ==================
const fx = $('fx');
const g = fx.getContext('2d');
// 彩帶顏色取自參考圖色票：珊瑚紅、鈷藍、芥末黃、奶油白、天空藍、粉紅
const COLORS = ['#d9705a', '#2c43a0', '#c99a52', '#f6ecd8', '#7fa3d1', '#e8a7b2'];
let parts = [], fxRunning = false;

function resizeFx() {
  const dpr = window.devicePixelRatio || 1;
  fx.width = innerWidth * dpr;
  fx.height = innerHeight * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resizeFx);
resizeFx();

const pick = arr => arr[Math.floor(Math.random() * arr.length)];

function ensureFx() {
  if (!fxRunning) { fxRunning = true; requestAnimationFrame(drawFx); }
}

function burst(x, y) {
  const color = pick(COLORS);
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 4;
    parts.push({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
                 life: 1, decay: 0.012 + Math.random() * 0.01, color, size: 2.5 });
  }
  ensureFx();
}

function confettiRain(n) {
  for (let i = 0; i < n; i++) {
    parts.push({ kind: 'paper', x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.5,
                 vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3,
                 rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.2,
                 size: 6 + Math.random() * 5, color: pick(COLORS), life: 1, decay: 0.004 });
  }
  ensureFx();
}

function celebrate(big) {
  confettiRain(big ? 160 : 80);
  const n = big ? 6 : 2;
  for (let i = 0; i < n; i++) {
    setTimeout(() => burst(innerWidth * (0.2 + Math.random() * 0.6),
                           innerHeight * (0.15 + Math.random() * 0.3)), i * 350);
  }
}

function drawFx() {
  g.clearRect(0, 0, innerWidth, innerHeight);
  for (const p of parts) {
    if (p.kind === 'spark') {
      p.vx *= 0.98;
      p.vy = p.vy * 0.98 + 0.05;
    } else {
      p.vy = Math.min(p.vy + 0.05, 4);
      p.vx += Math.sin(p.y / 30) * 0.05;
      p.rot += p.vr;
    }
    p.x += p.vx;
    p.y += p.vy;
    p.life -= p.decay;

    g.globalAlpha = Math.max(0, p.life);
    g.fillStyle = p.color;
    if (p.kind === 'spark') {
      g.beginPath();
      g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      g.fill();
    } else {
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      g.restore();
    }
  }
  g.globalAlpha = 1;
  parts = parts.filter(p => p.life > 0 && p.y < innerHeight + 40);
  if (parts.length) requestAnimationFrame(drawFx);
  else { fxRunning = false; g.clearRect(0, 0, innerWidth, innerHeight); }
}

// ================== 畫面等比縮放 ==================
// 整個遊戲是一張跟場景圖同比例（1536×2720 → 390×691）的直式畫面，等比縮放到任何螢幕，蠟燭位置才不會跑掉
const frame = $('frame');
function fitFrame() {
  // 高度一定完整放進螢幕；手機比較長時，左右最多裁掉約 7%，讓蛋糕大一點
  const s = Math.min(innerHeight / 691, innerWidth * 1.15 / 390);
  frame.style.transform = `translate(-50%, -50%) scale(${s})`;
}
addEventListener('resize', fitFrame);
fitFrame();

// ================== 燭芯標記模式（?edit=1） ==================
if (new URLSearchParams(location.search).has('edit')) {
  const panel = $('editPanel');
  const out = $('editOut');
  const pts = [];
  panel.hidden = false;
  els.start.hidden = true;
  els.candles.hidden = true;
  const dots = document.createElement('div');
  dots.className = 'edit-dots';
  frame.appendChild(dots);
  const render = () => {
    dots.innerHTML = pts.map(([x, y], i) =>
      `<span style="left:${x}%;top:${y}%">${i + 1}</span>`).join('');
    out.value = JSON.stringify(pts);
    $('editCount').textContent = `${pts.length} / ${CONFIG.TOTAL}`;
  };
  frame.addEventListener('click', e => {
    if (e.target.closest('#editPanel') || pts.length >= CONFIG.TOTAL) return;
    const r = frame.getBoundingClientRect();
    pts.push([+((e.clientX - r.left) / r.width * 100).toFixed(2),
              +((e.clientY - r.top) / r.height * 100).toFixed(2)]);
    render();
  });
  $('editUndo').onclick = () => { pts.pop(); render(); };
  $('editApply').onclick = () => {
    if (pts.length !== CONFIG.TOTAL) { alert(`要點滿 ${CONFIG.TOTAL} 根`); return; }
    localStorage.setItem(WICK_KEY, JSON.stringify(pts));
    location.href = location.pathname;
  };
  $('editReset').onclick = () => { localStorage.removeItem(WICK_KEY); location.href = location.pathname; };
  render();
}

// ================== 初始化 ==================
buildCandles();
updateScore();
if (!QS.has('edit')) idleAnim.play();
