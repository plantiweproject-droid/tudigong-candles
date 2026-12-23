'use strict';
/* 版面編輯器。只在 design/editor.html 載入，遊戲本身不會執行這裡的任何程式。
   預覽框是同源 iframe 裡的真正遊戲（?preview=1），狀態用遊戲自己的函式模擬，不開麥克風。 */
const D = window.DesignApply;
const $ = id => document.getElementById(id);
const DRAFT = 'shenka-design-draft';
const W = 390, H = 691, GRID = 10, SNAP = 4;
const SWATCHES = ['#E13737', '#EBC841', '#00783C', '#3264B9', '#FA8CD2', '#B978EB', '#DCDCDC'];
const STATES = [
  ['idle', '待機'], ['ready', '準備中（校正）'], ['count3', '倒數 3'], ['count2', '倒數 2'], ['count1', '倒數 1'],
  ['playing', '遊戲中'], ['weak', '輕吹'], ['strong', '用力吹'], ['final5', '最後 5 秒'],
  ['r0', '結算 0–3', 2], ['r4', '結算 4–8', 6], ['r9', '結算 9–13', 11], ['r14', '結算 14–17', 16], ['r18', '結算 18', 18], ['mic', '麥克風錯誤'],
];
const PLAY_HIDDEN = ['start'];
const HUD_IDS = ['counter'];   // 待機與校正時不顯示

let design = load();
let selected = 'counter';
let history = [JSON.stringify(design)], cursor = 0;
let zoom = 1, pan = { x: 0, y: 0 };
let win, doc, ready = false, serverOk = false, manifest = [], snapLines = [];

// ---------- 存取 ----------
function empty() { return { version: 1, elements: {}, overlays: [], fonts: [] }; }
function load() {
  for (const raw of [() => JSON.parse(localStorage.getItem(DRAFT)), () => window.SHENKA_DESIGN]) {
    try { const d = raw(); if (d) return D.sanitize(d); } catch (e) { console.warn(e); }
  }
  return empty();
}
function status(msg) { $('status').textContent = msg; }
function save() {
  try { localStorage.setItem(DRAFT, JSON.stringify(design)); status('草稿已自動儲存'); }
  catch (e) { status('草稿太大，存不進瀏覽器；請匯出 JSON'); }
}
function commit() {
  const s = JSON.stringify(design);
  if (s === history[cursor]) return;
  history = history.slice(0, cursor + 1).concat(s).slice(-200);
  cursor = history.length - 1;
  save(); buttons();
}
function travel(step) {
  if (!history[cursor + step]) return;
  cursor += step;
  design = JSON.parse(history[cursor]);
  save(); refresh();
}
function buttons() { $('undo').disabled = cursor === 0; $('redo').disabled = cursor === history.length - 1; }

// ---------- 圖層資料 ----------
function layers() {
  return [
    ...D.ELEMENTS,
    ...design.overlays.map(o => ({ id: o.id, name: o.name, overlay: true })),
  ];
}
const info = id => layers().find(l => l.id === id);
const overlayOf = id => design.overlays.find(o => o.id === id);
const props = id => overlayOf(id) || design.elements[id] || {};
function setProp(id, key, value) {
  let p = overlayOf(id);
  if (!p) p = design.elements[id] || (design.elements[id] = {});
  if (value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) delete p[key];
  else p[key] = value;
  if (key === 'font') syncFonts();
  if (design.elements[id] && !Object.keys(design.elements[id]).length) delete design.elements[id];
}
function syncFonts() {
  const used = new Set([...Object.values(design.elements), ...design.overlays].map(p => p.font));
  const all = [...manifest, ...design.fonts];
  design.fonts = [...used].map(n => all.find(f => f.family === n)).filter(Boolean).map(f => ({ family: f.family, file: f.file }));
}

