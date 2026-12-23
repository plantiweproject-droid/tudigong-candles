'use strict';

/* =========================================================
   《土地公陪你吹蠟燭》v6 展場版
   - 流程由 game-state.js 的狀態機控制，可長時間無人值守連續運作
   - 啟動：說「生日快樂」、按開始按鈕，或工作人員按空白鍵
   - 只有玩家透過麥克風真實吹氣才會熄滅蠟燭（?admin=1 的模擬除外）
   ========================================================= */

// ================== 固定參數（沿用 v5，難度不變） ==================
// 土地公吹氣影片（5 秒）的分段，單位：秒。換影片時依實際動作調整。
const VIDEO = {
  START_AT: 1.7,     // 玩家開始吹 → 從這裡播（跳過前面慢慢吸氣，反應比較快）：身體前傾、嘟嘴
  LOOP_START: 2.3,   // 持續吹氣段落：玩家一直吹就在這兩個時間點之間重複
  LOOP_END: 3.7,
  RELEASE_AT: 3.9,   // 玩家停了 → 從這裡播到結尾：放鬆回到原本姿勢
};

const CONFIG = {
  TOTAL: 18,
  FADE_MS: 400,           // 與 .idle-video 的淡出時間一致
  CALIBRATE_MS: 1200,     // 開始前錄多久環境音當基準
  NEUTRAL_MS: 300,        // 點完蠟燭後要先安靜這麼久，才接受第一口氣（避免祝賀聲被當成吹氣）
  LEVELS: { weak: 1.0, medium: 1.5, strong: 2.5, very: 4.0 },   // 目前音量 ÷ 門檻
  START_MS: 120,          // 吹氣特徵要連續出現多久，才成立一次吹氣事件
  END_MS: 180,            // 訊號中斷多久，視為這口氣結束
  COOLDOWN_MS: 600,       // 一口氣結束後的冷卻時間
  STEP_MS: 350,           // 同一口氣每多吹這麼久，可在該級距內多熄一根
  STAGGER_MS: 90,         // 一次熄多根時的間隔（視覺用）
};

// 每個強度級距一口氣可熄滅的數量 [最少, 最多]
const BUDGET = {
  weak:   [0, 0],   // 微弱：只搖晃火焰
  medium: [1, 2],
  strong: [2, 4],
  very:   [4, 6],
};

// ================== DOM ==================
const $ = id => document.getElementById(id);
const els = {
  stage: $('frame'), tdg: $('frame'), candles: $('flames'),
  remain: $('remain'), timeLeft: $('timeLeft'), timeTip: $('timeTip'), countdown: $('countdown'), hint: $('hint'),
  start: $('start'), result: $('result'), debug: $('debug'), cake: $('cakeVideo'),
  setup: $('micSetup'), error: $('deviceError'), errorText: $('deviceErrorText'), retry: $('deviceRetry'),
};

const QS = new URLSearchParams(location.search);
const DEBUG = QS.has('debug');
const EDIT_MODE = QS.has('edit');
const PREVIEW = QS.get('preview') === '1';          // 版面編輯器的預覽框：只提供函式，不啟動流程
const RESULT_PREVIEW = QS.get('resultPreview') === '1';   // 結算預覽：不啟動流程、不開麥克風
window.SHENKA_ADMIN = QS.get('admin') === '1';
const URL_SENS = parseFloat(QS.get('sens'));        // ?sens=1.5 優先於設定值
els.debug.hidden = !DEBUG;

let cfg = ShenkaConfig.load();
const sens = () => Math.min(4, Math.max(0.25, URL_SENS || cfg.sens));
const game = ShenkaState.createGame(onEnter);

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
    el.className = 'candle unlit';   // 進入遊戲才點火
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
  els.remain.textContent = CONFIG.TOTAL - score;
}

// 最後 3 秒收起小字，在原位置改顯示大字
function showTime(sec) {
  els.timeLeft.textContent = sec;
  els.timeTip.classList.toggle('last', sec <= 3);
  els.countdown.textContent = sec >= 1 && sec <= 3 ? sec : '';
}

// 熄一根。只有 PLAYING 狀態能呼叫得到分數
function extinguishOne() {
  const c = order.find(c => c.lit);
  if (!c) return;
  c.lit = false;
  c.el.classList.add('out');
  const smoke = document.createElement('div');
  smoke.className = 'smoke';
  c.el.appendChild(smoke);
  game.later(1600, () => smoke.remove());
  score++;
  updateScore();
}

