'use strict';
/**
 * UDS over TASU - the head unit's own diagnostic transport, used the same way
 * BMW's ts_diagnostic_service does (its tasuHandler / DTC read controllers):
 *
 *   request : sendTasuRequest{ sourceAddress 0xF2, targetAddress (0xDF = all ECUs),
 *             serviceID, subroutineID 0, udsData = the bytes after the service id }
 *   reply   : event sendTasuResponse{ udsResponse, errorCode }. The frame has a
 *             9-byte header: [2] 0x7F = rejected by the transport (code in [4]),
 *             [6] = address of the ECU that answered, UDS reply from [9] on.
 *
 * A functional (0xDF) request gets one reply per ECU; BMW collects them until
 * nothing arrives for a while. 0x7F xx 0x78 = "response pending" (wait longer).
 *
 * Sleep guard: once the head unit has said nobody is using it (its power mode off and on its way to sleep: every
 * *_USER_OFF mode, sleep delay, power down) or the car itself has said the customer is not in it (locked and left:
 * its state 1-3 in the state field, never guessed from anything else; kit/runtime/condition.js), for
 * PARKED_GRACE_MS, nothing is sent. The screen on for someone, someone in the car, the ignition on, diagnosis or the
 * engine running: everything goes as before (the screen switched off with the ignition on, the car's state 7 and up,
 * doesn't stop anything); neither said (an older unit, a car that sends neither): as before too. physical() answers null (no reply), functional() no replies. Requests to a car
 * going to sleep keep it awake (the body module's sleep errors, the standby current over its limit), so this holds
 * for every app, whatever its own checks; the grace lets an app hand back what it holds (lights) as the car parks.
 */
const queue = require('./g32-transaction');
const EventEmitter = require('events');
const { watchCondition, isParked, watchPower } = require('./condition');
const PARKED_GRACE_MS = 60000;
const INVALID_GRACE_MS = 3001; // the head unit's grace for an unavailable vehicle state

const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const INSTANCE = 'SystemFunctionsInternalTasuInst1';
const TESTER = 0xF2;
const ALL = 0xDF;

function toBytes(b) {
    if (!b) return [];
    if (Buffer.isBuffer(b) || b instanceof Uint8Array) return Array.prototype.slice.call(b);
    if (Array.isArray(b)) return b.slice();
    if (b.data) return toBytes(b.data);
    if (typeof b === 'object' && typeof b.length === 'number') return Array.prototype.slice.call(b);
    return [];
}
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w || 2, '0');

const NRC = {
    0x10: 'general reject', 0x11: 'service not supported', 0x12: 'sub-function not supported', 0x13: 'bad length',
    0x21: 'busy', 0x22: 'conditions not correct', 0x31: 'out of range', 0x33: 'security access denied',
    0x72: 'programming failure', 0x78: 'pending', 0x7E: 'not supported in session', 0x7F: 'not supported in session',
};

class Diag extends EventEmitter {
    constructor(signals, log) {
        super();
        this.signals = signals; this.log = log;
        this.p = null; this.available = false; this.error = null;
        this.quiet = false;           // true: don't log every request (apps that poll)
        this.busyMs = 1000;           // pause before a retry when the transport is busy (x 1, 2, 3, 4)
        this.busyLog = true;          // log each busy verdict (false: only count them in .busy)
        this.busy = 0;
        this.parkedSince = 0;         // when the car said the customer is not in it (0: not, or not said)
        this.offSince = 0;            // when the head unit said nobody is using it (0: in use, or not said)
        this.parkedHeld = 0;          // requests not sent for either
        this.ignitionUntil = 0;       // the ignition counts as on until then (Infinity: on; an unavailable state: 3 s)
        this.stateSeen = false;       // the car's state logged once
    }

    /** The head unit off (nobody using it) or the car locked and left, longer than the grace: nothing is sent. */
    parked() {
        const now = Date.now();
        // (the screen switched off while the ignition is on or the car is driven doesn't count: state 7 and up)
        const ignition = now < this.ignitionUntil;
        return (!!this.offSince && !ignition && now - this.offSince >= PARKED_GRACE_MS) || (!!this.parkedSince && now - this.parkedSince >= PARKED_GRACE_MS);
    }

    _held() {
        if (!this.parkedHeld++) this.log.info('diagnostics: ' + (this.offSince ? 'the head unit is off' : 'the car is locked and left') + ', nothing sent so the car can sleep');
        return true;
    }

