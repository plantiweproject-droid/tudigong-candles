'use strict';
/* 結算預覽：?resultPreview=1&score=0–18。不開麥克風、不跑遊戲流程，播放的是正式版同一份動畫。 */
(() => {
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:8px;top:8px;z-index:60;display:flex;gap:6px;align-items:center;padding:8px;border-radius:6px;background:rgba(0,0,0,.75);color:#fff;font-size:13px';
  bar.innerHTML = `<label>吹熄 <select>${Array.from({ length: 19 }, (_, n) => `<option>${n}</option>`).join('')}</select> 根</label><button type="button">重播</button><button type="button">完成圖</button>`;
  document.body.append(bar);
  const pick = bar.querySelector('select'), [replay, still] = bar.querySelectorAll('button');
  const n = Math.round(Number(QS.get('score') ?? 18));
  pick.value = n >= 0 && n <= 18 ? n : 18;

  let run = new AbortController();
  function scene() {
    run.abort();
    run = new AbortController();
    els.stage.dataset.state = 'RESULT';
    buildCandles();
    score = +pick.value;
    order.forEach((c, i) => { c.el.classList.remove('unlit'); if (i < score) c.el.classList.add('out'); });
  }
  const play = () => {
    scene();
    playBlindPackResult({ score, totalCandles: CONFIG.TOTAL, resultHoldMs: cfg.resultSeconds * 1000, signal: run.signal })
      .then(() => ShenkaResult.show(score), e => { if (e.name !== 'AbortError') console.error(e); });
  };
  replay.onclick = pick.onchange = play;
  still.onclick = () => { scene(); ShenkaResult.show(score); };
  play();
})();