// ---------- 畫面元素 ----------
function node(id) {
  if (!ready) return null;
  if (overlayOf(id)) return doc.querySelector(`.design-overlay[data-id="${id}"]`);
  const e = D.ELEMENTS.find(e => e.id === id);
  return e && e.sel ? doc.querySelector(e.sel) : null;
}
function rectOf(id) {
  const n = node(id);
  if (!n || !n.getClientRects().length) return null;
  const r = n.getBoundingClientRect(), f = doc.getElementById('frame').getBoundingClientRect();
  return { x: r.left - f.left, y: r.top - f.top, w: r.width, h: r.height };
}
function move(id, dx, dy) {
  const p = props(id), round = v => Math.round(v * 10) / 10;
  if (overlayOf(id)) { setProp(id, 'x', round((p.x || 0) + dx)); setProp(id, 'y', round((p.y || 0) + dy)); }
  else { setProp(id, 'dx', round((p.dx || 0) + dx) || undefined); setProp(id, 'dy', round((p.dy || 0) + dy) || undefined); }
}

// ---------- 預覽 ----------
function render() {
  if (!ready) return;
  D.apply(doc, design);
  applyState();
  drawOverlay();
}
function refresh() { render(); drawLayers(); drawInspector(); buttons(); }

function applyState() {
  const name = $('state').value;
  const score = +$('simScore').value, time = +$('simTime').value;
  const isResult = name[0] === 'r' && name !== 'ready';
  const orig = id => { const n = doc.getElementById(id); const p = design.elements[id]; return p && p.text != null ? p.text : n.dataset.orig; };
  // 直接呼叫遊戲自己的函式，畫面就跟實際遊玩時一樣
  win.eval(`(() => {
    buildCandles(); score = ${score};
    if (${name !== 'idle' && name !== 'mic'}) candles.forEach(c => c.el.classList.remove('unlit'));
    order.slice(0, ${score}).forEach(c => { c.lit = false; c.el.classList.add('out'); c.el.classList.remove('unlit'); });
    updateScore(); showTime(${time});
    renderFlames(${name === 'weak' ? 1.2 : name === 'strong' ? 3.5 : 0});
  })()`);
  const el = id => doc.getElementById(id);
  el('frame').dataset.state = { idle: 'IDLE', ready: 'LIGHTING' }[name] || (isResult ? 'RESULT' : '');   // 待機只顯示 logo，跟遊戲一致
  el('start').hidden = !(name === 'idle' || name === 'mic');
  el('start').textContent = name === 'mic' ? '再試一次' : orig('start');
  el('hint').textContent = {
    idle: orig('hint'), ready: '保持安靜一下，正在校正環境音…', weak: '土地公陪你一起吹！', strong: '土地公陪你一起吹！',
    mic: win.eval(`micErrorText({ name: 'NotAllowedError' })`), playing: '請對著麥克風吹氣！', final5: '請對著麥克風吹氣！',
  }[name] || '';
  win.eval(isResult ? `ShenkaResult.show(${score})` : 'ShenkaResult.clear()');   // 結算卡片固定照設計稿，只供預覽
  // 影片
  const idle = el('idleVideo'), tdg = el('tdgVideo'), showIdle = name === 'idle';
  idle.classList.toggle('on', showIdle);
  (showIdle ? tdg : idle).pause();
}
const video = () => doc.getElementById($('state').value === 'idle' ? 'idleVideo' : 'tdgVideo');

function setState(name) {
  $('state').value = name;
  const s = STATES.find(s => s[0] === name);
  if (s[2] != null) { $('simScore').value = s[2]; }
  else if (['idle', 'ready', 'mic'].includes(name) || name.startsWith('count')) { $('simScore').value = 0; }
  $('simTime').value = name === 'final5' ? 5 : name.startsWith('count') ? +name.slice(5) : s[2] != null ? 0 : 15;
  outputs();
  if (ready) { video().pause(); video().currentTime = name === 'weak' || name === 'strong' ? 2.6 : 0; }
  render(); drawInspector();
}
function outputs() { $('simScoreText').textContent = $('simScore').value; $('simTimeText').textContent = $('simTime').value; }

// 選到目前畫面看不到的元素時，自動切到看得到它的狀態
function select(id) {
  selected = id;
  const s = $('state').value, result = s[0] === 'r' && s !== 'ready';
  if (result && !overlayOf(id)) setState('idle');
  else if (HUD_IDS.includes(id) && ['idle', 'ready'].includes(s)) setState('playing');
  else if (id === 'countdown' && !s.startsWith('count')) setState('count3');
  else if (PLAY_HIDDEN.includes(id) && !['idle', 'mic'].includes(s)) setState('idle');
  drawLayers(); drawInspector(); drawOverlay();
}

