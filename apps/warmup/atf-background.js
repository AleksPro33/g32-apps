'use strict';
// Passive telemetry wins. Only new RPM events can trigger a read. No polling
// timer, wake-up, discovery, retry within a grant or direct transport fallback.
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const condition = require('./kit/condition');
const B1 = require('./kit/gszfb1');
const PERIOD = 14000, RPM_TTL = 3000, PASSIVE_TTL = 20000;
const fresh = (at, now, limit) => Number.isFinite(at) && now >= at && now - at < limit;

module.exports = function atfBackground(bg, record) {
    const { signals, log } = bg;
    const reported = new Set(), handles = [];
    let front = false, paused = false, stopped = false, basicAt = null;
    let rpmAt = null, since = null, packets = 0;
    let activeAt = null, power = false, link = null, ticket = null;
    let last = null, wait = PERIOD, failures = 0, initAt = null;
    function once(key, text) {
        if (reported.has(key)) return;
        reported.add(key);
        log.info('warmup background EGS 6000: ' + text);
    }
    function close(handle) {
        if (handle && handle.shutdown) Promise.resolve().then(() => handle.shutdown()).catch(() => {});
    }
    function retain(h) {
        if (stopped) close(h);
        else handles.push(h);
        return h;
    }
    function cancel() {
        ticket = null;
        if (link) link.cancel();
    }
    function reset() {
        cancel();
        since = rpmAt = null;
        packets = 0;
    }
    function allowed(now) {
        return !stopped && !front && !paused && !fresh(basicAt, now, PASSIVE_TTL) &&
            fresh(rpmAt, now, RPM_TTL) && packets >= 3 && rpmAt - since >= 250 &&
            fresh(activeAt, now, RPM_TTL) && power && link && link.available && link.ready && !link.error;
    }
    function current(t) {
        const now = Date.now();
        return ticket === t && fresh(t.at, now, 4000) && allowed(now);
    }
    // Use ReadOnlyDiag's own two subscriptions. Keep a stricter, immediate
    // gate here in addition to the generic sleep guard's grace period.
    const guarded = {
        g32Background: true,
        async watch(iface, id, fields, logger) {
            const car = iface === condition.IFACE, wrapped = {};
            let blocked = false;
            function update(on) {
                // VehicleCondition repeats on this G32. Lifecycle is change-only.
                if (car) activeAt = on ? Date.now() : null;
                else power = on;
                if (!on) reset();
            }
            for (const key of Object.keys(fields)) wrapped[key] = v => {
                if (stopped || blocked) return;
                const n = car && condition.fromValue(v, true);
                // 12 already means drive readiness ending.
                update(car ? n === 7 || n === 8 || n === 10 : condition.powerOn(v) === true);
                fields[key](v);
            };
            const offline = () => { blocked = true; update(false); };
            try {
                const sub = retain(await signals.watch(iface, id, wrapped, logger, {
                    latestOnly: true, onService(state) {
                        if (state === 'offline' || state === 'error') offline();
                        if (state === 'online') blocked = false;
                    }
                }));
                if (!sub || sub.error) offline();
                return sub;
            } catch (e) { offline(); throw e; }
        },
        async proxy(iface, id) { return retain(await signals.proxy(iface, id)); },
        on(p, name, fn, logger) { return signals.on(p, name, fn, logger); },
        onAvailable(p, fn) {
            return signals.onAvailable(p, on => { fn(on); if (!on) reset(); });
        },
        call(p, name, args) {
            const t = ticket;
            if (!t || t.sent || !current(t) || name !== 'sendTasuRequest' ||
                args.targetAddress !== 0x18 || args.serviceID !== 0x22 || args.udsDataLength !== 2 ||
                args.udsData[0] !== 0x60 || args.udsData[1] !== 0) throw Error('background EGS blocked');
            t.sent = true;
            return signals.call({ callMethod(method, params, timeout) {
                // The native operation may start on a later tick.
                if (!current(t)) throw Error('background EGS cancelled');
                return p.callMethod(method, params, timeout);
            } }, name, args, 1500);
        }
    };
    async function read(now) {
        const t = ticket = { at: now, sent: false };
        last = now;
        try {
            link.wake(0x18);
            const r = await link.read(0x18, 0x6000, 1200);
            if (!current(t)) return;
            const result = B1.decode('6000', r);
            if (!result.ok) throw Error(result.error);
            const age = r.g32Age === undefined ? 0 : r.g32Age;
            if (!Number.isInteger(age) || age < 0 || age > 750) throw Error('invalid cache age');
            failures = 0; wait = PERIOD;
            record(result.values[0], Date.now() - age);
            once('ok', result.values[0] + ' deg C, source ' + (t.sent ? 'TASU' : 'Comfort cache'));
        } catch (e) {
            if (!current(t)) return;
            wait = ++failures === 1 ? 30000 : 60000;
            once('failure', 'read unavailable, backing off: ' + (e && e.message || e));
        } finally {
            if (ticket === t) ticket = null;
        }
    }
    function rpm(value) {
        if (stopped || !signals || !signals.proxy || !signals.watch) return;
        const now = Date.now();
        if (front || paused || !Number.isFinite(value) || value <= 400 || value > 7000) {
            if (rpmAt !== null) reset();
            return;
        }
        if (!fresh(rpmAt, now, RPM_TTL)) {
            reset(); since = now;
            if (last !== null && now < last) last = now;
        }
        rpmAt = now;
        if (++packets < 3 || now - since < 250 || fresh(basicAt, now, PASSIVE_TTL)) return;
        if (!link || (link.error && !fresh(initAt, now, 60000))) {
            if (!link) link = new ReadOnlyDiag(guarded, log, { hardTimeoutMs: 3000 });
            initAt = now;
            link.init().then(() => {
                if (!link.ready || link.error) once('init', 'no diagnostic link');
            }).catch(() => once('init', 'diagnostic initialization failed'));
            return;
        }
        if (!allowed(now)) {
            once('guard', 'waiting for active VehicleCondition, head unit and diagnostic link');
            return;
        }
        if (!ticket && !fresh(last, now, wait)) read(now);
    }
    if (bg.onPanic) bg.onPanic(on => { paused = !!on; reset(); });
    return {
        rpm,
        visible(on) { if (front !== !!on) { front = !!on; reset(); } },
        basic(value) {
            basicAt = Number.isFinite(value) && value >= -40 && value <= 160 ? Date.now() : null;
            if (basicAt !== null) cancel();
        },
        stop() { stopped = true; reset(); handles.splice(0).forEach(close); }
    };
};
