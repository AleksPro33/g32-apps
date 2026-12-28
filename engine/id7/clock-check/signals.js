// Read-only watch subset of G32 kit signals.js. See LICENSE.
// The only external inputs are two verified data descriptors, never app JS.
'use strict';
const fs = require('fs');
const someip = require('/usr/lib/someip.node');
const crypto = require('crypto');
const hashes = {
    'de.bmw.infrastructure.VehicleInformation':'fb594faee4bbee7b0059ecd2d77d7eff828de9674f9e6533d482ba7fc130e321',
    'de.bmw.infotainment.vehicle.Vehicle2':'3c645f058def6ba56db98006cfabcbb65446fcb13d95051ea24a41877ed75424'
};
function loadConfig(iface) {
    if (!Object.prototype.hasOwnProperty.call(hashes,iface) || !/^12[0-9]{3}$/.test(process.argv[2])) throw Error('descriptor');
    const file = '/var/opt/public/oap/oap_'+process.argv[2]+'/someipInterfaces/'+iface.split('.').join('_')+'.json';
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 16384 || fs.realpathSync(file) !== file) throw Error('path');
    const data = fs.readFileSync(file);
    if (crypto.createHash('sha256').update(data).digest('hex') !== hashes[iface]) throw Error('schema');
    return JSON.parse(data);
}

const lanes = [[], []];         // [urgent, set-up]
const URGENT_RUN = 4;
let running = false, urgentRun = 0;
function pump() {
    if (running) return;
    const setup = lanes[1].length > 0 && (!lanes[0].length || urgentRun >= URGENT_RUN);
    const job = setup ? lanes[1].shift() : lanes[0].shift();
    if (!job) return;
    urgentRun = setup ? 0 : urgentRun + 1;
    running = true;
    setImmediate(() => {
        let p;
        try { p = Promise.resolve(job.fn()); } catch (e) { p = Promise.reject(e); }
        p.then(job.resolve, job.reject).then(() => { running = false; pump(); });
    });
}
function nativeTick(fn, urgent) {
    return new Promise((resolve, reject) => { lanes[urgent ? 0 : 1].push({ fn, resolve, reject }); pump(); });
}

const watched = new Map();      // interface -> this app's watches on it
/** How many watches this app has on an interface now. */
const watching = (iface) => watched.get(iface) || 0;

// Diagnostics must not interrupt a native callback or affect the watch.
function report(fn, ...args) {
    try { if (fn) fn(...args); } catch (e) { /* optional observer */ }
}

/**
 * Build a proxy and subscribe to fields. handlers = { fieldName: fn(value) }.
 * Also does an initial getValue() for fields that have a getter, so values
 * show up without waiting for the next change.
 * opts.manualRead: caller uses res.proxy for reads and needs notification-only callbacks.
 * opts.onService(state, error?): unknown until the binding reports online/offline, or error.
 * opts.onSubscription(field, state, error?): skipped, pending, ok or failed. Returning
 * from subscribe is separate from delivery, which still goes only to handlers[field].
 * opts.pollMs: also re-read those fields that often while the provider is available - for
 * fields a car may not notify (BMW's x_call only ever reads TPMS, it never subscribes).
 */
async function watch(iface, instance, handlers, log, opts) {
    const res = { iface, available: false, proxy: null, error: null, shutdown: () => Promise.resolve() };
    const service = opts && opts.onService, subscription = opts && opts.onSubscription;
    let started = false;
    const setupError = (e) => {
        res.error = String(e);
        report(service, 'error', e);
        if (!started && subscription) {
            for (const f of Object.keys(handlers || {})) report(subscription, f, 'skipped');
        }
    };
    report(service, 'unknown');
    if (!someip) { setupError('someip native module not available'); return res; }
    // counted from the call on (a watch still being set up counts), until it is shut down or fails
    let counted = true;
    const uncount = () => { if (counted) { counted = false; watched.set(iface, watched.get(iface) - 1); } };
    watched.set(iface, (watched.get(iface) || 0) + 1);
    try {
        const cfg = loadConfig(iface);
        const p = await nativeTick(() => someip.buildProxy(cfg, String(instance)).then((px) => px.init().then(() => px)));
        res.proxy = p;
        let poll = null, down = false;
        // (the poll stopped too: it went on asking a proxy that was shut down)
        res.shutdown = () => { down = true; uncount(); if (poll) { clearInterval(poll); poll = null; } return Promise.resolve().then(() => p.shutdown && p.shutdown()).catch(() => {}); };
        const fields = Object.keys(handlers || {});
        const manual = opts && opts.manualRead;
        const fetchAll = () => !manual && fields.forEach((f) => {
            if (cfg.fields && cfg.fields[f] && cfg.fields[f].getter) {
                p.getValue(f, 3000).then((v) => handlers[f](v)).catch(() => {});
            }
        });
        await nativeTick(() => {
            if (!p.subscribeToAvailability) return null; // older binding
            try {
                return p.subscribeToAvailability((a) => {
                    res.available = !!a;
                    report(service, a == null ? 'unknown' : a ? 'online' : 'offline');
                    if (a) setImmediate(fetchAll);
                });
            } catch (e) { report(service, 'error', e); return null; }
        });
        started = true;
        for (const f of fields) {
            const def = cfg.fields && cfg.fields[f];
            if (manual && cfg.fields && !Array.isArray(cfg.fields) && (!def || (def.getter && !def.notifier))) {
                report(subscription, f, 'skipped');
                continue;
            }
            try {
                const result = await nativeTick(() => {
                    report(subscription, f, 'pending');
                    return p.subscribe({ name: f, onReceive: (v) => { try { handlers[f](v); } catch (e) { if (log) log.warn(iface + '.' + f + ': ' + e); } } });
                });
                if (result === false) report(subscription, f, 'failed', 'subscribe returned false');
                else report(subscription, f, 'ok');
            } catch (e) {
                report(subscription, f, 'failed', e);
                if (manual && opts.onSubscribeError) opts.onSubscribeError(f, e);
                if (log) log.warn('subscribe ' + iface + '.' + f + ': ' + e);
            }
        }
        if (p.isAvailable) {
            const available = p.isAvailable();
            if (available != null) report(service, available ? 'online' : 'offline');
            if (available) { res.available = true; fetchAll(); }
        }
        if (opts && opts.pollMs && !down) poll = setInterval(() => { if (res.available) setImmediate(fetchAll); }, opts.pollMs);
    } catch (e) {
        uncount();
        setupError(e);
        if (log) log.warn('signals ' + iface + ': ' + e);
    }
    return res;
}

module.exports = {loadConfig,watch};