// ---------- 畫布 ----------
function svg(tag, attrs) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function drawOverlay() {
  const o = $('overlay'), add = (cls, x1, y1, x2, y2) => o.appendChild(svg('line', { class: cls, x1, y1, x2, y2 }));
  o.textContent = '';
  if ($('grid').checked) {
    for (let x = GRID; x < W; x += GRID) add('grid', x, 0, x, H);
    for (let y = GRID; y < H; y += GRID) add('grid', 0, y, W, y);
  }
  if ($('guides').checked) { add('center', W / 2, 0, W / 2, H); add('center', 0, H / 2, W, H / 2); }
  for (const [axis, v] of snapLines) axis === 'x' ? add('snapline', v, 0, v, H) : add('snapline', 0, v, W, v);
  const r = rectOf(selected);
  if (r) o.appendChild(svg('rect', { class: 'sel', x: r.x, y: r.y, width: r.w, height: r.h }));
}
function view() {
  $('world').style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
  $('zoomText').textContent = Math.round(zoom * 100) + '%';
}
function fit() {
  const s = $('stage');
  zoom = Math.min((s.clientWidth - 40) / W, (s.clientHeight - 40) / H);
  pan = { x: (s.clientWidth - W * zoom) / 2, y: (s.clientHeight - H * zoom) / 2 };
  view();
}
function zoomTo(z, cx, cy) {
  const s = $('stage');
  cx = cx ?? s.clientWidth / 2; cy = cy ?? s.clientHeight / 2;
  z = Math.min(8, Math.max(0.2, z));
  pan = { x: cx - (cx - pan.x) * z / zoom, y: cy - (cy - pan.y) * z / zoom };
  zoom = z; view();
}
// 螢幕座標 → 390×691 邏輯座標（所有縮放倍率下拖曳都靠這個換算）
function logical(e) {
  const r = $('stage').getBoundingClientRect();
  return { x: (e.clientX - r.left - pan.x) / zoom, y: (e.clientY - r.top - pan.y) / zoom };
}
function hit(pt) {
  for (const n of doc.elementsFromPoint(pt.x, pt.y)) {
    for (let p = n; p && p !== doc.body; p = p.parentElement) {
      const l = layers().find(l => node(l.id) === p);
      if (l) { if (!props(l.id).locked) return l.id; break; }
    }
  }
  return null;
}
function snapTargets(skip) {
  const xs = [0, W / 2, W], ys = [0, H / 2, H];
  for (const l of layers()) {
    if (l.id === skip) continue;
    const r = rectOf(l.id);
    if (r && props(l.id).visible !== false) { xs.push(r.x, r.x + r.w / 2, r.x + r.w); ys.push(r.y, r.y + r.h / 2, r.y + r.h); }
  }
  return { xs, ys };
}
function snapAxis(pos, size, targets) {
  let best = null;
  for (const off of [0, size / 2, size]) {
    const list = $('grid').checked ? targets.concat(Math.round((pos + off) / GRID) * GRID) : targets;
    for (const t of list) {
      const d = t - (pos + off);
      if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t };
    }
  }
  return best;
}

