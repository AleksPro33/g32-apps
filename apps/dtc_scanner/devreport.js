'use strict';
/**
 * devreport.js - Settings > Developer report as QR (issue #239): what this car really answers, for whoever adds
 * support for it. One JSON object a line, packed into the QR log's codes (qrlog.js pages(), compressed), so
 * kit/tools/qrlog_decode.py turns the photos back into these lines.
 *
 *   {"t":"did","u":"12","id":"44BE","ans":"0A1B"} or "nrc":"31", "none":true, "invalid":"..."
 *                 the four Live Data B57 readouts for the confirmed DDE variant (dme_ids.js)
 *   {"t":"unit","a":"12","idx":"0F1FE8","var":"D83BX7C0","name":"Engine","sw":"..."}
 *                 every unit from the last scan: the SGBD index and type, plus 22 F1 89 when read
 *   {"t":"fault","a":"12","code":"123456","st":"2F","mem":"fault"}      the last scan's faults, as in Faults as QR
 *   {"t":"head","app":"Fault Scanner","ver":"2.16.0","at":"...","units":31,"dids":4,"faults":4,"demo":false}
 *                 last, so the codes always keep it (they keep the end of the text when it does not fit)
 *
 * Reads only, and only while the sheet is open (a sheet not drawn for 3 s stops the reading after the request under way):
 * every request goes through the kit's read-only link (kit/readonly-diag.js: 22 and nothing else leaves it, a clear
 * above all throws before it is sent; one request at a time with a gap between two). Each reading has its own run
 * token: a new one (a new scan, the sheet opened again after it stopped) ends the one before after the request under
 * way and drops what it still had queued, so two readers never run at once. Read once on request (Refresh reads
 * nothing again, it shows how far the reading got; reading starts over when the sheet is opened again after a new
 * scan). Every VIN in an answer is masked. Demo data: nothing is sent.
 */
const { hex } = require('./kit/diag');
const { ECU } = require('./kit/ecus');
const coverage = require('./coverage');
const b57 = require('./dme_ids');

const ENGINE = 0x12;
const byte = (b) => Number.isInteger(b) && b >= 0 && b <= 255;

const VIN = /[A-HJ-NPR-Z0-9]{17}/g;
const toHex = (bytes) => Array.from(bytes || []).map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join('');
const printable = (bytes) => (bytes.length && Array.from(bytes).every((b) => b >= 0x20 && b < 0x7F) ? String.fromCharCode.apply(null, bytes) : null);
/** An answer's data bytes as hex, every VIN inside them (as ASCII) masked to its first 3 characters. */
function maskedHex(bytes) {
    const txt = Array.from(bytes).map((b) => (b >= 0x20 && b < 0x7F ? String.fromCharCode(b) : '\u0000')).join('');
    const copy = Array.from(bytes);
    let m, n = 0;
    VIN.lastIndex = 0;
    while ((m = VIN.exec(txt)) !== null) {
        for (let i = m.index + 3; i < m.index + 17; i++) copy[i] = 0x2A;      // '*'
        n++;
    }
    return n ? { ans: toHex(copy), vin: 'masked' } : { ans: toHex(bytes) };
}

/** One 22 request through the read-only link: { ans }, { nrc }, { none } or { invalid }, undefined when
 * the link dropped it before sending (cancelled). */
async function readDid(link, addr, id, bytes) {
    const r = await link.read(addr, id, 3000);
    if (r === undefined) return undefined;
    if (!r) return { none: true };
    if (r.length === 3 && r[0] === 0x7F && r[1] === 0x22 && byte(r[2])) return { nrc: hex(r[2]) };
    if (r.length < 4 || (bytes && r.length !== 3 + bytes) ||
        r[0] !== 0x62 || r[1] !== (id >> 8) || r[2] !== (id & 255))
        return { invalid: 'format' };
    const data = Array.from(r.slice(3));
    if (!data.every(byte)) return { invalid: 'format' };
    if (bytes && data.every((b) => b === 0xFF)) return { invalid: 'no value' };
    return maskedHex(data);
}

/**
 * The report's reader: start(scan) reads in the background (one request at a time), lines() gives the JSON lines as far
 * as it got, progress() says where it is. o = { getLink (resolves with a kit/readonly-diag.js ReadOnlyDiag), ids (addr hex -> SGBD index),
 * variant(addr), name(addr), app, version, open() (true while the sheet shows), log }.
 */
class DevReport {
    constructor(o) { this.o = o; this.token = 0; this.reset(null); }

    reset(scan) {
        this.token++;
        if (this.link) this.link.cancel();
        this.scan = scan; this.dids = []; this.sw = {}; this.done = false; this.busy = false; this.stopped = '';
        this.units = scan ? scan.ecus.map((e) => ({
            addr: e.addr, idx: scan.demo ? '' : this.o.ids[hex(e.addr)] || '',
            var: scan.demo ? '' : this.o.variant(e.addr) || '',
            name: scan.demo ? ECU[e.addr] || 'ECU 0x' + hex(e.addr) : this.o.name(e.addr),
            read: coverage.read(e),
        })) : [];
        const engine = this.units.find((e) => e.addr === ENGINE);
        this.engine = !engine ? 'absent' : !engine.read ? 'unread' :
            b57.matches(engine.addr, engine.idx, engine.var) ? 'D83BX7C0' : 'unknown';
        this.channels = this.engine === 'D83BX7C0' ? b57.channels : [];
        this.skipped = !scan || scan.demo || !engine || this.channels.length ? 0 : 1;
        this.expected = !scan || scan.demo ? 0 : this.units.length - this.skipped + this.channels.length;
        this.at = new Date().toISOString().slice(0, 16).replace('T', ' ');
    }