    _awake(why) {
        if (this.parkedHeld) this.log.info('diagnostics: ' + why + ' (' + this.parkedHeld + ' requests held meanwhile)');
        this.parkedHeld = 0;
    }

    init() {
        if (!this.guardsStarted) {
            this.guardsStarted = true;
            this._watchSleep();
        }
        if (this.p && !this.error) return Promise.resolve(this);
        if (!this.initializing) {
            this.initializing = this._connect().then(() => { this.initializing = null; return this; });
        }
        return this.initializing;
    }

    _watchSleep() {
        watchCondition(this.signals, this.log, (n) => {
            if (n === undefined) { this.ignitionUntil = Date.now() + INVALID_GRACE_MS; return; }
            if (!this.stateSeen) { this.stateSeen = true; this.log.info('diagnostics: sleep guard: the car\'s state ' + n); }
            this.ignitionUntil = n >= 7 ? Infinity : 0;
            const p = isParked(n);
            if (p && !this.parkedSince) this.parkedSince = Date.now();
            else if (!p && this.parkedSince) { this.parkedSince = 0; if (!this.offSince) this._awake('the car is in use again'); }
        }, { strict: true });
        watchPower(this.signals, this.log, (on, raw) => {
            if (!this.powerSeen) { this.powerSeen = true; this.log.info('diagnostics: sleep guard: the head unit ' + raw); }
            if (!on && !this.offSince) this.offSince = Date.now();
            else if (on && this.offSince) { this.offSince = 0; if (!this.parkedSince) this._awake('the head unit is on again (' + raw + ')'); }
        });
    }

    async _connect() {
        try {
            // Resume on the same proxy if availability setup failed after subscribing to replies.
            if (!this.connectingProxy) this.connectingProxy = await this.signals.proxy(IFACE, INSTANCE);
            if (!this.responseSubscribed) {
                const sub = await this.signals.on(this.connectingProxy, 'sendTasuResponse', v => this._onResponse(v), this.log);
                if (sub === false) throw new Error('TASU response subscription refused');
                this.responseSubscribed = true;
            }
            let ready = false, initial;
            const update = a => { this.available = a; this.emit('available', a); };
            await this.signals.onAvailable(this.connectingProxy, a => {
                if (ready) update(a); else initial = a;
            });
            this.p = this.connectingProxy;
            this.error = null;
            ready = true;
            if (initial !== undefined) update(initial);
            this.log.info('TASU proxy ready (available=' + this.available + ')');
        } catch (e) {
            this.available = false;
            this.error = String(e);
            this.log.warn('TASU: ' + e);
        }
        return this;
    }

    _onResponse(v) {
        const err = v && v.errorCode;
        if (err !== undefined && err !== 'NO_ERROR' && err !== 0) { this.emit('tasError', String(err)); return; }
        const b = toBytes(v && (v.udsResponse !== undefined ? v.udsResponse : v));
        if (b.length >= 5 && b[2] === 0x7F) { this.emit('tasReject', b[4]); return; }
        if (b.length < 10) { this.log.warn('short TASU frame ' + b.map((x) => hex(x)).join('')); return; }
        this.emit('frame', { ecu: b[6], uds: b.slice(9) });
    }

    /**
     * Send one request; resolves with the transport's verdict ('NO_ERROR', 'REQUEST_PENDING', ...).
     * The transport turns requests away while it is still busy with an earlier one (e.g. a second
     * functional request a few seconds after the first: APP_REQUEST_TEMPORARILY_NOT_ACCEPTED), so
     * such a verdict is retried a few times with a growing pause (busyMs x 1, 2, 3, 4: 1, 2, 3, 4 s).
     */
    async send(target, sid, data, opts) {
        if (!this.p) throw new Error(this.error || 'no diagnostic link');
        const d = data || [];
        const maxRetries = opts && opts.maxRetries != null ? opts.maxRetries : 4;
        const callTimeoutMs = opts && opts.callTimeoutMs || 8000;
        const retryBaseMs = opts && opts.retryBaseMs || this.busyMs;
        if (!this.quiet) this.log.info('UDS -> ' + hex(target) + ': ' + hex(sid) + ' ' + d.map((x) => hex(x)).join(' '));
        for (let attempt = 0; ; attempt++) {
            const deadline = opts && opts.sendDeadline;
            const remaining = deadline ? deadline - Date.now() : callTimeoutMs;
            if (remaining <= 0) throw new Error('TASU request deadline');
            const proxy = queue.endpoint(this, opts);
            // signals.call may dispatch on a later native tick, after the scan released the queue.
            const endpoint = deadline ? {callMethod: (...args) => {
                if (Date.now() >= deadline) throw new Error('TASU request deadline');
                return proxy.callMethod(...args);
            }} : proxy;
            const r = await this.signals.call(endpoint, 'sendTasuRequest', {
                sourceAddress: TESTER, targetAddress: target, serviceID: sid, subroutineID: 0,
                udsDataLength: d.length, udsData: Buffer.from(d), deadlockTime: 0,
            }, Math.min(callTimeoutMs, remaining));
            const v = r && typeof r === 'object' ? (r.TasuErrorEnum || Object.keys(r).map((k) => r[k]).find((x) => typeof x === 'string')) : r;
            const verdict = v === undefined ? 'NO_ERROR' : String(v);
            if (!/TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(verdict) || attempt >= maxRetries) return verdict;
            this.busy++;
            if (this.busyLog) this.log.info('transport busy (' + verdict + '), retrying');
            const pause = retryBaseMs * (attempt + 1);
            if (deadline && Date.now() + pause >= deadline) throw new Error('TASU request deadline');
            await new Promise((res) => setTimeout(res, pause));
        }
    }