// ================== 模組 ==================
const mic = createMicrophone({ getDeviceId: () => cfg.deviceId, onFault: msg => deviceFault(msg) });
const voice = ShenkaVoice.createVoiceRecognizer({
  Recognition: window.SpeechRecognition || window.webkitSpeechRecognition,
  onMatch: () => requestGameStart('voice'),
  onStatus: () => { if (game.state === 'IDLE') showIdleUi(); },
});

function micErrorText(e) {
  switch (e.name === 'Error' ? e.message : e.name) {
    case 'INSECURE':        return '需要 HTTPS 網址才能使用麥克風（電腦本機請用 localhost）';
    case 'UNSUPPORTED':     return '這個瀏覽器不支援麥克風，請用 Safari 或 Chrome 開啟';
    case 'NotAllowedError': return '麥克風權限被拒絕了，請在瀏覽器設定允許後再試一次';
    case 'NotFoundError':   return '找不到麥克風';
    case 'SUSPENDED':       return '瀏覽器暫停了音訊，請點一下「重試」';
    default:                return '麥克風無法啟動，請用 Safari 或 Chrome 開啟再試一次';
  }
}

// ================== 吹氣事件判定 ==================
const LEVEL_ORDER = ['none', 'weak', 'medium', 'strong', 'very'];
let det, owed, lastOutAt, smooth, deadline, raf = 0, threshold = cfg.minRms;
let round = {};
let lastReading = { rms: 0, flatness: 0, level: 'none' };
let lastError = '';

function newDetector() { return { state: 'arming', quietSince: null, pendingStart: 0, lastValid: 0, cooldownUntil: 0, ev: null }; }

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

// 這口氣到目前為止「最多可以熄幾根」
function budgetFor(e, now) {
  const [min, max] = BUDGET[e.peak] || [0, 0];
  if (max === 0) return 0;
  const extra = Math.floor(Math.max(0, now - e.start - CONFIG.START_MS) / CONFIG.STEP_MS);
  return Math.min(max, min + extra);
}

function analyseNow() {
  const { rms, flatness } = mic.read(threshold);
  const ratio = rms / threshold;
  return { rms, flatness, level: ratio >= CONFIG.LEVELS.weak && flatness >= cfg.flatness ? levelOf(ratio) : 'none' };
}

function tick() {
  raf = 0;
  if (game.state !== 'PLAYING') return;
  const now = performance.now();                     // 單調時鐘，不用畫格數計時
  if (now >= deadline) return finishRound();

  const { rms, flatness } = mic.read(threshold);
  smooth += (rms - smooth) * 0.4;
  const ratio = smooth / threshold;
  const isBlowSound = ratio >= CONFIG.LEVELS.weak && flatness >= cfg.flatness;
  const level = isBlowSound ? levelOf(ratio) : 'none';
  lastReading = { rms, flatness, level };

  switch (det.state) {
    case 'arming':                                   // 先等一小段安靜
      if (isBlowSound) det.quietSince = null;
      else if (det.quietSince == null) det.quietSince = now;
      else if (now - det.quietSince >= CONFIG.NEUTRAL_MS) det.state = 'idle';
      break;
    case 'idle':
      if (isBlowSound) { det.state = 'pending'; det.pendingStart = now; }
      break;
    case 'pending':
      if (!isBlowSound) { det.state = 'idle'; break; }
      if (now - det.pendingStart < CONFIG.START_MS) break;
      det.state = 'blowing';
      det.ev = { start: det.pendingStart, peak: level, counted: 0 };
      // 成立的當下就往下算額度，第一口氣不會漏掉
    case 'blowing':
      if (isBlowSound) {
        det.lastValid = now;
        if (LEVEL_ORDER.indexOf(level) > LEVEL_ORDER.indexOf(det.ev.peak)) det.ev.peak = level;
        const b = budgetFor(det.ev, now);
        if (b > det.ev.counted) {                    // 只加「新增」的額度，不會重複計分
          owed += b - det.ev.counted;
          det.ev.counted = b;
        }
      } else if (now - det.lastValid > CONFIG.END_MS) {
        det.state = 'cooldown';
        det.cooldownUntil = now + CONFIG.COOLDOWN_MS;
      }
      break;
    case 'cooldown':
      if (now >= det.cooldownUntil) det.state = 'idle';
      break;
  }

  if (owed > 0 && now - lastOutAt >= CONFIG.STAGGER_MS) {
    owed--;
    lastOutAt = now;
    extinguishOne();
    if (score >= CONFIG.TOTAL) return finishRound();
  }

  renderFlames(isBlowSound ? ratio : 0);
  tdgAnim.update(det.state === 'blowing');
  const hint = det.state === 'blowing' ? '土地公陪你一起吹！' : '請對著麥克風吹氣！';
  if (els.hint.textContent !== hint) els.hint.textContent = hint;
  showTime(Math.max(0, Math.ceil((deadline - now) / 1000)));

  raf = requestAnimationFrame(tick);
}

