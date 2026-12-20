// Inserted into src/main.js, inside the original module. No SDK imports.
const SIDES = ['driver', 'passenger'];
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
function stamp() { return { wall: Date.now(), m: mono() }; }
function age(t) {
    if (!t) return Infinity;
    const a = Date.now() - t.wall, b = mono() - t.m;
    return a < 0 || b < 0 ? Infinity : Math.max(a, b);
}
let seen = null, armed = null, confirm = null, pending = null, pendingJob = null;
let note = '', noteAt = null, asleep = true, unfocused = false, disconnected = false;
let noData = 'Ожидание данных Comfort';
function feedback(msg) { note = msg; noteAt = stamp(); }
function disarm() {
    armed = confirm = null;
    saveMode.driver = saveMode.passenger = false;
}
function resetInput(stop) {
    if (stop && ownJob) send({op:'stop'});
    ownJob = null;
    disarm();
    recall = pending = pendingJob = null;
    note = '';
    jogEnd(stop);
}
const fresh = () => !!tool && age(seen) < 900;
let ownJob = null;
function guarded(t) {
    return !!t && t.parked === true && t.seats.g32Guard === 1 &&
        t.seats.stationary === true && t.seats.stopUnconfirmed === false;
}
function requestJob(q) {
    if (!fresh() || !guarded(tool) || ownJob || !send(q)) return false;
    pendingJob = stamp();
    ownJob = {kind:q.op==='returnExit'?'back':q.op, seat:q.seat || 'passenger', seen:false};
    return true;
}
const active = () => !asleep && !unfocused && !disconnected && screens && screens.st && !screens.paused;
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const flag = v => typeof v === 'boolean';
function valid(t) {
    const s = t && t.seats;
    return !!s && flag(t.parked) && object(t.settings) && flag(t.settings.easyExit) &&
        object(s.pos) && object(s.memories) && object(s.axes) && object(s.hall) && object(s.exit) && object(s.pre) &&
        flag(s.roomOut) && (s.stationary === undefined || flag(s.stationary)) &&
        (s.moving === null || (object(s.moving) && s.moving.seat && s.moving.axis)) &&
        (s.failed === null || object(s.failed)) && [null,'memory','gentleman','exit','back'].includes(s.job) &&
        (s.job === null ? s.jobSeat === null : SIDES.includes(s.jobSeat)) &&
        SIDES.every(k => Array.isArray(s.axes[k]) && s.axes[k].every(a => typeof a === 'string') &&
            flag(s.hall[k]) && flag(s.exit[k]) && flag(s.pre[k]) && Array.isArray(s.memories[k]) &&
            s.memories[k].length === 3 && s.memories[k].every(p => p === null || object(p)));
}
function send(q) {
    if (!sock || sock.destroyed || !sock.writable) return false;
    try { sock.write(JSON.stringify(q) + '\n'); return true; }
    catch (e) { sock.destroy(); return false; }
}
function invalidate(why, stop) {
    noData = why;
    tool = seen = null;
    resetInput(stop);
    render();
}
function hide() {
    asleep = true;
    invalidate('Ожидание данных Comfort', true);
}
function refresh() {
    asleep = false;
    invalidate('Ожидание данных Comfort', true);
    send({op:'get'});
}
function conflict(s) {
    return !!(s.job || (s.moving && (!held || s.moving.seat !== held.seat || s.moving.axis !== held.axis)));
}
function signature(s, seat) {
    return JSON.stringify([s.memories[seat], s.axes[seat], s.exit[seat], s.wheel]);
}
function available(s) {
    return !s.failed && !s.stopUnconfirmed && !s.roomOut && !s.pre.driver && !s.pre.passenger;
}
function accept(t) {
    if (!valid(t)) { invalidate('Неверные данные Comfort', true); return; }
    if (tool && !fresh()) invalidate('Ответ Comfort устарел', true);
    const s = t.seats;
    tool = t; seen = stamp();
    if (ownJob) {
        if (s.job && (s.job !== ownJob.kind || s.jobSeat !== ownJob.seat)) ownJob = null;
        else if (!s.job && ownJob.seen) ownJob = null;
        else if (!guarded(t)) {
            resetInput(true); feedback('Потеря P или скорости · запрошен стоп');
        } else if (s.job) ownJob.seen = true;
    }
    // STOP is global. Never send it on release of a control replaced by another job.
    if (conflict(s)) jogEnd(false);
    if (held && (!available(s) || !s.axes[held.seat].includes(held.axis))) jogEnd(true);
    if (armed && (s.job || s.moving || !available(s) || !s.hall[armed.seat] ||
            armed.signature !== signature(s, armed.seat))) {
        disarm(); feedback('Запись отменена · данные изменились');
    }
    if (pending && signature(s,pending.seat) !== pending.signature) {
        feedback('Память Comfort изменилась'); pending = null;
    }
    if (s.job) pendingJob = null;
    if (s.job !== 'memory' || !recall || s.jobSeat !== recall.seat) recall = null;
    render();
}
function maintain() {
    if (!active()) return;
    if (tool && !fresh()) invalidate('Ответ Comfort устарел', true);
    else if (armed && age(armed.at) >= 10000) { disarm(); feedback('Время записи истекло'); render(); }
    else if (pending && age(pending.at) >= 3000) { pending = null; feedback('Запись не подтверждена'); render(); }
    else if (pendingJob && age(pendingJob) >= RECALL_MS) { resetInput(true); feedback('Нет подтверждения · запрошен стоп'); render(); }
    else if (note && age(noteAt) >= 3500) { note = ''; render(); }
}
function connect() {
    if (sock || busy) return;
    busy = true;
    const s = net.connect(CTL);
    let buf = '';
    s.setEncoding('utf8');
    s.on('connect', () => { busy = false; sock = s; log('tool connected'); });
    s.on('data', d => {
        if (s !== sock) return;
        buf += d;
        if (buf.length > 65536) { invalidate('Ошибка ответа Comfort', true); s.destroy(); return; }
        for (let n; (n = buf.indexOf('\n')) >= 0; buf = buf.slice(n + 1)) {
            let m;
            try { m = JSON.parse(buf.slice(0,n)); }
            catch (e) { invalidate('Ошибка ответа Comfort', true); continue; }
            if (active()) accept(m && m.state);
        }
    });
    s.on('error', e => { if (!/ENOENT|ECONNREFUSED/.test(e.code)) log('tool:',e.message); });
    s.on('close', () => {
        busy = false; sock = null;
        invalidate('Связь с Comfort потеряна', false);
        setTimeout(connect,RETRY_MS);
    });
}
function jogStart(seat, axis, dir) {
    if (held || armed || pending || pendingJob || !fresh() || !active()) return;
    const s = tool.seats;
    if (ownJob || !available(s) || conflict(s) || !s.axes[seat].includes(axis)) return;
    const q = {op:'jog', seat, axis, dir};
    function repeat() {
        if (!held || !active() || !fresh() || age(held.at) >= HOLD_MAX_MS) return jogEnd(true);
        if (!send(q)) jogEnd(false);
    }
    held = {seat, axis, dir, at:stamp(), timer:setInterval(repeat,JOG_MS), limit:setTimeout(() => jogEnd(true),HOLD_MAX_MS)};
    repeat();
    render();
}
function jogEnd(stop) {
    if (!held) return;
    clearInterval(held.timer); clearTimeout(held.limit);
    held = null;
    if (stop) send({op:'stop'});
    render();
}
const busyJob = () => !!(tool && tool.seats.job);
function stopJob() {
    // Preserve the explicit operator stop. No movement or save follows that touch.
    send({op:'stop'}); resetInput(false); feedback('Запрошена остановка'); render();
}
