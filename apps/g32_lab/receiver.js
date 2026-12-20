'use strict';

const iface = 'de.bmw.infotainment.climate.Climate';
const keys = Object.freeze(['DR', 'PS', 'DRR', 'PSR'].map(s => 'statusSeatHeating' + s));
const READ_MS = 600; // four sequential reads within a 3 s refresh

// Accept the Climate wrappers used by Comfort. Never infer zero from an
// empty response, another seat, a flag or an unrecognised enumeration.
function decode(key, value) {
    const member = key.replace('Heating', 'Heater');
    let count = 0, budget = 32, level = null;
    function visit(v, name, depth) {
        if (--budget < 0 || depth > 5) { budget = -1; return; }
        if (v !== null && typeof v === 'object') {
            const names = Object.keys(v);
            if (names.length > 16) { budget = -1; return; }
            for (const k of names) {
                if (budget < 0) break;
                if (/^statusSeatHeat(er|ing)/.test(k) && k !== key && k !== member) continue;
                visit(v[k], k, depth + 1);
            }
        } else if (!depth || name === key || name === member || name === 'level') {
            count++;
            if (Number.isInteger(v) && v >= 0 && v <= 3) level = v;
            if (typeof v === 'string' && /^(STUFE_)?[0-3]$/.test(v)) level = Number(v.slice(-1));
        }
    }
    visit(value, '', 0);
    return budget >= 0 && count === 1 ? level : null;
}

function create(signals, onValue, onStatus) {
    let active = null, released = Promise.resolve();
    function status(s, row, code, refresh) {
        if (active !== s || (!refresh && row.status === code)) return;
        row.status = code;
        onStatus(row.i, code);
    }
    function mode(row) {
        if (row.events || row.subscription === 'ok') return 'listening';
        if (row.getter) return 'readOnly';
        return row.subscription === 'failed' || row.subscription === 'skipped' ? 'failed' : 'waiting';
    }
    function receive(s, row, value, source) {
        if (active !== s || s.blocked) return;
        const level = decode(row.key, value);
        if (source === 'event') {
            row.events++;
            row.lastEvent = level === null ? null : Date.now();
        }
        // The experiment can mark a previously valid value stale on its own.
        status(s, row, level === null ? 'bad' : mode(row), true);
        if (active === s) onValue(row.i, level, source);
    }
    function service(s, state) {
        if (active !== s) return;
        s.service = state;
        if (state === 'unknown') return;
        const blocked = state === 'offline' ? 'offline' : state === 'error' ? 'failed' : null;
        if (s.blocked === blocked) return;
        s.blocked = blocked;
        s.epoch++;
        for (const row of s.rows) {
            row.events = 0;
            row.lastEvent = null;
            status(s, row, blocked || mode(row));
        }
        if (!blocked) read();
    }
    // The binding enforces READ_MS. The extra timer also bounds a stalled
    // promise. Even when it resolves late its value cannot enter a new pass.
    function fetch(s, key) {
        return new Promise((resolve, reject) => {
            s.cancel = () => reject(null);
            s.timer = setTimeout(s.cancel, READ_MS + 100);
            const request = s.sub.proxy.getValue(key, READ_MS);
            // Timing out the JavaScript waiter cannot cancel a native call.
            // Leave this proxy busy until that call actually settles.
            s.inFlight = true;
            Promise.resolve(request).then(value => {
                s.inFlight = false;
                resolve(value);
            }, error => {
                s.inFlight = false;
                reject(error);
            });
        });
    }
    async function read() {
        const s = active;
        if (!s || s.blocked || !s.sub || s.sub.error || s.reading) return;
        const epoch = s.epoch;
        const current = () => active === s && epoch === s.epoch;
        s.reading = true;
        try {
            for (const row of s.rows) {
                if (!current() || s.inFlight) break;
                if (!row.getter) continue;
                const events = row.events;
                let value, error;
                try { value = await fetch(s, row.key); }
                catch (e) { error = !e || /time.?out|timed out/i.test(e.code || e.message || e) ? 'timeout' : 'failed'; }
                finally { clearTimeout(s.timer); s.cancel = null; }
                if (!current() || events !== row.events) continue;
                if (!error) receive(s, row, value, 'read');
                else {
                    const age = Date.now() - row.lastEvent;
                    if (row.lastEvent === null || age < 0 || age > 6500) status(s, row, error);
                }
            }
        } finally {
            s.reading = false;
            if (active === s && !s.blocked && epoch !== s.epoch) read();
        }
    }
    async function setup(s) {
        if (active !== s) return;
        const handlers = {};
        let fields;
        try { fields = signals.loadConfig(iface).fields; } catch (_) { fields = null; }
        keys.forEach((key, i) => {
            const field = fields && fields[key];
            const row = {key, i, events:0, lastEvent:null, getter:!!(field && field.getter)};
            if (!field) return status(s, row, fields ? 'missing' : 'failed');
            s.rows.push(row);
            status(s, row, 'waiting');
            handlers[key] = v => receive(s, row, v, 'event');
        });
        if (!s.rows.length || active !== s) return;
        const options = {
            manualRead:true, // only notifications reach handlers, even at setup
            onService: state => service(s, state),
            onSubscription(key, state) {
                if (active !== s) return;
                const row = s.rows.find(r => r.key === key);
                if (!row) return;
                row.subscription = state;
                if (!s.blocked && !row.events && state !== 'pending') status(s, row, mode(row));
            }
        };
        s.sub = await signals.watch(iface, '1', handlers, null, options);
        if (active !== s) return;
        if (!s.sub || s.sub.error) return service(s, 'error');
        read();
    }
    function start() {
        if (active) return;
        const s = active = {rows:[], blocked:null, epoch:0};
        s.ready = released.then(() => setup(s)).catch(() => service(s, 'error'));
    }
    function stop() {
        const s = active;
        if (!s) return released;
        active = null;
        if (s.cancel) s.cancel();
        // A watch may finish after stop. Close it before reusing this interface.
        released = s.ready.then(() => s.sub && s.sub.shutdown && s.sub.shutdown()).catch(() => {});
        return released;
    }
    function info(i) {
        const row = active && active.rows.find(r => r.i === i);
        return {service:active && active.service, subscription:row && row.subscription,
            getter:!!(row && row.getter)};
    }
    return {start, read, stop, info};
}

module.exports = {keys, iface, create};
