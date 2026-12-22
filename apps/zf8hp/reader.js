'use strict';

const fs = require('fs');
const path = require('path');
const C = require('./catalog');
const E = require('./egs');
const B1 = require('./kit/gszfb1');
const { Archive, Cycle } = require('./b1-history');
const { Diag, parseDtcReply } = require('./kit/diag');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Full catalogs only. GSZFB1 has a separate, restricted schedule and archive.
// Per variant: records it refuses (not asked, shown as not on this EGS) and records whose length differs
// from GSZFBCE's (layouts: { count } values of the same shape, or { raw: true }). 0F21E0: every record read once on
// a G20 330e (hybrid 8HP, no torque converter: its converter and lock-up records are refused).
// A variant whose records differ more (another SGBD, e.g. the 8HP gen 4 GSZF04GF / GD)
// gets catalog: require('./catalog_<sgbd>') in catalog.js's shape (records, shifts, gearNames, selectorNames, ranges,
// clutchMatrix), built from that SGBD's read schemas and checked on a car; every page then reads and draws with it.
const HISTOGRAMS = ['4800', '4801', '4802', '4803', '4804', '4805', '4806', '4807', '4808', '4809', '480A', '480B', '480C', '480D', '480E', '480F'];
const VARIANTS = {
    '0F25D0': { name: 'GSZFBCE', absent: [], layouts: {} },
    '0F21E0': { name: '8HP hybrid', absent: ['412F', '415F', '41A0', '41A1', '41B0', '41B1', '41B3', '41B4', '602F'].concat(HISTOGRAMS),
        layouts: { '4137': { count: 18 }, '4143': { raw: true }, '4144': { raw: true }, '4440': { raw: true }, '4441': { raw: true }, '6090': { raw: true } } },
};

// Every request made by this reader is fixed to EGS and to a read service.
// No reset, diagnostic session change, DTC clear, adaptation write or actuator command.
class Reader {
    constructor(ctx) {
        this.ctx = ctx;
        this.records = {};
        this.sgbd = null;
        this.checked = false;
        this.busy = false;
        this.current = '';
        this.lastGood = 0;
        this.lastError = '';
        this.faults = null;
        this.faultsAt = 0;
        this.faultAttempt = 0;
        this.history = [];
        this.wanted = [];
        this.visible = false;
        this.running = false;
        this.attempts = {};
        this.lastSave = 0;
        this.epoch = 0;
        this.paired = 0;
        this.adaptations = [];
        this.faultError = '';
        this.readingFaults = false;
        this.faultSuccess = 0;
    }

    reset() {
        this.epoch++;
        this.b1 = null;
        this.b1Request = '';
        this.paired = 0;
        this.sgbd = null;
        this.checked = false;
        this.records = {};
        this.history = [];
        this.adaptations = [];
        this.attempts = {};
        this.lastGood = this.lastSave = 0;
        this.lastError = this.faultError = '';
        this.faults = null;
        this.faultsAt = this.faultAttempt = this.faultSuccess = 0;
        this.readingFaults = false;
        this.snapshotFile = null;
    }

    identify(id, mode) {
        const previous = this.isB1 && this.b1;
        this.reset();
        this.sgbd = id;
        this.checked = true;
        if (this.isB1) {
            this.b1 = new Cycle(previous ? previous.archive : new Archive(this.ctx.dataDir), Date.now(),
                mode || (this.autoB1 ? 'auto' : 'idle'), previous && previous.display);
            return;
        }
        if (!this.supported) return;
        // A legacy v1 file may contain records from another EGS. Leave it untouched.
        this.snapshotFile = path.join(this.ctx.dataDir, 'egs-' + id + '-v2.json');
        try {
            const old = JSON.parse(fs.readFileSync(this.snapshotFile, 'utf8'));
            if (old.format !== 2 || old.sgbd !== id || !old.records) return;
            const goodArray = xs => Array.isArray(xs) && xs.length === 5 && xs.every(E.finite);
            if (Array.isArray(old.adaptations)) this.adaptations = old.adaptations.filter(a => a &&
                a.sgbd === id && goodArray(a.pressure) && goodArray(a.time) && E.finite(a.oil) &&
                E.finite(a.at) && a.at > 0 && a.at <= Date.now()).slice(-40);
            Object.keys(old.records).forEach(k => {
                const r = old.records[k];
                if (k === 'F150' || !this.catalog.records[k] || !r || !r.ok || !E.finite(r.at) || r.at <= 0 ||
                    r.at > Date.now() || !Array.isArray(r.values) || !r.values.every(E.finite)) return;
                this.records[k] = Object.assign({}, r, {cached:true});
            });
        } catch (e) { if (e.code !== 'ENOENT') this.ctx.log.warn('EGS archive unavailable'); }
    }