let drag = null, space = false;
$('stage').addEventListener('pointerdown', e => {
  if (!ready) return;
  $('stage').focus();
  const id = e.button === 0 && !space ? hit(logical(e)) : null;
  if (id) {
    select(id);
    const r = rectOf(id);
    if (!r) return;
    drag = { id, start: logical(e), rect: r, done: { x: 0, y: 0 }, targets: snapTargets(id) };
  } else drag = { pan: true, x: e.clientX - pan.x, y: e.clientY - pan.y };
  try { $('stage').setPointerCapture(e.pointerId); } catch (err) { /* 沒有作用中的指標時忽略 */ }
});
$('stage').addEventListener('pointermove', e => {
  if (!drag) return;
  if (drag.pan) { pan = { x: e.clientX - drag.x, y: e.clientY - drag.y }; view(); return; }
  const p = logical(e);
  let x = drag.rect.x + p.x - drag.start.x, y = drag.rect.y + p.y - drag.start.y;
  snapLines = [];
  if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 1 && !drag.moved) return;
  drag.moved = true;
  if ($('snap').checked && !e.altKey) {
    const sx = snapAxis(x, drag.rect.w, drag.targets.xs), sy = snapAxis(y, drag.rect.h, drag.targets.ys);
    if (sx) { x += sx.d; snapLines.push(['x', sx.t]); }
    if (sy) { y += sy.d; snapLines.push(['y', sy.t]); }
  }
  const total = { x: x - drag.rect.x, y: y - drag.rect.y };
  move(drag.id, total.x - drag.done.x, total.y - drag.done.y);
  drag.done = total;
  D.apply(doc, design); applyState(); drawOverlay();
});
for (const type of ['pointerup', 'pointercancel']) {
  $('stage').addEventListener(type, () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null; snapLines = [];
    if (moved) { commit(); drawInspector(); }
    drawOverlay();
  });
}
$('stage').addEventListener('wheel', e => {
  e.preventDefault();
  const r = $('stage').getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) zoomTo(zoom * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
  else { pan = { x: pan.x - e.deltaX, y: pan.y - e.deltaY }; view(); }
}, { passive: false });

addEventListener('keydown', e => {
  const typing = e.target.matches('input[type=text], input[type=number], textarea, select');
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); travel(e.shiftKey ? 1 : -1); return; }
  if (typing || e.target.matches('input, button')) return;
  if (e.code === 'Space') { e.preventDefault(); space = true; $('stage').classList.add('panning'); return; }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (arrow && selected && !props(selected).locked && info(selected)) {
    e.preventDefault();
    if (!node(selected)) return;
    const n = e.shiftKey ? 10 : 1;
    move(selected, arrow[0] * n, arrow[1] * n);
    render(); commit(); drawInspector();
  }
});
addEventListener('keyup', e => { if (e.code === 'Space') { space = false; $('stage').classList.remove('panning'); } });

// ---------- 圖層清單 ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith('on') ? n[k] = v : k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
function toggle(id, key, off) {
  setProp(id, key, props(id)[key] === off ? undefined : off);
  commit(); render(); drawLayers(); drawInspector();
}
function drawLayers() {
  $('layers').replaceChildren(...layers().map(l => {
    const p = props(l.id), hidden = p.visible === false;
    return el('li', { className: (l.id === selected ? 'on ' : '') + (hidden ? 'hidden' : '') },
      el('button', { textContent: hidden ? '◌' : '👁', title: hidden ? '顯示' : '隱藏', onclick: () => toggle(l.id, 'visible', false) }),
      el('button', { textContent: p.locked ? '🔒' : '🔓', title: p.locked ? '解除鎖定' : '鎖定', onclick: () => toggle(l.id, 'locked', true) }),
      el('button', { className: 'name', textContent: l.name, onclick: () => select(l.id) }));
  }));
}

