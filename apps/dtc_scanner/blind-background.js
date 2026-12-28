'use strict';
// Autostart and MAIN share a single monitor, including its in-flight and history state.
const condition = require('./kit/condition');
const {Diag} = require('./kit/diag');
const {monitor} = require('./blind-monitor');
const {demo} = require('./coverage');
const POWER = 'de.bmw.infotainment.lifecycle.lifecycle.Lifecycle';
const WARMUP = 20000, SUSPEND = 30000;

function create(bg, clock) {
    const now = clock || Date.now;
    let ui = {visible: () => false, busy: () => false};
    let panic = false, session = null, link = null, opening = false, retryAt = 0;
    const permitted = () => !panic && !demo(bg.settings.get('demo'));
    const wanted = () => permitted() && bg.settings.get('blindBackground') === true &&
        bg.signals && bg.signals.hasNative && bg.signals.hasNative();
    const ready = () => session && session.ready && session.drive && session.power &&
        now() >= session.start && now() - session.last <= SUSPEND && now() >= session.last;
    function enabled(d) {
        if (!permitted() || ui.busy()) return false;
        return d === link && link ? !ui.visible() && wanted() && ready() : ui.visible();
    }
    const m = monitor(bg.dataDir, enabled, now);
    m.attach = hooks => { ui = hooks; sync(); };
    m.sync = sync;
    m.backgroundAt = null;
    function sync() {
        m.backgroundOn = !!wanted();
        if (!m.backgroundOn && session) disconnect();
        if (!m.backgroundOn) m.backgroundAt = null;
        if (!permitted() || ui.busy() || (!ui.visible() && !ready())) m.stop();
        if (m.backgroundOn && !session) connect();
    }
    function close(handle) {
        if (handle && handle.shutdown) Promise.resolve().then(() => handle.shutdown()).catch(() => {});
    }
    function disconnect() {
        const s = session;
        session = null;
        if (!s) return;
        clearInterval(s.timer);
        clearTimeout(s.retry);
        s.handles.forEach(close);
        if (!ui.visible()) m.stop();
    }
    function state(s) {
        if (session !== s) return;
        if (!s.ready || !s.drive || !s.power) {
            clearInterval(s.timer);
            s.timer = null;
            s.start = Infinity;
            if (!ui.visible()) m.stop();
            m.history.flush();
            return;
        }
        if (s.timer) return;
        s.last = now();
        s.start = s.last + WARMUP;
        s.timer = setInterval(() => tick(s), 500);
    }
    async function tick(s) {
        if (session !== s) return;
        const t = now();
        if (t < s.last || t - s.last > SUSPEND) {
            disconnect();
            sync(); // require new vehicle and power samples after process suspension
            return;
        }
        s.last = t;
        if (!wanted() || ui.busy()) return sync();
        if (ui.visible() || !ready() || opening || t < retryAt) return;
        if (!link) {
            opening = true;
            try {
                // A private link: lab priority, zero queue wait and no uncoordinated fallback.
                const handles = [];
                const signals = Object.assign({}, bg.signals, {g32Background:true,
                    watch(...args) {
                        const pending = bg.signals.watch(...args);
                        handles.push(pending);
                        return pending;
                    }
                });
                const d = new Diag(signals, bg.log);
                d.quiet = true;
                d.busyLog = false;
                try {
                    await d.init();
                    if (d.error) throw Error('TASU');
                    link = d;
                } finally {
                    if (!link) {
                        handles.forEach(p => Promise.resolve(p).then(close, () => {}));
                        close(d.p || d.connectingProxy);
                    }
                }
            } catch (_) { retryAt = now() + 60000; }
            finally { opening = false; }
        }
        if (session !== s || !link || !enabled(link)) return;
        const before = m.at;
        await m.tick(link);
        if (session === s && m.at !== before && m.pair) {
            if (m.backgroundAt === null) bg.log.info('D347: первый ответ в фоне');
            m.backgroundAt = m.at;
        }
    }
    async function watch(s, vehicle) {
        const key = vehicle ? 'drive' : 'power';
        const handlers = {};
        let blocked = false;
        // A vehicle may supply only one of the two VehicleCondition copies.
        const driving = new Set();
        function onService(code) {
            if (code === 'online') blocked = false;
            else if (code === 'offline' || code === 'error') {
                blocked = true;
                driving.clear();
                s[key] = false;
                state(s);
            }
        }
        for (const field of vehicle ? condition.FIELDS : ['powerStateDetailed']) {
            handlers[field] = v => {
                if (blocked || session !== s) return;
                if (vehicle) {
                    const n = condition.fromValue(v,true);
                    if (n === 10) driving.add(field);
                    else if (n === undefined) driving.delete(field);
                    else driving.clear();
                    s.drive = driving.size > 0;
                } else s.power = condition.powerOn(v) === true;
                state(s);
            };
        }
        const h = await bg.signals.watch(vehicle ? condition.IFACE : POWER,
            vehicle ? '1' : 'Front', handlers, bg.log, {onService});
        if (session !== s || !h || h.error) { close(h); return false; }
        if (h.available === false) onService('offline');
        s.handles.push(h);
        return true;
    }
    function connect() {
        const s = session = {handles:[], start:Infinity};
        Promise.all([watch(s,true), watch(s,false)]).then(ok => {
            if (session !== s) return;
            if (!ok.every(Boolean)) throw Error('signals');
            s.ready = true;
            state(s);
        }).catch(() => {
            if (session === s) s.retry = setTimeout(() => {
                if (session === s) { disconnect(); sync(); }
            }, 60000);
        });
    }
    if (bg.onPanic) bg.onPanic(on => { panic = on; sync(); });
    bg.settings.onChange(sync);
    sync();
    return m;
}
module.exports = {create};