    _check(verdict) {
        if (verdict !== 'NO_ERROR' && verdict !== 'REQUEST_PENDING' && verdict !== '0' && verdict !== '1') throw new Error('transport refused: ' + verdict);
    }

    /**
     * Functional request to all ECUs. Resolves with Map(ecu -> final UDS reply)
     * once no reply arrived for idleMs (BMW waits up to 10 s per reply).
     */
    functional(sid, data, opts) {
        const bytes = data && data.slice();
        return queue.transaction(this, ALL, sid, bytes, opts, null, o => this._functional(sid, bytes, o));
    }

    async _functional(sid, data, opts) {
        if (this.parked() && this._held()) return new Map();
        const idleMs = (opts && opts.idleMs) || 4000, maxMs = (opts && opts.maxMs) || 25000;
        const request = data || [];
        const replies = new Map(), pendingUntil = new Map();
        const deadline = Date.now() + maxMs;
        return new Promise((resolve, reject) => {
            let idle, hard, finished = false, accepted = false, lastFrame = 0;
            const finish = error => {
                if (finished) return;
                finished = true;
                clearTimeout(idle); clearTimeout(hard);
                this.removeListener('frame', onFrame); this.removeListener('tasError', onErr);
                if (error) reject(error); else resolve(replies);
            };
            const waitForReplies = () => {
                if (!accepted) return;
                let end = lastFrame ? lastFrame + idleMs : Date.now() + idleMs + 2000;
                pendingUntil.forEach(until => { end = Math.max(end, until); });
                clearTimeout(idle);
                idle = setTimeout(finish, Math.max(0, end - Date.now()));
            };
            const onFrame = f => {
                const u = f.uds, positive = u[0] === sid + 0x40;
                if (!positive && !(u.length === 3 && u[0] === 0x7F && u[1] === sid)) return;
                if (positive && sid === 0x19 && (u[1] !== request[0] || (u[1] === 0x17 && u[2] !== request[2]))) return;
                if (positive && sid === 0x22 && (u[1] !== request[0] || u[2] !== request[1])) return;
                const prev = replies.get(f.ecu);
                if (!positive && prev && prev[0] === sid + 0x40) return;
                const pending = !positive && u[2] === 0x78;
                if (!pending || !prev) replies.set(f.ecu, u);
                lastFrame = Date.now();
                if (pending) pendingUntil.set(f.ecu, lastFrame + 10000);
                else {
                    pendingUntil.delete(f.ecu);
                    if (opts && opts.onReply) opts.onReply(f.ecu, replies.size);
                }
                waitForReplies();
            };
            const onErr = e => this.log.warn('TASU error during scan: ' + e);
            this.on('frame', onFrame); this.on('tasError', onErr);
            hard = setTimeout(() => finish(accepted ? null : new Error('TASU request deadline')), maxMs);
            const sendOpts = Object.assign({}, opts, {sendDeadline: deadline});
            this.send(ALL, sid, data, sendOpts).then(verdict => {
                if (finished) return;
                this._check(verdict);
                accepted = true;
                waitForReplies();
            }).catch(finish);
        });
    }

    /**
     * Physical request to one ECU; resolves with its UDS reply (null on timeout).
     * accept(uds) (optional) skips replies that aren't ours - another app may be
     * talking to the same ECU at the same time.
     */
    physical(target, sid, data, timeoutMs, accept, opts) {
        const bytes = data && data.slice();
        return queue.transaction(this, target, sid, bytes, opts, accept,
            o => this._physical(target, sid, bytes, timeoutMs, accept, o));
    }

