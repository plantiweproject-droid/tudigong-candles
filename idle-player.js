'use strict';
/* 待機影片：洗牌袋播放、預先載入下一支、壞掉的跳過、全壞就露出靜態場景。 */
(function (root) {
  // 每一輪每支各播一次；換輪時不讓同一支連播
  function shuffleBag(items, random = Math.random) {
    let bag = [], last;
    return () => {
      if (!bag.length) {
        bag = items.slice();
        for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
        if (bag.length > 1 && bag[bag.length - 1] === last) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
      }
      return (last = bag.pop());
    };
  }

  function createIdlePlayer(videos, getList) {
    let on = false, cur = 0, key = '', pick = null, list = [], error = '';
    const bad = new Set(), ended = new Set();
    const src = v => v.getAttribute('src') || '';

    function refresh() {
      const k = JSON.stringify(getList());
      if (k === key) return;
      key = k; list = getList().slice(); bad.clear(); pick = shuffleBag(list);
    }
    function next(avoid) {
      for (let i = 0; i < list.length * 2 + 1; i++) {
        const s = pick();
        if (s && !bad.has(s) && (s !== avoid || list.length - bad.size < 2)) return s;
      }
      return null;
    }
    function load(v, s) {
      v.loop = list.length - bad.size < 2;
      if (src(v) !== s) { v.setAttribute('src', s); v.load(); }
    }
    function show(i) {
      videos[i].classList.add('on');
      videos[1 - i].classList.remove('on');     // CSS 淡出，下面那支已經在播，不會出現黑格
    }
    function preload() {
      if (list.length - bad.size < 2) return;
      const s = next(src(videos[cur]));
      if (s) load(videos[1 - cur], s);
    }
    function run(i) {
      cur = i;
      const v = videos[i];
      v.loop = list.length - bad.size < 2;
      v.play().catch(e => { error = e.name; });   // 不能自動播放時就停在靜態圖
    }
    function advance() {
      const other = videos[1 - cur];
      if (!src(other) || bad.has(src(other)) || src(other) === src(videos[cur])) {
        const s = next(src(videos[cur]));
        if (!s) return;
        load(other, s);
      }
      other.currentTime = 0;
      run(1 - cur);
    }

    videos.forEach((v, i) => {
      v.addEventListener('playing', () => { if (!on || i !== cur) return; error = ''; ended.clear(); show(i); setTimeout(() => { if (on && cur === i) { videos[1 - i].pause(); preload(); } }, 450); });
      v.addEventListener('ended', () => { if (on && i === cur) advance(); });
      v.addEventListener('error', () => {
        const s = src(v);
        if (!s) return;
        bad.add(s); error = '載入失敗：' + s;
        v.removeAttribute('src'); v.load(); v.classList.remove('on');
        if (!on) return;
        if (i !== cur) { preload(); return; }
        const n = next(s);
        if (n) { load(v, n); run(i); } else videos.forEach(x => x.classList.remove('on'));   // 全壞：靜態場景
      });
    });

    return {
      play() {
        if (on) return;
        refresh();
        on = true;
        const v = videos[cur];
        if (!src(v) || !list.includes(src(v)) || bad.has(src(v))) {
          const s = next();
          if (!s) return;
          load(v, s);
        }
        run(cur);
        if (v.readyState >= 2) v.classList.add('on');
      },
      stop() {
        on = false;
        videos.forEach(v => { v.pause(); v.classList.remove('on'); });
      },
      next() { if (on) advance(); },
      status: () => ({ playing: on && !videos[cur].paused, current: src(videos[cur]), failed: [...bad], error }),
    };
  }

  const api = { shuffleBag, createIdlePlayer };
  if (typeof module !== 'undefined') module.exports = api;
  root.ShenkaIdle = api;
})(typeof window !== 'undefined' ? window : globalThis);
