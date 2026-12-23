'use strict';
/* 吹氣偵測用的麥克風。整個展期重複使用同一條音訊串流；不錄音、不儲存任何聲音。 */
(function (root) {
  function createMicrophone({ getDeviceId, onFault }) {
    let ctx = null, stream = null, analyser = null, timeBuf, freqBuf, opening = null, muteTimer = 0, sim = null;
    const info = { permission: 'unknown', error: '', label: '', baseline: 0 };

    const track = () => stream && stream.getAudioTracks()[0];
    const live = () => !!track() && track().readyState === 'live' && !track().muted;

    function close() {
      clearTimeout(muteTimer);
      const t = track();
      if (t) t.onended = t.onmute = t.onunmute = null;
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (ctx) { ctx.onstatechange = null; ctx.close().catch(() => {}); }
      ctx = stream = analyser = null;
    }
    function fault(msg) { info.error = msg; close(); onFault(msg); }

    async function open() {
      if (!root.isSecureContext) throw new Error('INSECURE');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('UNSUPPORTED');
      close();
      // AudioContext 要在點擊當下建立（iOS），所以放在第一個 await 之前
      ctx = new (root.AudioContext || root.webkitAudioContext)();
      ctx.resume().catch(() => {});
      const mine = ctx;
      const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      const id = getDeviceId();
      let s;
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...base, deviceId: { exact: id } } : base });
      } catch (e) {
        if (!id || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e;
        s = await navigator.mediaDevices.getUserMedia({ audio: base });   // 指定的麥克風不在就用預設
      }
      if (ctx !== mine) { s.getTracks().forEach(t => t.stop()); throw new Error('ABORTED'); }
      stream = s;
      info.permission = 'granted';
      const t = track();
      info.label = (t && t.label) || '（預設麥克風）';
      if (t) {
        t.onended = () => fault('麥克風已中斷');
        t.onmute = () => { clearTimeout(muteTimer); muteTimer = setTimeout(() => { if (track() === t && t.muted) fault('麥克風被靜音'); }, 1500); };
        t.onunmute = () => clearTimeout(muteTimer);
      }
      const src = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.2;
      src.connect(analyser);
      timeBuf = new Float32Array(analyser.fftSize);
      freqBuf = new Float32Array(analyser.frequencyBinCount);
      ctx.onstatechange = () => { if (ctx === mine && ctx.state !== 'running') ctx.resume().catch(() => {}); };
    }

    // 確認串流可用；沒開就開。失敗時丟出錯誤
    async function ensure() {
      try {
        if (!live()) {
          opening = opening || open().finally(() => { opening = null; });
          await opening;
        }
        if (ctx.state !== 'running') {
          await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1000))]);
          if (ctx.state !== 'running') throw new Error('SUSPENDED');
        }
        if (!live()) throw new Error('NotReadableError');
        info.error = '';
      } catch (e) {
        const name = e.name === 'Error' ? e.message : e.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') info.permission = 'denied';
        info.error = name;
        if (name !== 'SUSPENDED') close();
        throw e;
      }
    }

    // RMS 音量與頻譜平坦度（沿用 v5 算法）
    function read(threshold) {
      if (sim) {
        if (performance.now() < sim.until) return { rms: threshold * sim.ratio, flatness: 0.5 };
        sim = null;
      }
      if (!analyser) return { rms: 0, flatness: 0 };
      analyser.getFloatTimeDomainData(timeBuf);
      let sq = 0;
      for (let i = 0; i < timeBuf.length; i++) sq += timeBuf[i] * timeBuf[i];
      const rms = Math.sqrt(sq / timeBuf.length);
      analyser.getFloatFrequencyData(freqBuf);
      const binHz = ctx.sampleRate / analyser.fftSize;
      const lo = Math.max(1, Math.floor(100 / binHz));
      const hi = Math.min(freqBuf.length - 1, Math.floor(4000 / binHz));
      let logSum = 0, linSum = 0, n = 0;
      for (let i = lo; i <= hi; i++) {
        // 乘上頻率做「預強調」：吹氣的風切聲低頻特別重，補償後才看得出它是寬頻雜訊
        const p = Math.pow(10, Math.max(freqBuf[i], -140) / 10) * (i * binHz / 1000);
        logSum += Math.log(p); linSum += p; n++;
      }
      return { rms, flatness: n && linSum > 0 ? Math.exp(logSum / n) / (linSum / n) : 0 };
    }

    // 錄一段環境音，取第 80 百分位數當噪音基準
    function calibrate(ms) {
      return new Promise(resolve => {
        const vals = [], end = performance.now() + ms;
        (function step() {
          vals.push(read(0).rms);
          if (performance.now() < end) return setTimeout(step, 16);
          vals.sort((a, b) => a - b);
          info.baseline = vals[Math.floor(vals.length * 0.8)] || 0;
          resolve(info.baseline);
        })();
      });
    }

    async function devices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    }
    async function queryPermission() {
      try {
        const p = await navigator.permissions.query({ name: 'microphone' });
        info.permission = p.state;
        p.onchange = () => { info.permission = p.state; if (p.state === 'denied' && stream) fault('麥克風權限被收回'); };
      } catch (e) { /* 瀏覽器不支援查詢 */ }
      return info.permission;
    }
    if (navigator.mediaDevices) {
      navigator.mediaDevices.addEventListener?.('devicechange', () => { if (stream && !live()) fault('麥克風裝置變更'); });
    }
    // 只在 ?admin=1 有效：用同一套偵測流程模擬吹氣
    function simulate(ratio, ms) { if (root.SHENKA_ADMIN) sim = { ratio, until: performance.now() + ms }; }

    return { info, ensure, close, read, calibrate, devices, queryPermission, simulate, live, clearSim() { sim = null; }, simulating: () => !!sim };
  }
  root.createMicrophone = createMicrophone;
})(typeof window !== 'undefined' ? window : globalThis);
