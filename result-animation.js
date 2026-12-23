'use strict';
/* 結算：拆卡包動畫。整段動畫是「時間 → 畫面」的單一函式 render(t)，
   所以可以隨時中止、跳到任何時間點，重播也不會累積計時器或動畫物件。
   素材在 result-assets.js（由 tools/result_assets/build.mjs 產生）。 */
(function (root) {
  // ================== 可調參數（時間單位：毫秒；位置單位：390×691 畫布） ==================
  const RESULT_ANIMATION = {
    packageEnterMs: 450,
    packageHoldMs: 400,
    wiggleMs: 800,
    wiggleAngle: 3,          // 最大搖晃角度
    wiggleShift: 4,          // 最大左右位移
    wiggleStepMs: 83,        // 定格感：每隔多久換一格
    cutMs: 250,
    stripExitMs: 350,
    extractionLeadMs: 200,   // 封條還沒完全離開前，提早多久開始抽卡
    extractionMs: 900,
    glowHoldMs: 250,
    revealMs: 450,
    infoLeadMs: 150,         // 顯色結束前，提早多久開始彈出上方資訊
    infoPopMs: 550,
    elementStaggerMs: 60,
    scoreCountMs: 400,
    messageEnterMs: 250,
    typingIndicatorMs: 2000,
    typingStepMs: 333,       // 「.」「..」「...」每一格的時間
    bubbleExpandMs: 300,
    characterMs: 85,
    punctuationMs: 150,
    lineBreakMs: 120,
    finalHoldMs: 5000,       // 遊戲中由後台「結果閱讀停留」決定，這裡是預設值
    exitMs: 300,

    dim: 0.28,               // 背景壓暗
    glow: 1,                 // 白光強度 0–1
    CUT_Y: 114.3,            // 裁切線：包裝兩側的撕口
    card: { x: 38.58, y: 94.455, w: 312.84, h: 502.09 },
    cardInPack: { scale: 0.9, y: 168 },   // 卡片比包裝內袋寬，在袋內先縮小，離開袋口後才回到原尺寸
    bubble: { compactH: 71 },
    // 數字對位：兩位數靠右對齊（但不超出 left，免得凸出色塊）、一位數置中，數值由原稿量出（card-12 的一位數比 card-11 偏左）
    digits: { right: 142.61, left: 21.34, singleX: 72.585, singleXLow: 67.09, offsetY: 0 },
  };
  const C = RESULT_ANIMATION, W = 390, H = 691;
  const $a = () => root.SHENKA_RESULT_ASSETS;

  const clamp = v => Math.min(1, Math.max(0, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const easeOut = p => 1 - (1 - p) ** 3;
  const easeInOut = p => p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;

  function tierOf(score) {
    return Object.values($a().cards).find(c => score >= c.range[0] && score <= c.range[1]);
  }

  // 各段的開始時間
  function timeline(score, holdMs = C.finalHoldMs) {
    const T = {};
    T.wiggle = C.packageEnterMs + C.packageHoldMs;
    T.cut = T.wiggle + C.wiggleMs;
    T.strip = T.cut + C.cutMs;
    T.extract = T.strip + C.stripExitMs - C.extractionLeadMs;
    T.glow = T.extract + C.extractionMs;
    T.reveal = T.glow + C.glowHoldMs;
    T.info = T.reveal + C.revealMs - C.infoLeadMs;
    T.message = T.info + C.infoPopMs;
    T.typing = T.message + C.messageEnterMs;
    T.expand = T.typing + C.typingIndicatorMs;
    T.chars = [];
    let t = T.expand + C.bubbleExpandMs;
    for (const [, kind, br] of tierOf(score).svg.matchAll(/data-ch="(.)"( data-br)?/g)) {
      if (br) t += C.lineBreakMs;
      T.chars.push(t);
      t += kind === 'p' ? C.punctuationMs : C.characterMs;
    }
    T.hold = t;
    T.exit = t + holdMs;
    T.end = T.exit + C.exitMs;
    return T;
  }

  // ================== 動態分數 ==================
  function digitsMarkup(n, low) {
    const { digits } = $a(), P = C.digits, list = [...String(n)].map(d => digits[d]);
    let x;
    if (list.length === 1) x = (low ? P.singleXLow : P.singleX) - list[0].w / 2;
    else {
      const [a, b] = list;
      x = Math.max(P.left, P.right - b.r - b.w - b.l - a.r - a.w);
    }
    return list.map((g, i) => {
      if (i) x += g.l;
      const path = `<path transform="translate(${(x - g.x).toFixed(2)} ${P.offsetY})" d="${g.d}"/>`;
      x += g.w + g.r;
      return path;
    }).join('');
  }

  // ================== 畫面 ==================
  let scene = null;

  function build(score, holdMs) {
    const host = document.getElementById('result'), tier = tierOf(score), { pack, cards } = $a();
    const svg = (cls, body, box = `0 0 ${W} ${H}`) => `<svg class="${cls}" viewBox="${box}" aria-hidden="true">${body}</svg>`;
    host.setAttribute('aria-label', `成功熄滅 ${score} 根。福德先生：${tier.text}`);
    host.innerHTML = `
      <div class="rs-dim"></div>
      <div class="rs-clip"><div class="rs-card">${svg('rs-art', tier.svg, `0 0 ${C.card.w} ${C.card.h}`)}<div class="rs-white"></div></div></div>
      <div class="rs-pack">${svg('rs-body', pack.foil + pack.logo)}${svg('rs-strip', pack.foil)}<div class="rs-cut"></div></div>`;
    const q = s => host.querySelector(s), part = n => q(`[data-part="${n}"]`);
    const s = {
      host, score, tier, T: timeline(score, holdMs), shown: null, low: tier === cards[12],
      dim: q('.rs-dim'), clip: q('.rs-clip'), card: q('.rs-card'), white: q('.rs-white'),
      pack: q('.rs-pack'), body: q('.rs-body'), strip: q('.rs-strip'), cut: q('.rs-cut'),
      pops: [...host.querySelectorAll('[data-pop]')], digits: part('score'),
      avatar: part('avatar'), sender: part('sender'), bubble: part('bubble'), bubbleRect: q('[data-part="bubble"] rect'),
      typing: part('typing'), dots: [...host.querySelectorAll('[data-dot]')], chars: [...host.querySelectorAll('[data-ch]')],
    };
    const { x, y, w, h } = C.card;
    s.card.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    s.white.style.boxShadow = `0 0 12px rgba(255,255,255,${0.85 * C.glow}), 0 0 32px rgba(255,255,255,${0.45 * C.glow})`;
    s.cut.style.top = C.CUT_Y + 'px';
    s.pack.style.transformOrigin = `${(pack.box[0] + pack.box[2]) / 2}px ${(pack.box[1] + pack.box[3]) / 2}px`;
    return s;
  }

  // 兩次輕晃：[時間比例, 角度比例]，間隔刻意不平均
  const WIGGLE = [[0, 0], [0.16, -1], [0.38, 1], [0.6, -0.667], [0.82, 0.5], [1, 0]];
  function wiggleAt(p) {
    const i = Math.max(1, WIGGLE.findIndex(k => p <= k[0]));
    const [a, b] = [WIGGLE[i - 1], WIGGLE[i]];
    return lerp(a[1], b[1], easeInOut((p - a[0]) / (b[0] - a[0])));
  }

  function render(s, t) {
    const { T } = s, at = (from, ms) => clamp((t - from) / ms);
    const opacity = (n, v) => { n.style.opacity = v; };

    s.host.style.opacity = 1 - at(T.exit, C.exitMs);
    opacity(s.dim, C.dim * at(0, C.packageEnterMs));
    // 包裝靜止時先用幾乎透明的方式把封條和卡片畫一次，瀏覽器先解碼好，裁切和抽卡時才不會頓
    const warm = t >= C.packageEnterMs;

    // ---- 包裝：進場、輕晃、裁切、下滑 ----
    const slide = easeInOut(at(T.extract, C.extractionMs * 0.85));       // 包裝比卡片快一點
    const bodyY = slide * (H - C.CUT_Y + 12);
    s.pack.style.display = slide < 1 ? '' : 'none';
    if (slide < 1) {
      const enter = easeOut(at(0, C.packageEnterMs));
      const w = t < T.cut ? wiggleAt(clamp(Math.floor(Math.max(0, t - T.wiggle) / C.wiggleStepMs) * C.wiggleStepMs / C.wiggleMs)) : 0;
      opacity(s.pack, enter);
      s.pack.style.transform = `translate(${w * C.wiggleShift}px, ${24 * (1 - enter)}px) rotate(${w * C.wiggleAngle}deg) scale(${lerp(0.96, 1, enter)})`;

      // 裁切前只顯示完整的一張，所以沒有接縫；裁切時已切開的左段改由封條那一層顯示
      const cut = at(T.cut, C.cutMs), off = easeOut(at(T.strip, C.stripExitMs));
      const [left, , right] = $a().pack.box, x = lerp(left, right, cut), y = C.CUT_Y;
      s.body.style.clipPath = cut > 0 ? `polygon(0 ${y}px, ${x}px ${y}px, ${x}px 0, 100% 0, 100% 100%, 0 100%)` : '';
      if (cut === 1) s.body.style.clipPath = `inset(${y}px 0 0 0)`;
      s.body.style.transform = `translateY(${bodyY}px)`;
      s.strip.style.visibility = warm && off < 1 ? 'visible' : 'hidden';
      s.strip.style.clipPath = `inset(0 ${cut > 0 ? W - x : 0}px ${H - y}px 0)`;
      s.strip.style.transformOrigin = `${x}px ${y}px`;
      s.strip.style.transform = `translate(${10 * off}px, ${-34 * off}px) rotate(${lerp(1.6 * cut, 8, off)}deg)`;
      opacity(s.strip, cut > 0 ? 1 - clamp((off - 0.45) / 0.55) : 0.01);
      s.cut.style.left = x + 'px';
      opacity(s.cut, cut > 0 && cut < 1 ? Math.sin(Math.PI * cut) ** 0.5 : 0);
    }

    // ---- 卡片：袋口以上才看得到（白光也一起被遮住） ----
    const pull = at(T.extract, C.extractionMs), grow = easeInOut(clamp((pull - 0.55) / 0.45));
    const scale = lerp(C.cardInPack.scale, 1, grow);
    const startY = C.cardInPack.y + C.card.h * C.cardInPack.scale / 2 - (C.card.y + C.card.h / 2);
    s.clip.style.visibility = warm ? 'visible' : 'hidden';
    opacity(s.clip, pull > 0 ? 1 : 0.01);
    s.clip.style.clipPath = pull > 0 && slide < 1 ? `inset(-80px -80px ${H - C.CUT_Y - bodyY}px -80px)` : '';
    s.card.style.transform = `translateY(${startY * (1 - easeOut(pull))}px) scale(${scale})`;
    opacity(s.white, 1 - easeInOut(at(T.reveal, C.revealMs)));

    // ---- 上方資訊 ----
    const popMs = C.infoPopMs - 5 * C.elementStaggerMs;
    for (const n of s.pops) {
      const p = at(T.info + n.dataset.pop * C.elementStaggerMs, popMs);
      opacity(n, clamp(p * 2.5));
      n.style.transform = p < 1 ? `scale(${p < 0.6 ? lerp(0.84, 1.04, easeOut(p / 0.6)) : lerp(1.04, 1, easeInOut((p - 0.6) / 0.4))})` : '';
    }
    const n = Math.round(s.score * at(T.info + 2 * C.elementStaggerMs, C.scoreCountMs));
    if (n !== s.shown) { s.shown = n; s.digits.innerHTML = digitsMarkup(n, s.low); }

    // ---- 對話 ----
    const msg = at(T.message, C.messageEnterMs);
    for (const n of [s.avatar, s.sender, s.bubble]) opacity(n, msg);
    const typing = t >= T.typing && t < T.expand;
    s.typing.style.visibility = typing ? 'visible' : 'hidden';
    const dots = Math.floor((t - T.typing) / C.typingStepMs) % 3;
    s.dots.forEach((d, i) => { d.style.visibility = typing && i <= dots ? 'visible' : 'hidden'; });
    s.bubbleRect.setAttribute('height', lerp(C.bubble.compactH, s.tier.bubbleH, easeOut(at(T.expand, C.bubbleExpandMs))));
    s.chars.forEach((c, i) => { c.style.visibility = t >= T.chars[i] ? 'visible' : 'hidden'; });
  }

  // ================== 對外函式 ==================
  function clear() {
    if (scene) { scene.host.hidden = true; scene.host.textContent = ''; scene.host.removeAttribute('aria-label'); scene.host.style.opacity = ''; }
    scene = null;
  }

  // 停在某個時間點；不給時間就是完成圖
  function show(score, t) {
    clear();
    scene = build(score);
    render(scene, t ?? scene.T.hold);
    scene.host.hidden = false;
  }

  let loading = null;
  function preload() {
    return loading ||= Promise.all(['package', 'avatar'].map(n => {
      const img = new Image();
      img.src = `assets/result/processed/${n}.webp`;
      return img.decode();
    })).then(() => true, () => { loading = null; return false; });      // 失敗的話下一局再試
  }

  // 播完整段才 resolve；signal 中止時清掉畫面並 reject
  async function playBlindPackResult({ score, totalCandles = 18, resultHoldMs = C.finalHoldMs, signal }) {
    score = Math.min(totalCandles, Math.max(0, Math.round(score)));
    const loaded = await Promise.race([preload(), new Promise(r => setTimeout(r, 1500, false))]);
    signal?.throwIfAborted();
    clear();
    const mine = scene = build(score, resultHoldMs);
    const skip = loaded ? 0 : mine.T.hold;                              // 圖片載不到：直接顯示完成的卡片
    render(mine, skip);
    mine.host.hidden = false;
    await new Promise((resolve, reject) => {
      const start = performance.now() - skip;
      let raf = 0;
      const stop = () => { cancelAnimationFrame(raf); if (scene === mine) clear(); reject(signal.reason); };
      signal?.addEventListener('abort', stop, { once: true });
      const frame = now => {
        const t = Math.max(skip, now - start);
        if (t >= mine.T.end) { signal?.removeEventListener('abort', stop); clear(); return resolve(); }
        render(mine, t);
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
  }

  root.ShenkaResult = { RESULT_ANIMATION, timeline, preload, show, clear };
  root.playBlindPackResult = playBlindPackResult;
})(window);
