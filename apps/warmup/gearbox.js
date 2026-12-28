'use strict';
/**
 * gearbox.js - the gearbox oil temperature for Warm-Up (issue #164), from the first source that has it:
 *
 *   1. the gearbox unit (EGS, 0x18), read only (kit/readonly-diag): 22 6000 (ZF 8HP, deg C + 40, read on a G22),
 *      else 22 DA12 (two bytes on the selected GSZFB1 profile, accepted only once it has moved)
 *   2. the car's BasicDataSet signal, valueTemperatureTransmissionOil (deg C + 48, 255 = none): only once it has
 *      moved, as some cars leave it at one number
 *
 *   const gb = new Gearbox(ctx, log, () => visible).start();
 *   gb.temp()     deg C, or null (no source has it)
 *   gb.source()   'EGS' | 'signal' | null
 *
 * One request at a time while the screen shows. After two misses try the other DID.
 * Probe the primary again after five reserve reads. A silent unit is polled slowly.
 */
const { ReadOnlyDiag } = require('./kit/readonly-diag');

const B1 = require('./kit/gszfb1');
const EGS = 0x18, POLL_MS = 5000, SLOW_MS = 30000, FRESH_MS = 20000;
const DIDS = [{ did: 0x6000, sure: true }, { did: 0xDA12, sure: false }];
const ABSENT = [0x11, 0x12, 0x31];         // NRCs that mean "this unit has no such identifier"
const MIN = -40, MAX = 160, MOVE = 1;
const MISSES = 2, RESERVE_READS = 5;

/** A value that counts only once it has moved by MOVE from the first one seen. */
class Moving {
    constructor(sure) { this.sure = !!sure; this.reset(); }
    reset() { this.first = null; this.moved = this.sure; this.v = null; this.at = 0; }
    put(v, now) {
        if (typeof v !== 'number' || !isFinite(v) || v < MIN || v > MAX) { this.reset(); return; }
        if (now < this.at || now - this.at >= FRESH_MS) this.reset();
        if (this.first === null) this.first = v;
        if (Math.abs(v - this.first) >= MOVE) this.moved = true;
        this.v = v; this.at = now;
    }
    get(now) { return this.moved && this.v !== null && now >= this.at && now - this.at < FRESH_MS ? this.v : null; }
}

class Gearbox {
    constructor(ctx, log, visible, transmission) {
        this.ctx = ctx; this.log = log; this.visible = visible || (() => true);
        this.egs = DIDS.map((d) => Object.assign({ gone: false, val: new Moving(d.sure) }, d));
        this.sharedSignal = !!transmission;
        this.sig = transmission || new Moving(false);
        this.silent = 0; this.timer = null; this.link = null; this.logged = {};
        this.epoch = 0; this.misses = 0; this.reserve = 0;
    }

    start() {
        const signals = this.ctx.signals;
        if (!this.sharedSignal && signals && signals.watch) {
            this.signalWatch = signals.watch('de.bmw.infrastructure.analytics.BasicDataSet', '1', {
                basicDataSet: (v) => {
                    if (this.stopped) return;
                    const raw = v && v.valueTemperatureTransmissionOil;
                    this.sig.put(Number.isInteger(raw) && raw !== 255 ? raw - 48 : null, Date.now());
                    this._once('signal', 'gearbox: BasicDataSet oil ' + raw);
                },
            }, this.log, {latestOnly: true, onService: state => {
                if (state === 'offline' || state === 'error') this.sig.reset();
            }}).then((s) => {
                this.log.info('gearbox: signal ' + (s && s.error ? 'error: ' + s.error : 'subscribed'));
                return s;
            })
                .catch((e) => this.log.warn('gearbox: signal: ' + (e && e.message || e)));
        }
        this.link = new ReadOnlyDiag(signals, this.log, {hardTimeoutMs: 12000});
        if (this.ctx.ui && this.ctx.ui.onVisible) this.ctx.ui.onVisible((name, on) => {
            if (name !== 'MAIN' || this.stopped) return;
            if (!on) {
                this._cancel();
                for (const e of this.egs) e.val.reset();
            }
            else if (this.link.ready) this._next(1000);
        });
        this.link.init().then(() => { if (this.link.ready) this._next(1000); else this.log.info('gearbox: no diagnostic link'); })
            .catch((e) => this.log.warn('gearbox: diagnostic link: ' + (e && e.message || e)));
        return this;
    }