// 時間到或全部吹熄。期限前已經賺到、還在排隊的蠟燭一次熄完
function finishRound() {
  if (game.state !== 'PLAYING') return;
  while (owed > 0 && score < CONFIG.TOTAL) { owed--; extinguishOne(); }
  owed = 0;
  game.go('RESULT');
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

// ================== 土地公吹氣影片 ==================
// 影片頭尾都是平常姿勢，暫停在第 0 秒時跟靜態圖一模一樣。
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
    reset() { wantBlow = false; if (!v) return; v.pause(); v.currentTime = 0; els.tdg.classList.remove('blowing'); },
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

// ================== 狀態 ==================
const idleAnim = ShenkaIdle.createIdlePlayer([$('idleVideo'), $('idleVideo2')], () => cfg.playlist);
const IDLE_HINT = () => {
  const custom = window.SHENKA_DESIGN?.elements?.hint?.text;
  if (custom != null) return custom;
  if (!(cfg.voice && voice.status === 'listening')) return '按下開始，土地公陪你一起吹';
  return touchAllowed() ? '說「生日快樂」或按下開始' : '請說「生日快樂」';
};
// 語音壞掉時，就算後台關了觸控也要讓玩家能開始
const touchAllowed = () => cfg.touch || !['listening', 'off'].includes(voice.status);

function showIdleUi() {
  els.hint.textContent = IDLE_HINT();
  els.start.hidden = !touchAllowed();
  els.setup.hidden = mic.live();
}
function syncVoice() {
  if (game.state === 'IDLE' && cfg.voice && !['denied', 'prompt'].includes(mic.info.permission)) voice.start();
  else voice.stop();
}

// 拆卡包結算。整段（含最後的閱讀停留）播完才往下走；換局或強制返回時中止
let resultRun = new AbortController();
function stopResult() { resultRun.abort(); els.result.hidden = true; }
function playResult() {
  const next = () => game.go('CAKE_CUTTING');
  const resultHoldMs = cfg.resultSeconds * 1000;
  resultRun = new AbortController();
  const { signal } = resultRun;
  playBlindPackResult({ score, totalCandles: CONFIG.TOTAL, resultHoldMs, signal }).then(next, e => {
    if (signal.aborted) return;
    lastError = e.message;                           // 動畫本身壞掉：只顯示分數，流程照走
    els.result.textContent = `成功熄滅 ${score} 根`;
    els.result.hidden = false;
    game.later(resultHoldMs, next);
  });
  // 分頁被蓋住時瀏覽器會停掉動畫，用計時器保證不會卡在結算
  try { game.later(ShenkaResult.timeline(score, resultHoldMs).end + 3000, next); } catch (e) { /* 素材壞掉時由上面處理 */ }
}
function stopCake() {
  const v = els.cake;
  v.onended = v.onerror = v.onplaying = null;
  v.pause();
  v.classList.remove('on');
  if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
}
// 清掉上一局所有暫時資料
function resetRound() {
  cancelAnimationFrame(raf); raf = 0;
  det = newDetector();
  owed = 0; lastOutAt = 0; deadline = 0; smooth = 0;
  lastReading = { rms: 0, flatness: 0, level: 'none' };
  mic.clearSim();
  buildCandles();
  score = 0;
  updateScore();
  showTime(cfg.roundSeconds);
  stopResult();
  stopCake();
  renderFlames(0);
  tdgAnim.reset();
}

function playCake() {
  const v = els.cake, mine = game.round;
  let done = false, safety = 0;
  const finish = () => { if (!done && mine === game.round) { done = true; game.go('RESETTING'); } };
  if (!cfg.cake) { game.later(0, finish); return; }
  v.onended = v.onerror = finish;                   // 檔案不存在或播放失敗就直接往下
  v.onplaying = () => {
    v.classList.add('on');
    game.cancel(safety);
    safety = game.later(Math.min(60000, (Number.isFinite(v.duration) ? v.duration * 1000 : 30000) + 3000), finish);
  };
  safety = game.later(8000, finish);                // 一直載不起來
  v.muted = false;
  v.src = 'assets/cake-cutting.mp4';
  v.play().catch(e => {
    if (e.name !== 'NotAllowedError') return finish();
    v.muted = true;                                 // 沒有使用者手勢時只能靜音播
    v.play().catch(finish);
  });
}

// 蠟燭點完、環境音校正完：立刻開始倒數
function startRound() {
  threshold = Math.max(mic.info.baseline * cfg.noiseMult, cfg.minRms) / sens();
  els.hint.textContent = '請對著麥克風吹氣！';
  deadline = performance.now() + cfg.roundSeconds * 1000;
  if (!game.go('PLAYING')) return;
  if (round.preset != null) {                       // 後台測試結算畫面
    for (let i = 0; i < round.preset; i++) extinguishOne();
    finishRound();
    return;
  }
  game.later(cfg.roundSeconds * 1000 + 30, finishRound);   // 分頁被暫停時的保險
  raf = requestAnimationFrame(tick);
}

function onEnter(state) {
  els.stage.dataset.state = state;
  switch (state) {
    case 'INITIALIZING': {
      els.start.hidden = true;
      initialize();
      break;
    }
    case 'IDLE':
      round = {};
      errorAttempts = 0;
      els.error.hidden = true;
      ShenkaResult.preload();
      idleAnim.play();
      syncVoice();
      showIdleUi();
      break;

    case 'TRANSITION': {
      voice.stop();
      els.setup.hidden = true;
      tdgAnim.unlock();
      // 在點擊當下就開麥克風（iOS 需要手勢）
      round.mic = mic.ensure().then(() => null, e => e);
      game.later(CONFIG.FADE_MS + cfg.lightingMs + 15000, () => { if (['TRANSITION', 'LIGHTING'].includes(game.state)) deviceFault('啟動麥克風逾時'); });
      idleAnim.stop();                                    // 待機影片淡出回場景圖（CSS .4s）
      resetRound();
      els.start.hidden = true;
      els.hint.textContent = '蠟燭點燃中…';
      game.later(CONFIG.FADE_MS, () => game.go('LIGHTING'));
      break;
    }
    case 'LIGHTING': {
      const mine = game.round;
      candles.forEach((c, i) => game.later(i * cfg.lightingMs / CONFIG.TOTAL, () => c.el.classList.remove('unlit')));
      const lit = new Promise(ok => game.later(cfg.lightingMs, ok));
      const calibrated = round.mic.then(err => {
        if (mine !== game.round) return;
        if (err) { if (round.test) { mic.info.baseline = 0; return; } throw err; }
        return mic.calibrate(CONFIG.CALIBRATE_MS);
      });
      Promise.all([lit, calibrated])
        .then(() => { if (mine === game.round && game.state === 'LIGHTING') startRound(); })
        .catch(e => { if (mine === game.round) deviceFault(micErrorText(e)); });
      break;
    }
    case 'RESULT': {
      cancelAnimationFrame(raf); raf = 0;
      renderFlames(0);
      tdgAnim.update(false);
      els.countdown.textContent = '';                     // 提早全部吹熄時收掉大字
      els.hint.textContent = '';
      playResult();
      break;
    }
    case 'CAKE_CUTTING':
      stopResult();
      playCake();
      break;

    case 'RESETTING':
      els.error.hidden = true;
      resetRound();
      els.hint.textContent = '準備下一位…';
      game.later(400, () => game.go('IDLE'));
      break;

    case 'DEVICE_ERROR':
      voice.stop();
      idleAnim.stop();
      resetRound();
      mic.close();
      els.start.hidden = true;
      els.setup.hidden = true;
      els.hint.textContent = '';
      els.error.hidden = false;
      break;
  }
}

async function initialize() {
  const mine = game.round;
  els.hint.textContent = '準備中…';
  // 已經授權過（展場重開機）就自動開麥克風；還沒授權則由工作人員按「啟用麥克風」
  if (await mic.queryPermission() === 'granted') {
    try { await mic.ensure(); await mic.calibrate(CONFIG.CALIBRATE_MS); }
    catch (e) {
      if (e.message !== 'SUSPENDED' && e.name !== 'NotAllowedError') {
        if (mine === game.round) deviceFault(micErrorText(e));
        return;
      }
    }
  }
  if (mine === game.round) game.go('IDLE');
}

// ================== 裝置故障與復原 ==================
let errorAttempts = 0, retryTimer = 0, recovering = false;
function deviceFault(msg) {
  lastError = msg;
  els.errorText.textContent = msg;
  if (game.state === 'BOOT') return;
  if (game.state === 'DEVICE_ERROR') return;
  game.go('DEVICE_ERROR');
  scheduleRetry();
}
function scheduleRetry() {
  game.cancel(retryTimer);
  if (mic.info.permission === 'denied') return;       // 權限被拒不自動重試
  retryTimer = game.later(Math.min(30000, 2000 * 2 ** errorAttempts++), recover);
}
async function recover() {
  if (game.state !== 'DEVICE_ERROR' || recovering) return;
  recovering = true;
  try {
    await mic.ensure();
    game.go('RESETTING');
  } catch (e) {
    lastError = els.errorText.textContent = micErrorText(e);
    scheduleRetry();
  } finally { recovering = false; }
}

// ================== 啟動遊戲（所有方式都走這裡） ==================
function requestGameStart(source, opts = {}) {
  if (game.state !== 'IDLE') return false;            // go() 是同步的，第一個請求就鎖住後面的
  if (source === 'voice' && !cfg.voice) return false;
  if ((source === 'touch' || source === 'mouse') && !touchAllowed()) return false;
  round = { source, test: !!opts.test && window.SHENKA_ADMIN, preset: window.SHENKA_ADMIN ? opts.preset : undefined };
  return game.go('TRANSITION');
}

// 工作人員：啟用／重新初始化麥克風
async function initMic() {
  try {
    await mic.ensure();
    await mic.calibrate(CONFIG.CALIBRATE_MS);
    voice.restart();
    syncVoice();
    if (game.state === 'DEVICE_ERROR') game.go('RESETTING');
    else if (game.state === 'IDLE') showIdleUi();
  } catch (e) {
    lastError = micErrorText(e);
    if (game.state === 'IDLE') els.hint.textContent = lastError;
  }
}

// ================== 畫面等比縮放 ==================
// 整個遊戲是一張跟場景圖同比例（1536×2720 → 390×691）的直式畫面
const frame = $('frame');
function fitFrame() {
  // 後台模式讓出右側面板的寬度
  const panel = document.getElementById('adminPanel');
  const side = panel && !panel.classList.contains('closed') ? Math.min(panel.offsetWidth, innerWidth * 0.6) : 0;
  // 高度一定完整放進螢幕；手機比較長時，左右最多裁掉約 7%
  const s = Math.min(innerHeight / 691, (innerWidth - side) * 1.15 / 390);
  frame.style.left = side ? `calc(50% - ${side / 2}px)` : '';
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
function boot() {
  if (game.state !== 'BOOT') return;
  els.start.addEventListener('click', e => requestGameStart(e.detail === 0 ? 'keyboard' : e.pointerType === 'touch' ? 'touch' : 'mouse'));
  els.setup.addEventListener('click', initMic);
  els.retry.addEventListener('click', () => { errorAttempts = 0; recover(); });
  addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.target.closest?.('input, textarea, select, [contenteditable], #adminPanel')) return;
    e.preventDefault();
    if (!e.repeat) requestGameStart('keyboard');
  });
  // 重開機後瀏覽器可能暫停音訊，任何一次點擊都順便喚醒
  addEventListener('pointerdown', () => { if (game.state === 'IDLE' && mic.info.permission === 'granted') mic.ensure().then(() => { syncVoice(); showIdleUi(); }, () => {}); });
  addEventListener('error', e => { lastError = e.message || lastError; });
  addEventListener('unhandledrejection', e => { lastError = String(e.reason); });
  if (DEBUG) setInterval(() => {
    if (game.state !== 'PLAYING') lastReading = analyseNow();
    els.debug.textContent =
      `RMS ${lastReading.rms.toFixed(3)}  門檻 ${threshold.toFixed(3)}  倍數 ${(lastReading.rms / threshold).toFixed(2)}\n` +
      `平坦度 ${lastReading.flatness.toFixed(3)}（需 ≥ ${cfg.flatness}）  強度 ${lastReading.level}\n` +
      `流程 ${game.state}  偵測 ${det.state}  本口最高 ${det.ev ? det.ev.peak : '-'}  待熄 ${owed}\n` +
      `語音 ${voice.status}${lastError ? '\n錯誤 ' + lastError : ''}`;
  }, 200);
  if (window.SHENKA_ADMIN) {
    const s = document.createElement('script');
    s.src = 'admin.js';
    document.body.appendChild(s);
  }
  game.go('INITIALIZING');
}

det = newDetector(); owed = 0; lastOutAt = 0; smooth = 0; deadline = 0;
buildCandles();
updateScore();
// design.js / apply.js 排在後面，等它們套完版面再啟動
if (!EDIT_MODE && !PREVIEW && !RESULT_PREVIEW) addEventListener('DOMContentLoaded', boot);
if (RESULT_PREVIEW) document.body.append(Object.assign(document.createElement('script'), { src: 'result-preview.js' }));
