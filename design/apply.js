'use strict';
/* 版面設定的套用層：正式遊戲與編輯器預覽共用同一份，所以匯出結果一定和預覽一致。
   只能改下面列出的介面元素；場景、影片、燭芯、火焰、麥克風、計分都不在清單裡。 */
(function (root) {
  const ELEMENTS = [
    { id: 'counter', name: '剩餘根數與秒數', sel: '#frame .counter', svg: true },
    { id: 'countdown', name: '最後 3 秒大字', sel: '#frame .countdown' },
    { id: 'hint', name: '操作提示', sel: '#frame #hint', text: '#frame #hint' },
    { id: 'start', name: '開始按鈕', sel: '#frame #start', text: '#frame #start' },
  ];
  const FONTS = { serif: 'var(--serif)', sans: 'var(--cjk), system-ui, "PingFang TC", "Noto Sans TC", sans-serif' };
  const NUM = { size: [1, 400], weight: [100, 900], spacing: [-20, 100], lineHeight: [0.5, 5], borderWidth: [0, 60],
    radius: [0, 400], opacity: [0, 1], dx: [-2000, 2000], dy: [-2000, 2000], x: [-2000, 2000], y: [-2000, 2000],
    w: [1, 2000], h: [1, 2000], rotate: [-360, 360], scale: [0.05, 20], z: [-10, 100] };
  const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const FAMILY = /^[\p{L}\p{N} _.\-]{1,80}$/u;
  // 只接受本專案資料夾裡的檔案或內嵌資料，匯入的 JSON 不能指到外部網址
  const ASSET = /^(assets\/(design|fonts)\/[\p{L}\p{N} _.\-]+\.(svg|png|otf|ttf|woff2?)|data:(image\/(png|svg\+xml)|font\/[\w\-]+|application\/[\w.\-]+);base64,[A-Za-z0-9+/=]+)$/iu;

  function cleanProps(src) {
    const out = {};
    if (!src || typeof src !== 'object') return out;
    for (const [k, [lo, hi]] of Object.entries(NUM)) {
      if (typeof src[k] === 'number' && Number.isFinite(src[k])) out[k] = Math.min(hi, Math.max(lo, src[k]));
    }
    for (const k of ['color', 'bg', 'borderColor']) if (COLOR.test(src[k])) out[k] = src[k];
    if (['left', 'center', 'right'].includes(src.align)) out.align = src.align;
    if (typeof src.font === 'string' && FAMILY.test(src.font)) out.font = src.font;
    if (['idle', 'game'].includes(src.when)) out.when = src.when;   // 上傳的圖：只在待機／只在遊戲中
    if (typeof src.text === 'string') out.text = src.text.slice(0, 200);
    if (src.visible === false) out.visible = false;
    if (src.locked === true) out.locked = true;
    return out;
  }

  function sanitize(d) {
    if (!d || typeof d !== 'object' || d.version !== 1) throw new Error('不是版面設定檔（version 必須是 1）');
    const out = { version: 1, elements: {}, overlays: [], fonts: [] };
    for (const e of ELEMENTS) {
      if (e.overlay) continue;
      const p = cleanProps(d.elements && d.elements[e.id]);
      if (Object.keys(p).length) out.elements[e.id] = p;
    }
    for (const o of Array.isArray(d.overlays) ? d.overlays.slice(0, 40) : []) {
      if (!o || !/^[a-z0-9\-]{1,40}$/i.test(o.id) || !ASSET.test(o.src)) continue;
      out.overlays.push({ ...cleanProps(o), id: o.id, src: o.src, name: String(o.name || o.id).slice(0, 60) });
    }
    for (const f of Array.isArray(d.fonts) ? d.fonts.slice(0, 40) : []) {
      if (f && FAMILY.test(f.family) && ASSET.test(f.file)) out.fonts.push({ family: f.family, file: f.file });
    }
    return out;
  }

  function fontStack(name) {
    return FONTS[name] || `"${name}", var(--serif)`;
  }

  function declarations(p) {
    const d = [];
    const add = (k, v) => d.push(`${k}: ${v};`);
    if (p.font) add('font-family', fontStack(p.font));
    if (p.size != null) add('font-size', p.size + 'px');
    if (p.weight != null) add('font-weight', p.weight);
    if (p.spacing != null) add('letter-spacing', p.spacing + 'px');
    if (p.lineHeight != null) add('line-height', p.lineHeight);
    if (p.align) add('text-align', p.align);
    if (p.color) add('color', p.color);
    if (p.bg) add('background', p.bg);
    if (p.borderColor) add('border-color', p.borderColor);
    if (p.borderWidth != null || p.borderColor) { add('border-style', 'solid'); add('border-width', (p.borderWidth != null ? p.borderWidth : 1) + 'px'); }
    if (p.radius != null) add('border-radius', p.radius + 'px');
    if (p.opacity != null) add('opacity', p.opacity);
    // translate / rotate / scale 是獨立屬性，不會蓋掉原本的 transform 動畫，也不會推擠其他元素
    if (p.dx || p.dy) add('translate', `${p.dx || 0}px ${p.dy || 0}px`);
    if (p.rotate) add('rotate', p.rotate + 'deg');
    if (p.scale != null && p.scale !== 1) add('scale', p.scale);
    if (p.w != null) add('width', p.w + 'px');
    if (p.h != null) add('height', p.h + 'px');
    if (p.z != null) { add('z-index', p.z); add('position', 'relative'); }
    if (p.visible === false) add('visibility', 'hidden');
    return d;
  }

  function css(design) {
    const out = [];
    for (const f of design.fonts) out.push(`@font-face {\n  font-family: "${f.family}";\n  src: url("${f.file}");\n  font-display: swap;\n}`);
    for (const e of ELEMENTS) {
      const p = design.elements[e.id];
      const d = p && !e.overlay ? declarations(p) : [];
      if (d.length) out.push(`${e.sel} {\n  ${d.join('\n  ')}\n}`);
    }
    for (const o of design.overlays) {
      const { dx, dy, z, ...rest } = o;
      const d = ['position: absolute;', `left: ${o.x || 0}px;`, `top: ${o.y || 0}px;`, `z-index: ${z != null ? z : 8};`,
        'pointer-events: none;', 'object-fit: contain;', ...declarations(rest)];
      if (o.h == null) d.push('height: auto;');
      out.push(`#frame .design-overlay.dz-${o.id} {\n  ${d.join('\n  ')}\n}`);
      const idle = ':is([data-state="IDLE"], [data-state="INITIALIZING"])';
      if (o.when) out.push(`#frame${o.when === 'idle' ? `:not(${idle})` : idle} .design-overlay.dz-${o.id} {\n  visibility: hidden;\n}`);
    }
    return out.join('\n\n') + '\n';
  }

  function apply(doc, design) {
    let style = doc.getElementById('design-style');
    if (!style) { style = doc.createElement('style'); style.id = 'design-style'; doc.head.appendChild(style); }
    style.textContent = css(design);
    for (const e of ELEMENTS) {
      const node = e.text && doc.querySelector(e.text);
      if (!node) continue;
      if (node.dataset.orig == null) node.dataset.orig = node.textContent;
      const p = design.elements[e.id];
      const want = p && p.text != null ? p.text : node.dataset.orig;
      if (node.textContent !== want) node.textContent = want;
    }
    doc.querySelectorAll('.design-overlay').forEach(n => n.remove());
    for (const o of design.overlays) {
      const img = doc.createElement('img');
      img.className = `design-overlay dz-${o.id}`;
      img.dataset.id = o.id;
      img.alt = o.name;
      img.src = o.src;
      doc.getElementById('frame').appendChild(img);
    }
  }

  const api = { ELEMENTS, FONTS, sanitize, css, apply, fontStack };
  if (typeof module !== 'undefined') module.exports = api;
  root.DesignApply = api;

  // 正式遊戲：有存過版面就套上去（編輯器的預覽框自己控制，不在這裡套）
  if (root.document && root.SHENKA_DESIGN && !/[?&]preview=1/.test(root.location.search)) {
    try { apply(root.document, sanitize(root.SHENKA_DESIGN)); } catch (e) { console.warn('版面設定無法套用', e); }
  }
})(typeof window !== 'undefined' ? window : globalThis);