    _cancel() {
        this.epoch++;
        clearTimeout(this.timer); this.timer = null;
        if (this.link && this.link.cancel) this.link.cancel();
    }

    stop() {
        this.stopped = true; this._cancel();
        if (!this.sharedSignal) this.sig.reset();
        if (this.signalWatch) this.signalWatch.then(s => s && s.shutdown && s.shutdown()).catch(() => {});
        this.signalWatch = null;
    }

    temp() { const s = this._pick(); return s ? s.v : null; }
    label() {
        const s = this._pick();
        return !s ? 'нет данных' : s.did ? 'EGS ' + s.did.toString(16).toUpperCase() : 'BasicDataSet';
    }
    source() { const s = this._pick(); return s ? s.name : null; }

    _pick() {
        if (this.stopped) return null;
        const now = Date.now();
        for (const e of this.egs) {
            if (e.did === 0xDA12 && (!this.ctx.settings || this.ctx.settings.get('egsProfile') !== B1.index)) continue;
            const v = e.val.get(now);
            if (v !== null) return { v, name: 'EGS', did: e.did };
        }
        const v = this.sig.get(now);
        return v !== null ? { v, name: 'signal' } : null;
    }

    _next(ms) {
        clearTimeout(this.timer);
        this.timer = this.stopped || !this.visible() ? null : setTimeout(() => this._poll(), ms);
    }

    async _poll() {
        clearTimeout(this.timer); this.timer = null;
        if (this.stopped || !this.visible()) return;
        const epoch = this.epoch;
        // Profile chosen for this G32 build. No additional identification requests.
        const b1 = this.ctx.settings && this.ctx.settings.get('egsProfile') === B1.index;
        const ask = this.egs.filter((e) => !e.gone && (e.did !== 0xDA12 || b1));
        if (!ask.length) { this._once('absent', 'gearbox: no enabled EGS source'); this._next(SLOW_MS); return; }
        const e = this.reserve && ask.length === 2 ? ask[1] : ask[0];
        const did = e.did.toString(16).toUpperCase();
        let delay = POLL_MS;
        try {
            if (this.link.wake) this.link.wake(EGS);
            const r = await this.link.read(EGS, e.did);
            if (epoch !== this.epoch || !this.visible()) return;
            if (e.did === 0xDA12 && this.ctx.settings.get('egsProfile') !== B1.index) return;
            const reply = B1.decode(did, r);
            if (reply.ok) {
                e.val.put(reply.values[0], Date.now());
                this.silent = 0; this.misses = 0;
                if (e.did === 0x6000) this.reserve = 0;
                else if (this.reserve) this.reserve--;
                this._once('egs' + did, 'gearbox: EGS ' + did + ' -> ' + reply.values[0] + ' deg C');
                return;
            }
            if (r && r.length === 3 && r[0] === 0x7F && r[1] === 0x22 && ABSENT.indexOf(r[2]) >= 0) {
                e.val.reset(); e.gone = true;
                this.misses = this.reserve = this.silent = 0;
                this.log.info('gearbox: EGS has no ' + did);
                delay = 100;
                return;
            }
            if (r) e.val.reset();
            this._miss(e, ask.length);
            this._once('bad' + did, 'gearbox: EGS ' + did + ' ' + reply.error);
        } catch (err) {
            if (epoch !== this.epoch) return;
            this._miss(e, ask.length);
            this._once('err', 'gearbox: ' + (err && err.message || err) + ' (trying again)');
        } finally {
            if (epoch === this.epoch) this._next(this.silent >= 3 ? SLOW_MS : delay);
        }
    }

    _miss(e, count) {
        this.silent++;
        if (++this.misses < MISSES) return;
        e.val.reset();
        this.misses = 0;
        this.reserve = count === 2 && e.did === 0x6000 ? RESERVE_READS : 0;
    }

    _once(key, msg) { if (!this.logged[key]) { this.logged[key] = true; this.log.info(msg); } }
}

module.exports = { Gearbox, Moving, DIDS, EGS };