    fresh(did, limit) {
        const r = this.records[did];
        if (!r || !r.ok || r.cached || r.error || !this.supported || !this.diag || !this.diag.available) return false;
        const age = Date.now() - r.at;
        return age >= 0 && age <= (limit || Math.max(10000, 2 * this.interval(did) + 5000));
    }
    capture() {
        // Only a complete, recently read triplet from this session qualifies.
        if (!['6000','413A','4140'].every(k => this.fresh(k, 12000))) return;
        if (['413A','4140'].some(k => this.records[k].at <= this.paired)) return;
        this.paired = Date.now();
        const pressure = this.records['413A'].values, time = this.records['4140'].values;
        const oil = this.records['6000'].values[0], at = Date.now();
        if (!E.finite(oil) || pressure.length !== 5 || time.length !== 5 ||
            !pressure.every(E.finite) || !time.every(E.finite)) return;
        const prev = this.adaptations[this.adaptations.length - 1];
        if (prev && (prev.at >= at || (at-prev.at < 900000 &&
            pressure.every((v,i)=>v===prev.pressure[i]) && time.every((v,i)=>v===prev.time[i])))) return;
        this.adaptations.push({at, sgbd:this.sgbd, oil, pressure:pressure.slice(), time:time.slice()});
        this.adaptations = this.adaptations.slice(-40);
        this.save();
    }

    async init() {
        this.diag = new Diag(this.ctx.signals, this.ctx.log);
        this.diag.quiet = true;
        await this.diag.init();
        this.running = true;
        this.pump().catch((e) => this.ctx.log.error('EGS reader: ' + e));
    }

    setVisible(on) {
        this.visible = !!on;
        if (!on) this.reset();
    }
    setWanted(ids) { const cat = this.catalog; this.wanted = Array.from(new Set(ids.filter((d) => d !== 'F150' && cat.records[d]))); }
    get autoB1() { return this.ctx.settings.get('autoRefresh') !== false; }
    refresh() {
        if (this.isB1) {
            if (!this.busy && !this.b1.plan.length && !this.b1Request)
                this.b1Request = 'manual';
            return;
        }
        if (!this.supported) this.reset();
        this.wanted.forEach(d => { delete this.attempts[d]; });
        this.faultAttempt = 0;
    }

    interval(did) {
        return /^(6000|6005|601D|DA2A|DA2E|DA34|DA22|602E)$/.test(did)
            ? Math.max(1, Number(this.ctx.settings.get('liveInterval')) || 2) * 1000 : 30000;
    }
    nextDue(now) {
        if (!this.checked) return 'F150';
        if (this.isB1) return this.b1Request ? 'F150' : this.b1.due(now,this.autoB1);
        if (!this.supported) return null;
        const auto = this.ctx.settings.get('autoRefresh') !== false;
        // Select the oldest pending deadline. Even a slow first DID cannot starve the rest.
        let next = null, oldest = Infinity;
        const consider = (k, last) => {
            if (last && last <= now && !auto) return;
            const due = !last || last > now ? 0 : last + this.interval(k);
            if (due <= now && due < oldest) { next = k; oldest = due; }
        };
        if (this.wantFaults) consider('DTC', this.faultAttempt);
        this.wanted.forEach(d => consider(d, this.attempts[d]));
        return next;
    }

