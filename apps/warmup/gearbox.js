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
 * The unit is asked every POLL_MS while the screen shows (visible()), and not at all once it said it has neither
 * identifier; a unit that doesn't answer is asked every SLOW_MS.
 */
const { ReadOnlyDiag } = require('./kit/readonly-diag');

const B1 = require('./kit/gszfb1');
const EGS = 0x18, POLL_MS = 5000, SLOW_MS = 30000, FRESH_MS = 20000;
const DIDS = [{ did: 0x6000, sure: true }, { did: 0xDA12, sure: false }];
const ABSENT = [0x11, 0x12, 0x31];         // NRCs that mean "this unit has no such identifier"
const MIN = -40, MAX = 160, MOVE = 1;

/** A value that counts only once it has moved by MOVE from the first one seen. */
class Moving {
    constructor(sure) { this.sure = !!sure; this.first = null; this.moved = this.sure; this.v = null; this.at = 0; }
    put(v, now) {
        if (typeof v !== 'number' || !isFinite(v) || v < MIN || v > MAX) { this.v = null; return; }
        if (this.first === null) this.first = v;
        if (Math.abs(v - this.first) >= MOVE) this.moved = true;
        this.v = v; this.at = now;
    }
    get(now) { return this.moved && this.v !== null && now >= this.at && now - this.at < FRESH_MS ? this.v : null; }
}

class Gearbox {
    constructor(ctx, log, visible) {
        this.ctx = ctx; this.log = log; this.visible = visible || (() => true);
        this.egs = DIDS.map((d) => Object.assign({ gone: false, val: new Moving(d.sure) }, d));
        this.sig = new Moving(false);
        this.silent = 0; this.timer = null; this.link = null; this.logged = {};
    }

    start() {
        const signals = this.ctx.signals;
        if (signals && signals.watch) {
            signals.watch('de.bmw.infrastructure.analytics.BasicDataSet', '1', {
                basicDataSet: (v) => {
                    const raw = v && v.valueTemperatureTransmissionOil;
                    this.sig.put(Number.isInteger(raw) && raw !== 255 ? raw - 48 : null, Date.now());
                    this._once('signal', 'gearbox: BasicDataSet oil ' + raw);
                },
            }, this.log).then((s) => this.log.info('gearbox: signal ' + (s && s.error ? 'error: ' + s.error : 'subscribed')))
                .catch((e) => this.log.warn('gearbox: signal: ' + (e && e.message || e)));
        }
        this.link = new ReadOnlyDiag(signals, this.log);
        this.link.init().then(() => { if (this.link.ready) this._next(1000); else this.log.info('gearbox: no diagnostic link'); })
            .catch((e) => this.log.warn('gearbox: diagnostic link: ' + (e && e.message || e)));
        return this;
    }

    stop() { this.stopped = true; clearTimeout(this.timer); this.timer = null; }

    temp() { const s = this._pick(); return s ? s.v : null; }
    label() {
        const s = this._pick();
        return !s ? 'нет данных' : s.did ? 'EGS ' + s.did.toString(16).toUpperCase() : 'BasicDataSet';
    }
    source() { const s = this._pick(); return s ? s.name : null; }

    _pick() {
        const now = Date.now();
        for (const e of this.egs) {
            if (e.did === 0xDA12 && (!this.ctx.settings || this.ctx.settings.get('egsProfile') !== B1.index)) continue;
            const v = e.val.get(now);
            if (v !== null) return { v, name: 'EGS', did: e.did };
        }
        const v = this.sig.get(now);
        return v !== null ? { v, name: 'signal' } : null;
    }

    _next(ms) { clearTimeout(this.timer); this.timer = this.stopped ? null : setTimeout(() => this._poll(), ms); }

    async _poll() {
        clearTimeout(this.timer); this.timer = null;
        if (this.stopped) return;
        // Profile chosen for this G32 build. No additional identification requests.
        const b1 = this.ctx.settings && this.ctx.settings.get('egsProfile') === B1.index;
        const ask = this.egs.filter((e) => !e.gone && (e.did !== 0xDA12 || b1));
        if (!ask.length) { this._once('absent', 'gearbox: no enabled EGS source'); this._next(SLOW_MS); return; }
        if (!this.visible()) { this._next(POLL_MS); return; }
        // this module paces itself (SLOW_MS): the link's own "skip a silent unit" must not lock the unit out
        if (this.link.wake) this.link.wake(EGS);
        // the identifier that answered before (or the first still possible)
        const e = ask.find((x) => x.val.v !== null) || ask[0];
        let r = null;
        try { r = await this.link.read(EGS, e.did); } catch (err) {
            // the head unit's transport comes up a few seconds after the app (its availability flag may never say so):
            // until then a request throws; try again soon
            // (a head unit without it: every SLOW_MS after 30 s)
            this._once('err', 'gearbox: ' + (err && err.message || err) + ' (trying again)');
            this.failed = (this.failed || 0) + 1;
            this._next(this.failed >= 15 ? SLOW_MS : 2000);
            return;
        }
        const now = Date.now();
        this.failed = 0;
        if (r && r[0] === 0x62 && r.length >= 4 && ((r[1] << 8) | r[2]) === e.did) {
            this.silent = 0;
            const reply = B1.decode(e.did.toString(16).toUpperCase(), r);
            e.val.put(reply.ok ? reply.values[0] : null, now);
            if (reply.ok) this._once('egs' + e.did, 'gearbox: EGS ' + e.did.toString(16).toUpperCase() + ' -> ' + reply.values[0] + ' deg C');
            this._next(POLL_MS);
        } else if (r && r[0] === 0x7F) {
            this.silent = 0;
            if (ABSENT.indexOf(r[2]) >= 0) { e.gone = true; this.log.info('gearbox: EGS has no ' + e.did.toString(16).toUpperCase()); }
            else this._once('nrc' + r[2], 'gearbox: EGS refused ' + e.did.toString(16).toUpperCase() + ' (NRC ' + r[2].toString(16) + ')');
            this._next(e.gone ? 100 : POLL_MS);
        } else {
            this._once('none', 'gearbox: no answer from the gearbox unit (' + e.did.toString(16).toUpperCase() + ')');
            this.silent++;
            this._next(this.silent >= 3 ? SLOW_MS : POLL_MS);
        }
    }

    _once(key, msg) { if (!this.logged[key]) { this.logged[key] = true; this.log.info(msg); } }
}

module.exports = { Gearbox, Moving, DIDS, EGS };
