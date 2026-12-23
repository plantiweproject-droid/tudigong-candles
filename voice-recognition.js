'use strict';
/* 語音啟動（Web Speech API，需要網路，不是離線辨識）。辨識文字只在記憶體比對，不儲存。
   之後要換成離線關鍵詞辨識，只要提供同樣的 { supported, status, start, stop, restart } 即可。 */
(function (root) {
  const normalize = s => String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const isGreeting = s => /生日快[樂乐]|happybirthday/.test(normalize(s));

  function createVoiceRecognizer({ Recognition, onMatch, onStatus = () => {}, setTimer, clearTimer, now }) {
    setTimer = setTimer || ((fn, ms) => setTimeout(fn, ms));
    clearTimer = clearTimer || (id => clearTimeout(id));
    now = now || (() => performance.now());
    let rec = null, wanted = false, blocked = false, failures = 0, timer = 0;

    const api = {
      supported: !!Recognition,
      status: Recognition ? 'off' : 'unsupported',   // unsupported | off | listening | retrying | blocked
      error: '',
      active: () => !!rec,
      start() {
        if (!Recognition || blocked || wanted) return;
        wanted = true;
        spawn();
      },
      stop() {
        wanted = false;
        clearTimer(timer);
        if (rec) {
          const r = rec;
          rec = null;
          r.onstart = r.onresult = r.onerror = r.onend = null;   // 晚到的結果直接丟掉
          try { r.abort(); } catch (e) { /* 已經停了 */ }
        }
        if (Recognition && !blocked) set('off');
      },
      restart() { blocked = false; failures = 0; api.stop(); api.error = ''; api.start(); },
    };
    function set(s) { api.status = s; onStatus(s); }
    function retry(delay) {
      if (delay == null) { delay = Math.min(30000, 1000 * 2 ** failures); failures++; set('retrying'); }
      clearTimer(timer);
      timer = setTimer(spawn, delay);
    }
    function spawn() {
      if (!wanted || rec) return;              // 同時只會有一個辨識實例
      const r = new Recognition();
      r.lang = 'zh-TW';
      r.continuous = true;
      r.interimResults = false;
      let error = '', started = now();
      r.onstart = () => { started = now(); set('listening'); };
      r.onresult = e => {
        if (r !== rec || !wanted) return;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal && isGreeting(e.results[i][0].transcript)) { api.stop(); onMatch(); return; }
        }
      };
      r.onerror = e => {
        if (r !== rec) return;
        error = e.error;
        if (error !== 'no-speech' && error !== 'aborted') api.error = error;
        if (error === 'not-allowed' || error === 'service-not-allowed') blocked = true;   // 要人工處理，不自動重試
      };
      r.onend = () => {
        if (r !== rec) return;
        rec = null;
        if (!wanted) return;
        if (blocked) { wanted = false; set('blocked'); return; }
        // 正常聽了一陣子才結束 → 很快接回；馬上就結束或出錯 → 指數退避，避免瘋狂重啟
        const healthy = (!error || error === 'no-speech' || error === 'aborted') && now() - started > 2000;
        if (healthy) { failures = 0; api.error = ''; retry(300); } else retry();
      };
      rec = r;
      try { r.start(); } catch (e) { rec = null; api.error = e.name; retry(); }
    }
    return api;
  }

  const api = { normalize, isGreeting, createVoiceRecognizer };
  if (typeof module !== 'undefined') module.exports = api;
  root.ShenkaVoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
