'use strict';
/* 唯一的狀態轉換入口。round 是本局代號：換局後，舊局排的計時器和非同步回呼一律失效。 */
(function (root) {
  const TABLE = {
    BOOT: ['INITIALIZING'],
    INITIALIZING: ['IDLE'],
    IDLE: ['TRANSITION'],
    TRANSITION: ['LIGHTING'],
    LIGHTING: ['PLAYING'],
    PLAYING: ['RESULT'],
    RESULT: ['CAKE_CUTTING'],
    CAKE_CUTTING: ['RESETTING'],
    RESETTING: ['IDLE'],
    DEVICE_ERROR: [],
  };
  const NEW_ROUND = ['TRANSITION', 'RESETTING', 'DEVICE_ERROR'];

  function canGo(from, to) {
    if (from === to || from === 'BOOT' && to !== 'INITIALIZING') return false;
    if (to === 'DEVICE_ERROR') return true;                       // 任何作用中狀態都能進故障
    if (to === 'RESETTING') return from !== 'IDLE';               // 強制回待機
    return TABLE[from].includes(to);
  }

  function createGame(onEnter, timers) {
    const set = timers ? timers.set : (fn, ms) => setTimeout(fn, ms);
    const clear = timers ? timers.clear : id => clearTimeout(id);
    const ids = new Set();
    const game = {
      state: 'BOOT',
      round: 0,
      go(next) {
        if (!canGo(game.state, next)) return false;
        const prev = game.state;
        if (NEW_ROUND.includes(next)) { game.round++; game.clearTimers(); }
        game.state = next;
        onEnter(next, prev);
        return true;
      },
      later(ms, fn) {
        const round = game.round;
        const id = set(() => { ids.delete(id); if (round === game.round) fn(); }, ms);
        ids.add(id);
        return id;
      },
      cancel(id) { clear(id); ids.delete(id); },
      clearTimers() { ids.forEach(clear); ids.clear(); },
      pending: () => ids.size,
    };
    return game;
  }

  const api = { TABLE, canGo, createGame };
  if (typeof module !== 'undefined') module.exports = api;
  root.ShenkaState = api;
})(typeof window !== 'undefined' ? window : globalThis);
