'use strict';
/* 工作人員面板，只有網址帶 ?admin=1 才載入。這是方便入口，不是權限保護。
   即時數值只顯示、不記錄；localStorage 只存設定值。 */
(() => {
  document.body.classList.add('admin');
  const style = document.createElement('style');
  style.textContent = `
    #adminPanel { position: fixed; top: 0; right: 0; bottom: 0; width: 340px; max-width: 60vw; z-index: 50; overflow-y: auto; padding: 12px; background: #202226; color: #eee; font: 13px/1.5 var(--cjk), system-ui, "PingFang TC", sans-serif; text-align: left; user-select: text; }
    #adminPanel.closed { display: none; }
    #adminToggle { position: fixed; right: 8px; bottom: 8px; z-index: 51; }
    #adminPanel h2 { font-size: 13px; margin: 14px 0 6px; border-bottom: 1px solid #44474e; padding-bottom: 3px; }
    #adminPanel dl { display: grid; grid-template-columns: 110px 1fr; gap: 2px 8px; }
    #adminPanel dt { color: #9a9da5; }
    #adminPanel dd { font-variant-numeric: tabular-nums; word-break: break-all; }
    #adminPanel label { display: grid; grid-template-columns: 1fr 100px; align-items: center; gap: 8px; margin-bottom: 4px; }
    #adminPanel input[type=checkbox] { justify-self: start; }
    #adminPanel input, #adminPanel select, #adminPanel textarea, #adminPanel button, #adminToggle { font: inherit; background: #2d3036; color: #eee; border: 1px solid #4a4d55; border-radius: 5px; padding: 3px 7px; }
    #adminPanel textarea, #adminPanel select { width: 100%; }
    #adminPanel .btns { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
    #adminPanel button, #adminToggle { cursor: pointer; }
    #adminMsg { color: #ffcf6b; min-height: 1.5em; }`;
  document.head.appendChild(style);

  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const panel = el('aside', { id: 'adminPanel' });
  const msg = el('p', { id: 'adminMsg' });
  const say = t => { msg.textContent = t; };
  const h2 = t => el('h2', { textContent: t });
  const btn = (text, onclick) => el('button', { type: 'button', textContent: text, onclick });
  const row = (...b) => el('div', { className: 'btns' }, ...b);

  // ---------- 即時監看 ----------
  const fields = ['目前流程', '麥克風', '麥克風狀態', '麥克風權限', '語音辨識', '語音運作中', 'RMS 音量', '頻譜平坦度', '吹氣強度', '待機影片', '切蛋糕影片', '最近錯誤'];
  const dd = fields.map(() => el('dd'));
  const monitor = el('dl', {}, ...fields.flatMap((f, i) => [el('dt', { textContent: f }), dd[i]]));
  const STATUS = { unsupported: '此瀏覽器不支援', off: '已停止', listening: '聆聽中', retrying: '重試中（服務或網路異常）', blocked: '權限被拒，需手動重啟' };
  setInterval(() => {
    if (game.state !== 'PLAYING') lastReading = analyseNow();
    const idle = idleAnim.status();
    [game.state,
      mic.info.label || '尚未初始化',
      mic.live() ? '可用' : mic.info.error ? '異常：' + mic.info.error : '未開啟',
      mic.info.permission,
      STATUS[voice.status],
      voice.active() ? '是' : '否',
      lastReading.rms.toFixed(4) + `（門檻 ${threshold.toFixed(4)}）`,
      lastReading.flatness.toFixed(3),
      mic.simulating() ? lastReading.level + '（模擬）' : lastReading.level,
      (idle.playing ? '播放中 ' : '停止 ') + idle.current.replace('assets/', '') + (idle.failed.length ? `；失敗 ${idle.failed.join('、')}` : ''),
      !els.cake.getAttribute('src') ? '未播放' : els.cake.paused ? '載入中' : '播放中',
      [lastError, voice.error && '語音：' + voice.error, idle.error].filter(Boolean).join('；') || '無',
    ].forEach((v, i) => { dd[i].textContent = v; });
  }, 250);

  // ---------- 操作 ----------
  const devices = el('select', { ariaLabel: '選擇麥克風' });
  async function listDevices() {
    const list = await mic.devices();
    devices.replaceChildren(el('option', { value: '', textContent: '系統預設麥克風' }),
      ...list.filter(d => d.deviceId && d.deviceId !== 'default').map((d, i) => el('option', { value: d.deviceId, textContent: d.label || `麥克風 ${i + 1}（授權後顯示名稱）` })));
    devices.value = cfg.deviceId;
  }
  function forceIdle() { if (game.state !== 'IDLE') game.go('RESETTING'); }
  devices.onchange = async () => {
    change('deviceId', devices.value);
    forceIdle(); mic.close();
    await initMic();
    say(mic.live() ? '已切換麥克風' : '切換失敗');
  };
  async function init() { await initMic(); await listDevices(); say(mic.live() ? '麥克風已就緒' : lastError); }
  async function recalibrate() {
    if (!['IDLE', 'DEVICE_ERROR'].includes(game.state)) return say('請先回到待機');
    say('校正中，請保持安靜…');
    try { await mic.ensure(); const b = await mic.calibrate(2000); say(`校正完成，環境音 ${b.toFixed(4)}`); }
    catch (e) { say(micErrorText(e)); }
  }
  function testGame(preset) {
    if (game.state !== 'IDLE') return say('請先回到待機（強制回待機）');
    requestGameStart('keyboard', { test: true, preset });
    say(preset == null ? '測試局開始：等「請對著麥克風吹氣」後按模擬吹氣' : '測試結算畫面');
  }
  function blow(ratio, name) {
    if (game.state !== 'PLAYING') return say('要在遊戲中才能模擬');
    mic.simulate(ratio, 900);
    say('模擬' + name);
  }
  async function testCake() {
    if (!cfg.cake) return say('切蛋糕影片目前停用');
    const found = await fetch('assets/cake-cutting.mp4', { method: 'HEAD' }).then(r => r.ok, () => false);
    if (!found) return say('找不到 assets/cake-cutting.mp4，遊戲會自動略過這一段');
    testGame(0);
    const timer = setInterval(() => {
      if (game.state === 'RESULT' && !els.result.hidden) { game.go('CAKE_CUTTING'); clearInterval(timer); }
      else if (game.state === 'IDLE') clearInterval(timer);
    }, 100);
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => say('瀏覽器不允許全螢幕'));
  }

  // ---------- 設定 ----------
  const LABELS = {
    roundSeconds: ['每局秒數', 1], resultSeconds: ['結果閱讀停留（秒）', 1],
    lightingMs: ['點燃時間（毫秒）', 50],
    sens: ['靈敏度倍率', 0.05], noiseMult: ['門檻＝環境音 ×', 0.1], minRms: ['最低門檻 RMS', 0.001], flatness: ['平坦度下限', 0.005],
  };
  const inputs = {};
  function change(key, value) {
    cfg = ShenkaConfig.save({ ...cfg, [key]: value });
    fill();
    if (game.state === 'IDLE') {
      if (key === 'playlist') { idleAnim.stop(); idleAnim.play(); }
      syncVoice(); showIdleUi();
    }
  }
  function fill() {
    for (const [k, input] of Object.entries(inputs)) {
      if (input.type === 'checkbox') input.checked = cfg[k];
      else input.value = k === 'playlist' ? cfg.playlist.join('\n') : cfg[k];
    }
  }
  const numbers = Object.entries(LABELS).map(([k, [text, step]]) => {
    const [min, max] = ShenkaConfig.RANGES[k];
    inputs[k] = el('input', { type: 'number', min, max, step });
    inputs[k].onchange = () => change(k, inputs[k].value);
    const off = k === 'voice' && !ShenkaConfig.VOICE_AVAILABLE;
    inputs[k].disabled = off;
    return el('label', {}, off ? text + '（暫時停用）' : text, inputs[k]);
  });
  const toggles = [['voice', '語音啟動'], ['touch', '觸控／滑鼠啟動'], ['cake', '切蛋糕影片']].map(([k, text]) => {
    inputs[k] = el('input', { type: 'checkbox' });
    inputs[k].onchange = () => {
      const other = k === 'voice' ? 'touch' : 'voice';
      if (k !== 'cake' && !inputs[k].checked && !cfg[other]) { inputs[k].checked = true; return say('語音和觸控不能同時關閉'); }
      change(k, inputs[k].checked);
    };
    return el('label', {}, text, inputs[k]);
  });
  inputs.playlist = el('textarea', { rows: 4, spellcheck: false });
  inputs.playlist.onchange = () => { change('playlist', inputs.playlist.value.split('\n')); say('播放清單已更新（只接受 assets/ 裡的 mp4、webm）'); };

  panel.append(
    el('strong', { textContent: '工作人員面板' }), msg,
    h2('裝置監看'), monitor,
    h2('麥克風'), devices,
    row(btn('啟用麥克風', init), btn('重新校正', recalibrate), btn('重啟語音辨識', () => { voice.restart(); syncVoice(); say('語音辨識已重啟'); })),
    h2('流程控制'),
    row(btn('開始測試局', () => testGame()), btn('強制回待機', forceIdle), btn('全螢幕切換', fullscreen)),
    row(btn('模擬弱吹', () => blow(1.2, '弱吹')), btn('模擬中吹', () => blow(2, '中吹')), btn('模擬強吹', () => blow(3, '強吹')), btn('模擬超強吹', () => blow(5, '超強吹'))),
    row(...[[0, '結算 0–3'], [6, '結算 4–8'], [11, '結算 9–13'], [16, '結算 14–17'], [18, '結算 18']].map(([n, t]) => btn(t, () => testGame(n)))),
    row(btn('測試切蛋糕影片', testCake), btn('切換待機影片', () => { if (game.state !== 'IDLE') return say('只有待機時能切換'); if (cfg.playlist.length < 2) return say('播放清單只有一支影片'); idleAnim.next(); })),
    h2('遊戲設定'), ...numbers, ...toggles,
    el('p', { textContent: '待機影片清單（一行一個）' }), inputs.playlist,
    row(btn('恢復預設設定', () => { if (confirm('把所有設定恢復成預設值？')) { cfg = ShenkaConfig.save(ShenkaConfig.DEFAULTS); fill(); if (game.state === 'IDLE') { idleAnim.stop(); idleAnim.play(); syncVoice(); showIdleUi(); } say('已恢復預設'); } })),
  );
  const toggle = el('button', { id: 'adminToggle', type: 'button', textContent: '面板', onclick: () => { panel.classList.toggle('closed'); fitFrame(); } });
  document.body.append(panel, toggle);
  fill(); listDevices(); fitFrame();
  navigator.mediaDevices?.addEventListener?.('devicechange', listDevices);
})();