// ---------- 屬性面板 ----------
function changed(id, key, value, done) {
  setProp(id, key, value);
  render();
  if (done) { commit(); drawLayers(); drawInspector(); }
}
function row(label, control) { return el('label', { className: 'row' }, el('span', { textContent: label }), control); }
function number(label, id, key, placeholder, step = 1) {
  const input = el('input', { type: 'number', step, value: props(id)[key] ?? '', placeholder });
  input.oninput = () => changed(id, key, input.value === '' ? undefined : +input.value);
  input.onchange = () => changed(id, key, input.value === '' ? undefined : +input.value, true);
  return row(label, input);
}
function choice(label, id, key, options) {
  const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
  s.value = props(id)[key] ?? '';
  s.onchange = () => changed(id, key, s.value === '' ? undefined : key === 'weight' ? +s.value : s.value, true);
  return row(label, s);
}
function color(label, id, key) {
  const input = el('input', { type: 'text', value: props(id)[key] ?? '', placeholder: '原始（#RRGGBB）', maxLength: 9 });
  input.onchange = () => {
    let v = input.value.trim();
    if (v && v[0] !== '#') v = '#' + v;
    if (v && !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { status('色碼格式不對，例如 #E13737'); input.value = props(id)[key] ?? ''; return; }
    changed(id, key, v, true);
  };
  return [row(label, input), el('div', { className: 'swatches' },
    ...SWATCHES.map(c => el('button', { title: c, ariaLabel: `${label} ${c}`, style: `background:${c}`, onclick: () => changed(id, key, c, true) })),
    el('button', { textContent: '×', title: '還原成原始顏色', onclick: () => changed(id, key, undefined, true) }))];
}
function drawInspector() {
  const l = info(selected), box = $('inspector');
  if (!l) { box.replaceChildren(el('p', { textContent: '請在左側選一個圖層。' })); return; }
  const id = l.id, p = props(id), n = node(id), r = rectOf(id);
  const cs = n ? win.getComputedStyle(n) : null;
  const px = v => cs ? String(Math.round(parseFloat(cs[v]) * 10) / 10 || 0) : '';
  const group = (title, ...kids) => el('fieldset', {}, el('legend', { textContent: title }), ...kids.flat());
  const out = [el('p', {}, el('strong', { textContent: l.name }))];
  if (p.locked) out.push(el('p', { className: 'warn', textContent: '圖層已鎖定，解除後才能拖曳。' }));
  if (id === 'start' && p.visible === false) out.push(el('p', { className: 'warn', textContent: '開始按鈕隱藏後，玩家無法開始遊戲。' }));

  const meta = D.ELEMENTS.find(e => e.id === id);
  if (meta && meta.text) {
    const t = el('input', { type: 'text', value: p.text ?? (n ? doc.querySelector(meta.text).textContent : ''), maxLength: 200 });
    t.oninput = () => changed(id, 'text', t.value);
    t.onchange = () => changed(id, 'text', t.value, true);
    out.push(group('文字內容', row('文字', t)));
  }
  if (!l.overlay && !l.svg) {
    const fonts = [...new Map([...manifest, ...design.fonts].map(f => [f.family, f])).keys()];
    const familyNow = cs ? cs.fontFamily.split(',')[0].replace(/"/g, '') : '';
    out.push(group('文字樣式',
      choice('字型', id, 'font', [['', `原始（${familyNow}）`], ['serif', '遊戲字型（宙黑體）'], ['sans', '黑體'], ...fonts.map(f => [f, f])]),
      number('字級', id, 'size', px('fontSize')),
      choice('字重', id, 'weight', [['', `原始（${cs ? cs.fontWeight : ''}）`], ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map(w => [String(w), String(w)])]),
      number('字距', id, 'spacing', px('letterSpacing'), 0.5),
      number('行高（倍）', id, 'lineHeight', '原始', 0.05),
      choice('對齊', id, 'align', [['', '原始'], ['left', '靠左'], ['center', '置中'], ['right', '靠右']])));
    out.push(group('顏色與外框',
      color('文字色', id, 'color'), color('背景色', id, 'bg'), color('框線色', id, 'borderColor'),
      number('框線寬', id, 'borderWidth', px('borderTopWidth')), number('圓角', id, 'radius', px('borderTopLeftRadius'))));
  }
  // X / Y 顯示的是畫面上的實際左上角；改數值等於把元素移過去
  const pos = (label, axis) => {
    const input = el('input', { type: 'number', step: 1, value: r ? Math.round(r[axis] * 10) / 10 : '', disabled: !r });
    input.onchange = () => {
      const now = rectOf(id);
      if (!now || input.value === '') return;
      move(id, axis === 'x' ? +input.value - now.x : 0, axis === 'y' ? +input.value - now.y : 0);
      render(); commit(); drawInspector();
    };
    return row(label, input);
  };
  out.push(group('位置與尺寸',
    pos('X', 'x'), pos('Y', 'y'),
    number('寬度', id, 'w', r ? String(Math.round(r.w)) : ''), number('高度', id, 'h', l.overlay ? '依比例' : r ? String(Math.round(r.h)) : ''),
    number('旋轉（度）', id, 'rotate', '0'), number('縮放（倍）', id, 'scale', '1', 0.05),
    number('不透明度', id, 'opacity', '1', 0.05), number('圖層順序', id, 'z', l.overlay ? '8' : '原始')));

  if (l.overlay) out.push(group('顯示時機', choice('何時顯示', id, 'when', [['', '一直顯示'], ['idle', '只在待機'], ['game', '只在遊戲中']])));

  const actions = el('div', { className: 'inspector-actions' });
  if (l.overlay) {
    actions.append(el('button', { textContent: '替換素材', onclick: () => pickAsset(id) }),
      el('button', { textContent: '刪除這個素材', onclick: () => { design.overlays = design.overlays.filter(o => o.id !== id); selected = 'counter'; commit(); refresh(); } }));
  }
  actions.append(el('button', { textContent: '重設此元素', onclick: () => resetOne(id) }));
  out.push(actions);
  box.replaceChildren(...out);
}
function resetOne(id) {
  const o = overlayOf(id);
  if (o) design.overlays[design.overlays.indexOf(o)] = { id, src: o.src, name: o.name, x: 135, y: 40, w: 120 };
  else delete design.elements[id];
  syncFonts(); commit(); refresh();
}

// ---------- 檔案 ----------
async function upload(kind, file) {
  if (!serverOk) return null;
  const res = await fetch(`/__design/upload?kind=${kind}&name=${encodeURIComponent(file.name)}`,
    { method: 'POST', headers: { 'X-Shenka-Design': '1' }, body: file });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()).path;
}
const dataUrl = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });

let assetTarget = null;
function pickAsset(id) { assetTarget = id; $('fileAsset').value = ''; $('fileAsset').click(); }
async function importAsset(file, target) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['svg', 'png'].includes(ext)) return status('只支援 SVG 或 PNG');
  try {
    let src = await upload('design', file);
    if (!src) {
      const type = ext === 'svg' ? 'image/svg+xml' : 'image/png';
      src = (await dataUrl(file)).replace(/^data:[^;]*;/, `data:${type};`);
    }
    let o = target && overlayOf(target);
    if (o) { o.src = src; o.name = file.name; delete o.h; }      // 換圖：保留位置與寬度，高度依新圖比例
    else {
      const id = 'img-' + Date.now().toString(36);
      design.overlays.push(o = { id, src, name: file.name, x: 135, y: 40, w: 120 });
    }
    selected = o.id; commit(); refresh();
    doc.querySelector(`.design-overlay[data-id="${o.id}"]`).onload = () => { drawOverlay(); drawInspector(); };
  } catch (e) { status('匯入失敗：' + e.message); }
}
async function importFont(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['otf', 'ttf', 'woff', 'woff2'].includes(ext)) return status('只支援 OTF／TTF／WOFF／WOFF2');
  const family = file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _.\-]/gu, '').slice(0, 80) || '自訂字型';
  try {
    let path = await upload('fonts', file);
    const permanent = !!path;
    if (!path) path = (await dataUrl(file)).replace(/^data:[^;]*;/, `data:font/${ext};`);
    const face = new win.FontFace(family, await file.arrayBuffer());
    await face.load();                                          // 壞掉的字型檔在這裡就會丟錯
    manifest = manifest.filter(f => f.family !== family).concat({ family, file: path });
    if (selected && !overlayOf(selected)) { setProp(selected, 'font', family); commit(); }
    else { design.fonts = design.fonts.filter(f => f.family !== family).concat({ family, file: path }); }
    refresh();
    status(permanent ? `字型已存到 assets/fonts/：${family}` : `字型只在這次預覽可用（要永久保存請用本機存檔伺服器）：${family}`);
  } catch (e) { status('字型匯入失敗：' + (e.message || e)); }
}
function download(name, text, type) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function importJson(text) {
  try { design = D.sanitize(JSON.parse(text)); commit(); refresh(); status('已匯入版面'); }
  catch (e) { status('匯入失敗：' + e.message); }
}
async function publish() {
  const body = `// 由版面編輯器「套用到遊戲」產生；null = 使用原始版面\nwindow.SHENKA_DESIGN = ${JSON.stringify(design, null, 2)};\n`;
  if (serverOk) {
    const res = await fetch('/__design/save', { method: 'POST', headers: { 'X-Shenka-Design': '1' }, body: JSON.stringify(design) });
    status(res.ok ? '已套用到本機遊戲（design/design.js）' : '存檔失敗：' + await res.text());
  } else {
    download('design.js', body, 'text/javascript');
    status('已下載 design.js，請用它覆蓋遊戲資料夾裡的 design/design.js');
  }
}