    async _physical(target, sid, data, timeoutMs, accept, opts) {
        if (this.parked() && this._held()) return null;
        let t, hardTimer, onFrame, finish, done = false;
        const got = new Promise((resolve) => {
            finish = (v) => {
                if (done) return;
                done = true;
                clearTimeout(t); clearTimeout(hardTimer);
                this.removeListener('frame', onFrame); resolve(v);
            };
            onFrame = (f) => {
                if (f.ecu !== target) return;
                if (f.uds[0] === 0x7F && f.uds[2] === 0x78) {      // response pending: never the reply itself
                    if (f.uds[1] !== sid) return;                       // another request's (another app's) 78
                    if (opts && opts.onPending) opts.onPending();        // (the caller counts them: a log can say it)
                    clearTimeout(t);
                    t = setTimeout(() => finish(null), opts && opts.pendingTimeoutMs || 10000);
                    return;
                }
                if (accept && !accept(f.uds)) return;
                finish(f.uds);
            };
            this.on('frame', onFrame);
            if (opts && opts.hardTimeoutMs) hardTimer = setTimeout(() => finish(null), opts.hardTimeoutMs);
        });
        try { this._check(await this.send(target, sid, data, opts)); } catch (e) { finish(null); throw e; }
        if (!done && !t) t = setTimeout(() => finish(null), timeoutMs || 4000); // from when the transport took it
        return got;
    }
}

// Request bytes a positive reply echoes after sid + 0x40: sub-function (10 / 11 / 27), DID (22 / 2E), DID + control
// parameter (2F: 6F 60FD 03 .. is OPEN's answer, not OEM's 6F 60FD 00), sub-function + RID (31).
const ECHO = { 0x10: 1, 0x11: 1, 0x27: 1, 0x22: 2, 0x2E: 2, 0x2F: 3, 0x31: 3 };
/** accept(uds) for physical(): every app gets every frame from the ECU (car_vitals polls the DME), so
 * only this request's positive reply with its echo, or a refusal of this service, is the answer. */
function replyTo(sid, data) {
    const echo = (data || []).slice(0, ECHO[sid] || 0);
    return (u) => (u[0] === sid + 0x40 && echo.every((b, i) => u[i + 1] === b)) || (u[0] === 0x7F && u[1] === sid);
}

function validBytes(bytes) {
    if (!Array.isArray(bytes) && !(bytes instanceof Uint8Array)) return false;
    for (let i = 0; i < bytes.length; i++) {
        if (!Number.isInteger(bytes[i]) || bytes[i] < 0 || bytes[i] > 255) return false;
    }
    return true;
}

/** 59 02 <available> or 59 17 <memory> <available>, followed by four-byte records. */
function parseDtcReply(uds, params) {
    const result = { ok: false, nrc: null, available: null, dtcs: [] };
    if (!validBytes(params) || !validBytes(uds)) return result;
    const info = params[0] === 0x17;
    if ((!info && params[0] !== 2) || params.length !== (info ? 3 : 2)) return result;
    if (uds[0] === 0x7F && uds[1] === 0x19 && uds.length === 3) { result.nrc = uds[2]; return result; }
    const header = info ? 4 : 3;
    if (uds[0] !== 0x59 || uds[1] !== params[0] || (info && uds[2] !== params[2]) ||
        uds.length < header || (uds.length - header) % 4 !== 0) return result;
    result.available = uds[header - 1];
    if (!(result.available & params[1])) return result;
    result.ok = true;
    for (let i = header; i < uds.length; i += 4) {
        result.dtcs.push({ code: hex((uds[i] << 16) | (uds[i + 1] << 8) | uds[i + 2], 6), status: uds[i + 3] });
    }
    return result;
}

/** ISO 14229 DTC status byte -> the label we show + severity. */
function statusInfo(b) {
    if (b & 0x01) return { label: 'ACTIVE', sev: 'crit' };
    if (b & 0x80) return { label: 'WARNING LAMP', sev: 'crit' };
    if (b & 0x04) return { label: 'PENDING', sev: 'warn' };
    if (b & 0x08) return { label: 'STORED', sev: 'warn' };
    return { label: 'HISTORY', sev: 'dim' };
}

module.exports = { Diag, parseDtcReply, statusInfo, toBytes, hex, NRC, ALL, replyTo };