    async read(did) {
        const comparison = this.isB1 && did !== 'F150';
        if (comparison ? !B1.ids.includes(did) :
            (!(did === 'F150' ? C : this.catalog).records[did] || !/^[0-9A-F]{4}$/.test(did)))
            throw new Error('Not an allowed read identifier');
        if (did !== 'F150' && !this.supported && !comparison) return;
        if (this.isB1 && (!this.visible || !this.diag || !this.diag.available ||
            this.ctx.settings.get('simulation') === 'on' || did !== this.nextDue(Date.now()))) return;
        const mode = this.b1Request;
        const id = parseInt(did, 16), time = Date.now(), v = this.variant;
        this.attempts[did] = time;
        if (did !== 'F150' && v && (v.absent || []).indexOf(did) >= 0) {
            this.records[did] = { ok: false, values: [], at: 0, error: 'Not on this EGS (' + v.name + ')', absent: true };
            return;
        }
        this.current = did;
        const accept = (b) => b && ((b[0] === 0x62 && b[1] === (id >> 8) && b[2] === (id & 255))
            || (b[0] === 0x7F && b[1] === 0x22));
        const epoch = this.epoch;
        let uds;
        try {
            uds = await this.diag.physical(0x18, 0x22, [id >> 8, id & 255], 1800, accept,
                { current: () => this.visible && epoch === this.epoch && this.ctx.settings.get('simulation') !== 'on' &&
                    (!comparison || (this.diag.available && this.b1 && this.b1.due(Date.now(),this.autoB1) === did)),
                    maxRetries: 0, callTimeoutMs: 2500, hardTimeoutMs: 6500, pendingTimeoutMs: 2500 });
        } catch (e) { uds = null; }
        if (epoch !== this.epoch || this.ctx.settings.get('simulation') === 'on') return;
        if (this.isB1 && (!this.visible || !this.diag.available)) { this.reset(); return; }
        if (comparison) {
            this.b1.accept(did,uds,Date.now(),this.autoB1);
            this.current = '';
            return;
        }
        const got = E.decode(did, uds, v && v.layouts && v.layouts[did], did === 'F150' ? C : this.catalog);
        if (did === 'F150') {
            if (!got.ok || got.bytes !== 3 || !uds.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
                if (this.isB1) {
                    this.b1Request = '';
                    this.b1 = new Cycle(this.b1.archive,Date.now(),'idle');
                    this.b1.stop('Нет корректного ответа F150');
                    this.current = '';
                    return;
                }
                this.reset();
                this.current = '';
                this.lastError = 'Нет корректного ответа F150';
                return;
            }
            this.identify(got.raw, mode);
        }
        if (got.ok) {
            this.records[did] = Object.assign(got, { at: Date.now(), cached: false });
            if (did !== 'F150') this.lastGood = Date.now();
            this.lastError = '';
            if (did === 'F150') {
                if (!this.supported && !this.isB1) this.lastError = 'Unsupported EGS variant: ' + got.raw;
                this.ctx.log.info('EGS identification ' + got.raw + ', full=' + this.verified + ', adaptations=' + (this.supported || this.isB1));
            }
            if (!this.logged) this.logged = {};
            if (!this.logged[did]) {
                this.logged[did] = true;
                this.ctx.log.info('EGS ' + did + ' ' + got.bytes + ' bytes ' + (got.decoded ? 'decoded' : 'raw') + ' ' + got.values.slice(0, 6).join(','));
            }
            if (did === '6000' && E.finite(got.values[0])) {
                this.history.push({ t: Date.now(), oil: got.values[0],
                    chip1: this.fresh('6005', 15000) ? this.records['6005'].values[0] : null,
                    chip2: this.fresh('601D', 15000) ? this.records['601D'].values[0] : null });
                const cutoff = Date.now() - 20 * 60000;
                this.history = this.history.filter((x) => x.t >= cutoff).slice(-1200);
            }
        } else {
            const err = !uds || !uds.length ? 'No response' : uds[0] === 0x7F && uds.length >= 3 ? 'NRC ' + uds[2].toString(16).toUpperCase() : got.error;
            this.lastError = did + ': ' + err;
            // once per record, for adding a variant: what this EGS answered instead (a refusal, another length)
            if (!this.logged) this.logged = {};
            if (!this.logged['x' + did]) { this.logged['x' + did] = true; this.ctx.log.info('EGS ' + did + ' not read: ' + err); }
            if (this.records[did] && this.records[did].ok) this.records[did].error = err;
            else this.records[did] = { ok: false, values: [], at: 0, error: err };
        }
        if (got.ok && ['413A','4140','6000'].includes(did)) this.capture();
        this.current = '';
    }