$('addAsset').onclick = () => pickAsset(null);
$('addFont').onclick = () => { $('fileFont').value = ''; $('fileFont').click(); };
$('fileAsset').onchange = e => e.target.files[0] && importAsset(e.target.files[0], assetTarget);
$('fileFont').onchange = e => e.target.files[0] && importFont(e.target.files[0]);
$('importJson').onclick = () => { $('fileJson').value = ''; $('fileJson').click(); };
$('fileJson').onchange = async e => e.target.files[0] && importJson(await e.target.files[0].text());
$('exportJson').onclick = () => download('shenka-layout.json', JSON.stringify(design, null, 2), 'application/json');
$('exportCss').onclick = () => {
  download('shenka-design.css', D.css(design), 'text/css');
  status('CSS 只含樣式；文字內容與新增的圖片要用「套用到遊戲」或 JSON');
};
$('resetAll').onclick = () => { if (confirm('全部重設回原始版面？（可以用「復原」找回）')) { design = empty(); commit(); refresh(); } };
$('publish').onclick = () => publish().catch(e => status('存檔失敗：' + e.message));
$('undo').onclick = () => travel(-1);
$('redo').onclick = () => travel(1);
$('zoomIn').onclick = () => zoomTo(zoom * 1.25);
$('zoomOut').onclick = () => zoomTo(zoom / 1.25);
$('zoomFit').onclick = fit;
for (const id of ['grid', 'guides', 'snap']) $(id).onchange = drawOverlay;
addEventListener('resize', fit);

// ---------- 預覽控制 ----------
$('state').append(...STATES.map(([v, t]) => el('option', { value: v, textContent: t })));
$('state').onchange = () => setState($('state').value);
for (const id of ['simScore', 'simTime']) $(id).oninput = () => { outputs(); render(); };
$('play').onclick = () => { if (!ready) return; const v = video(); v.paused ? v.play() : v.pause(); };
$('seek').oninput = () => { if (ready && video().duration) { video().pause(); video().currentTime = $('seek').value / 1000 * video().duration; } };
(function tick() {
  if (ready) {
    const v = video();
    $('play').textContent = v.paused ? '▶ 播放' : '⏸ 暫停';
    if (v.duration && document.activeElement !== $('seek')) $('seek').value = v.currentTime / v.duration * 1000;
    $('timeText').textContent = v.currentTime.toFixed(1) + 's';
  }
  requestAnimationFrame(tick);
})();

// ---------- 啟動 ----------
async function start() {
  win = $('game').contentWindow; doc = win.document;
  if (ready || !doc.getElementById('frame')) return;
  ready = true;
  win.eval('idleAnim.stop()');
  // 預覽用：不播進場動畫（量位置才準）、讓新增的圖片點得到
  doc.head.appendChild(Object.assign(doc.createElement('style'), { textContent: '.card{animation:none}.design-overlay{pointer-events:auto!important}.smoke{display:none}' }));
  for (const id of ['idleVideo', 'tdgVideo']) {             // 轉成 blob，任何伺服器都能拖時間軸
    const v = doc.getElementById(id);
    fetch(v.src).then(r => r.blob()).then(b => { v.loop = true; v.src = URL.createObjectURL(b); });
  }
  try { manifest = await (await fetch('../assets/fonts/manifest.json', { cache: 'no-store' })).json(); } catch (e) { manifest = []; }
  try { serverOk = (await fetch('/__design/ping', { headers: { 'X-Shenka-Design': '1' } })).ok; } catch (e) { serverOk = false; }
  fit(); refresh();
  doc.fonts.ready.then(() => { drawOverlay(); drawInspector(); });
  status(serverOk ? '本機存檔伺服器已連線' : '未連到存檔伺服器：匯入與套用會改用下載／暫存');
}
$('game').addEventListener('load', start);
if ($('game').contentDocument?.readyState === 'complete' && $('game').contentWindow.location.href.includes('preview=1')) start();
