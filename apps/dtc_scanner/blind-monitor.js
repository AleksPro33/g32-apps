'use strict';
// Foreground and background share the same request budget and archive.
const {create} = require('./blind-history');
const FRESH = 1500;
const valid = b => Number.isInteger(b) && b >= 0 && b <= 255;
const accept = u => u && ((u[0] === 0x62 && u[1] === 0xD3 && u[2] === 0x47) ||
    (u[0] === 0x7F && u[1] === 0x22));
const usable = d => d && d.available && d.stateSeen && !d.parkedSince && !d.offSince &&
    d.ignitionUntil === Infinity && !d.parked();

function monitor(dir, enabled, now) {
    now = now || Date.now;
    const history = create(dir);
    const state = {history, at: null, pair: null, note: '', tick, stop};
    let epoch = 0, running = false, inFlight = false, due = 0, flushAt = 0, misses = 0;
    function gap(note) {
        history.gap();
        state.pair = null;
        state.note = note;
    }
    function stop() {
        if (!running) return;
        running = false;
        epoch++;
        due = misses = 0;
        gap('');
        history.flush();
    }
    function fail(note, permanent) {
        gap(note);
        due = permanent ? Infinity : now() + Math.min(15000, 1000 * Math.pow(2, Math.min(4, misses++)));
    }
    async function tick(diag) {
        if (!enabled(diag)) return stop();
        running = true;
        const t = now();
        if (t >= flushAt || t < flushAt - 5000) { history.flush(); flushAt = t + 5000; }
        if (state.at !== null && (t < state.at || t - state.at > FRESH) && state.pair) gap('Данные устарели');
        if (due === Infinity) return;
        if (!usable(diag)) {
            gap(!diag || !diag.available ? 'Ожидание связи' : 'Ожидание зажигания');
            return;
        }
        if (inFlight || (t < due && due - t <= 15000)) return;
        const key = epoch;
        const current = () => key === epoch && enabled(diag) && usable(diag);
        inFlight = true;
        due = t + 500;
        try {
            // Fixed physical read. The existing transaction queue rechecks current before dispatch.
            const u = await diag.physical(0x40, 0x22, [0xD3, 0x47], 1200, accept,
                {current, maxRetries: 0, hardTimeoutMs: 2000, callTimeoutMs: 1800});
            if (key !== epoch) return;
            if (!current()) return gap('Чтение приостановлено');
            if (accept(u) && u[0] === 0x7F && u.length === 3 && valid(u[2])) {
                const code = u[2];
                return fail('Отказ BDC · ' + code.toString(16).toUpperCase(), [0x11,0x12,0x13,0x31,0x33,0x7F].includes(code));
            }
            if (!Array.isArray(u) || !accept(u) || u[0] !== 0x62 || u.length !== 5 || !u.every(valid))
                return fail(u ? 'Неизвестный ответ' : 'Нет ответа BDC');
            const at = now();
            if (at < t || at - t > FRESH) return fail('Ответ с задержкой');
            if (state.at !== null && (at < state.at || at - state.at > FRESH)) history.gap();
            state.at = at;
            state.pair = u.slice(3);
            state.note = '';
            misses = 0;
            const previous = history.rows[0];
            history.sample(u[3], u[4], at);
            if (previous !== history.rows[0]) history.flush();
        } catch (e) {
            if (key === epoch) fail(/^G32_QUEUE_(ENOENT|ECONNREFUSED|EACCES|CLOSED)/.test(e && e.message)
                ? 'Нет связи с Comfort' : /^G32_QUEUE_/.test(e && e.message) ? 'Очередь занята' : 'Нет связи с BDC');
        } finally { inFlight = false; }
    }
    return state;
}
module.exports = {monitor};