    /** Read for this scan, unless it was already read for it (or is being read). */
    start(scan) {
        if (this.scan !== scan || this.stopped) this.reset(scan);
        if (this.busy || this.done || !scan) return;
        if (scan.demo) { this.done = true; return; }                  // demo data: nothing is sent
        if (!this.expected) { this.done = true; return; }
        const token = this.token;
        this.busy = true;
        this.run(token).catch((e) => { if (token !== this.token) return; this.stopped = String(e && e.message || e); if (this.o.log) this.o.log.warn('developer report: ' + this.stopped); })
            .then(() => { if (token === this.token) this.busy = false; });
    }

    async run(token) {
        const mine = () => token === this.token;
        const link = await this.o.getLink();
        if (!mine()) return;
        if (!link || link.error) { this.stopped = link && link.error || 'no diagnostic link'; return; }
        this.link = link;
        if (link.wake) link.wake();
        const go = () => {
            if (!mine()) return false;
            if (!this.o.open()) { this.stopped = 'sheet closed before the end: open it again to read the rest'; return false; }
            if (link.available === false) { this.stopped = 'diagnostic link unavailable'; return false; }
            return true;
        };
        const read = async (addr, id, bytes) => {
            const r = await readDid(link, addr, id, bytes);
            if (!mine()) return undefined;
            if (r === undefined) this.stopped = 'diagnostic request cancelled';
            return r;
        };
        for (const e of this.units) {
            if (e.addr === ENGINE && this.skipped) continue;
            if (!go()) return;
            const r = await read(e.addr, 0xF189);
            if (!mine() || !r) return;
            this.sw[e.addr] = r;
        }
        for (const { id, bytes } of this.channels) {
            if (!go()) return;
            const r = await read(ENGINE, parseInt(id, 16), bytes);
            if (!mine() || !r) return;
            this.dids.push(Object.assign({ t: 'did', u: hex(ENGINE), id }, r));
        }
        this.done = true;
    }

    counts() {
        const counts = { ok: 0, refused: 0, missing: 0, invalid: 0 };
        const replies = Object.keys(this.sw).map((a) => this.sw[a]).concat(this.dids);
        replies.forEach((r) => {
            if (r.ans !== undefined) counts.ok++;
            else if (r.nrc !== undefined) counts.refused++;
            else if (r.none) counts.missing++;
            else if (r.invalid) counts.invalid++;
        });
        return counts;
    }

    get complete() { return this.done && this.expected > 0 && !this.skipped && this.counts().ok === this.expected; }

    progress() {
        if (!this.scan) return 'No scan yet: scan first, then open this again.';
        if (this.scan.demo) return 'Demo data: nothing was read from a car.';
        if (this.stopped) return 'Stopped: ' + this.stopped + '.';
        const got = Object.keys(this.sw).length + this.dids.length;
        return this.done ? (this.complete ? 'Read complete' : 'Read incomplete') + ': ' + this.counts().ok + ' successful' +
            (this.skipped ? ', engine unit skipped' : '') + '. Refresh to view.'
            : 'Reading ' + got + ' of ' + this.expected + ': keep this open, then Refresh.';
    }

    /** The JSON lines, head last. */
    lines() {
        const s = this.scan, out = [];
        if (!s) return [JSON.stringify({ t: 'head', app: this.o.app, ver: this.o.version, note: 'no scan yet' })];
        this.dids.forEach((d) => out.push(JSON.stringify(d)));
        this.units.slice().sort((a, b) => a.addr - b.addr).forEach((e) => {
            const a = hex(e.addr), sw = this.sw[e.addr], line = { t: 'unit', a, idx: e.idx, var: e.var, name: e.name };
            if (sw && sw.ans !== undefined) {
                line.sw = sw.ans;
                const txt = printable(Buffer.from(sw.ans, 'hex'));
                if (txt) line.swText = txt.trim();
            } else if (sw && sw.nrc !== undefined) line.swNrc = sw.nrc;
            else if (sw && sw.none) line.swNone = true;
            else if (sw && sw.invalid) line.swInvalid = sw.invalid;
            else if (e.addr === ENGINE && this.skipped) line.swSkipped = this.engine;
            out.push(JSON.stringify(line));
        });
        let faults = 0;
        s.ecus.forEach((e) => e.dtcs.forEach((f) => { faults++; out.push(JSON.stringify({ t: 'fault', a: hex(e.addr), code: String(f.code).toUpperCase(), st: hex(f.status || 0), mem: f.mem || 'fault' })); }));
        out.push(JSON.stringify(Object.assign({ t: 'head', app: this.o.app, ver: this.o.version, at: this.at,
            scan: new Date(s.at).toISOString().slice(0, 16).replace('T', ' '),
            units: s.ecus.length, dids: this.dids.length, faults, done: this.done, complete: this.complete, demo: !!s.demo,
            engine: s.demo ? undefined : this.engine, expected: this.expected, skipped: this.skipped, note: this.stopped || undefined }, this.counts())));
        return out;
    }
}

module.exports = { DevReport, maskedHex, readDid };
