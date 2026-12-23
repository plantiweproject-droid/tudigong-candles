'use strict';
/* 展場設定。只有「設定值」會存在 localStorage，不存任何遊玩紀錄、語音或錄音。 */
(function (root) {
  const KEY = 'shenka-v6-config';
  const DEFAULTS = {
    roundSeconds: 20, resultSeconds: 5, lightingMs: 1200,
    voice: true, touch: true, cake: true,
    playlist: ['assets/idle.mp4'],
    sens: 1.5, noiseMult: 2.5, minRms: 0.012, flatness: 0.05,   // sens 1.5：使用者實測選定（v5 是 1）
    deviceId: '',
  };
  const RANGES = {
    roundSeconds: [5, 60], resultSeconds: [2, 30], lightingMs: [200, 5000],
    sens: [0.25, 4], noiseMult: [1.2, 6], minRms: [0.002, 0.1], flatness: [0.01, 0.5],
  };
  // shortcut: 語音辨識效果差，暫時停用；改回 true 就恢復（voice-recognition.js 保留著）
  const VOICE_AVAILABLE = false;
  const VIDEO_PATH = /^assets\/(?!.*\.\.)[^\\?#:]+\.(mp4|webm)$/i;

  // 校正時若有人搶先吹氣，環境音會量得過高、整局吹不熄，所以門檻要有上限
  // shortcut: 固定上限，環境音 RMS 長期高於 0.06 的場地要調高
  const MAX_THRESHOLD = 0.06;
  const blowThreshold = (baseline, c) => Math.max(Math.min(baseline * c.noiseMult, MAX_THRESHOLD), c.minRms);

  function sanitize(src) {
    const s = src && typeof src === 'object' ? src : {};
    const out = { ...DEFAULTS, playlist: [...DEFAULTS.playlist] };
    for (const [k, [lo, hi]] of Object.entries(RANGES)) {
      const n = typeof s[k] === 'string' && s[k].trim() === '' ? NaN : Number(s[k]);
      if (s[k] != null && Number.isFinite(n)) out[k] = Math.min(hi, Math.max(lo, n));
    }
    for (const k of ['voice', 'touch', 'cake']) if (typeof s[k] === 'boolean') out[k] = s[k];
    if (!VOICE_AVAILABLE) out.voice = false;                  // 舊的已存設定也一併關掉
    if (!out.voice && !out.touch) out.touch = true;          // 兩種啟動方式不能同時關掉
    if (Array.isArray(s.playlist)) {
      const list = [...new Set(s.playlist.map(p => String(p).trim()).filter(p => VIDEO_PATH.test(p)))].slice(0, 20);
      if (list.length) out.playlist = list;
    }
    if (typeof s.deviceId === 'string') out.deviceId = s.deviceId.slice(0, 200);
    return out;
  }
  function load(storage) {
    try { return sanitize(JSON.parse((storage || root.localStorage).getItem(KEY))); } catch (e) { return sanitize(null); }
  }
  function save(cfg, storage) {
    const clean = sanitize(cfg);
    try { (storage || root.localStorage).setItem(KEY, JSON.stringify(clean)); } catch (e) { console.warn('設定無法儲存', e); }
    return clean;
  }

  const api = { KEY, VOICE_AVAILABLE, DEFAULTS, RANGES, blowThreshold, sanitize, load, save };
  if (typeof module !== 'undefined') module.exports = api;
  root.ShenkaConfig = api;
})(typeof window !== 'undefined' ? window : globalThis);