    async readFaults() {
        if (!this.supported) return;
        const epoch = this.epoch;
        this.faultAttempt = Date.now();
        this.readingFaults = true;
        this.faultError = '';
        this.faults = null;
        let b;
        try {
            b = await this.diag.physical(0x18, 0x19, [0x02, 0x0C], 1800,
                r => r && ((r[0] === 0x59 && r[1] === 0x02) || (r[0] === 0x7F && r[1] === 0x19)),
                { current: () => this.visible && epoch === this.epoch && this.ctx.settings.get('simulation') !== 'on',
                    maxRetries: 0, callTimeoutMs: 2500, hardTimeoutMs: 6500 });
        } catch (e) { b = null; }
        if (epoch !== this.epoch || this.ctx.settings.get('simulation') === 'on') return;
        this.readingFaults = false;
        const p = parseDtcReply(b, [0x02, 0x0C]);
        if (p.ok && b.length >= 3 && (b.length - 3) % 4 === 0 && (b[2] & 0x0C) === 0x0C) {
            this.faults = p.dtcs;
            this.faultSuccess = this.faultsAt = Date.now();
        } else {
            this.faultsAt = 0;
            this.faultError = !b || !b.length ? 'Нет ответа EGS' :
                p.nrc != null ? 'Отказ EGS · NRC ' + p.nrc.toString(16).toUpperCase() : 'Неполный ответ EGS';
        }
    }

    save() {
        if (!this.supported || !this.snapshotFile) return;
        const data = { format: 2, sgbd: this.sgbd, savedAt: Date.now(), records: this.records, adaptations:this.adaptations };
        try {
            fs.writeFileSync(this.snapshotFile + '.tmp', JSON.stringify(data));
            fs.renameSync(this.snapshotFile + '.tmp', this.snapshotFile);
            this.lastSave = Date.now();
        } catch (e) { this.ctx.log.warn('EGS snapshot: ' + e); }
    }

    async pump() {
        while (this.running) {
            if (!this.visible || this.ctx.settings.get('simulation') === 'on' || !this.diag.available || !this.diag.p) {
                if (this.checked) this.reset();
                await sleep(250); continue;
            }
            const next = this.nextDue(Date.now());
            if (!next) { await sleep(200); continue; }
            this.busy = true;
            try {
                if (next !== 'DTC') await this.read(next);
                else await this.readFaults();
            } catch (e) {
                this.lastError = String(e.message || e);
                if (next) this.attempts[next] = Date.now();
            } finally { this.busy = false; this.current = ''; }
            if (this.supported && Date.now() - this.lastSave > 10000) this.save();
            if (!this.checked) await sleep(1500);
            else await sleep(180);
        }
    }

    /** The identified EGS is one the decoders were checked on. */
    get verified() { return !!this.sgbd && !!VARIANTS[this.sgbd]; }
    /** Its variant's entry (refused records, differing layouts). */
    get variant() { return VARIANTS[this.sgbd] || null; }
    /** Its records, gear names and maps: the variant's own catalog, else GSZFBCE's. */
    get catalog() { return catalogOf(this.sgbd); }
    get supported() { return this.checked && this.verified; }
    get isB1() { return this.checked && this.sgbd === B1.index; }

    status() {
        if (!this.diag || !this.diag.available) return 'NO LINK';
        if (!this.checked) return 'IDENTIFYING';
        if (this.isB1) return 'COMPARE';
        if (!this.supported) return 'OTHER EGS';
        return !this.lastGood || Date.now() < this.lastGood || Date.now() - this.lastGood > 12000 ? 'LINK STALE' : 'LIVE';
    }
}

function catalogOf(sgbd) { return (sgbd && VARIANTS[sgbd] && VARIANTS[sgbd].catalog) || C; }

Reader.VARIANTS = VARIANTS;
module.exports = Reader;
