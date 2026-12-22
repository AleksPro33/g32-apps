'use strict';
const fs = require('fs');
const path = require('path');
const B1 = require('./kit/gszfb1');
const LIMIT = 120, REPEAT = 15 * 60000, PERIOD = 60000, WINDOW = 12000;
const validWords = a => Array.isArray(a) && a.length === 5 &&
    a.every(v => Number.isInteger(v) && v >= -32768 && v <= 32767);
// Old v1 rows have no temperature fields. Never infer one from a neighbouring row.
function oilFields(a,b) {
    const out = {};
    if (a !== undefined) out.t6000 = a;
    if (b !== undefined) out.tDA12 = b;
    if (a !== undefined && b !== undefined && a !== b) out.mismatch = true;
    else if (a !== undefined || b !== undefined) out.oil = a !== undefined ? a : b;
    return out;
}
function valid(r) {
    if (!r || !Number.isSafeInteger(r.at) || r.at <= 0 || r.at > 8640000000000000 ||
        !validWords(r.pressure) || !validWords(r.time)) return false;
    for (const v of [r.t6000,r.tDA12]) {
        if (v !== undefined && (!Number.isInteger(v) || v < -40 || v > 160)) return false;
    }
    const expected = oilFields(r.t6000,r.tDA12);
    return r.oil === expected.oil && r.mismatch === expected.mismatch;
}
const equal = (a,b) => a.every((v,i) => v === b[i]);

// Separate from the legacy triplet: no VIN, demo data or cached live fields.
class Archive {
    constructor(dir) {
        this.rows = [];
        this.note = '';
        this.file = path.join(dir,'egs-0F21D0-ae-v1.json');
        try {
            if (fs.statSync(this.file).size > 65536) throw Error('size');
            const data = JSON.parse(fs.readFileSync(this.file,'utf8'));
            if (!data || data.format !== 1 || data.sgbd !== B1.index || !Array.isArray(data.rows) ||
                data.rows.length > LIMIT || !data.rows.every((r,i,a) => valid(r) &&
                    (!i || r.at > a[i-1].at))) throw Error('schema');
            this.rows = data.rows;
        } catch (e) {
            if (e.code !== 'ENOENT') {
                this.blocked = true;
                this.note = 'Архив не прочитан. Файл сохранён без изменений';
            }
        }
    }
    append(row) {
        if (this.blocked || !valid(row)) return;
        const prev = this.rows[this.rows.length-1];
        if (prev && row.at <= prev.at) {
            this.note = 'Проверьте часы ГУ. Снимок не сохранён';
            return;
        }
        if (prev && row.at-prev.at < REPEAT && row.t6000 === prev.t6000 && row.tDA12 === prev.tDA12 &&
            equal(row.pressure,prev.pressure) && equal(row.time,prev.time)) {
            this.note = 'Без изменений с последней записи';
            return;
        }
        const rows = this.rows.concat(row).slice(-LIMIT);
        try {
            fs.writeFileSync(this.file+'.tmp',JSON.stringify({format:1,sgbd:B1.index,rows}));
            fs.renameSync(this.file+'.tmp',this.file);
            this.rows = rows;
            this.note = 'Замер сохранён в истории';
        } catch (_) {
            this.note = 'Не удалось сохранить замер. Проверьте память ГУ';
        }
    }
}

// Only the display can keep a completed cycle. Never use it to assemble new data.
class Cycle {
    constructor(archive, start, mode, previous) {
        this.archive = archive;
        this.start = start;
        this.lastAt = start;
        this.manual = mode === 'manual';
        this.plan = mode === 'idle' ? [] : ['413A','4140','6000','DA12'];
        this.replies = {};
        this.sample = null;
        this.display = previous && previous.sample.at <= start ? previous : null;
        this.error = '';
        this.next = 0;
    }
    presentation(now, pending, online, raw) {
        const busy = pending || !!this.plan.length;
        // On a failed pair the raw tab must explain the latest attempt, not the last success.
        const result = raw && this.error && !pending ? null : this.display;
        const sample = result && result.sample.at <= now ? result.sample : null;
        const fresh = !!(sample && sample === this.sample && online && !busy &&
            !this.error && now - sample.at < PERIOD);
        const replies = sample ? result.replies : pending ? {} : this.replies;
        return {busy, sample, fresh, replies};
    }
    due(now, auto) {
        if (this.error) return null;
        if (this.plan.length && !auto && !this.manual) { this.stop('Автоопрос выключен'); return null; }
        if (now < this.start || now < this.lastAt) {
            this.stop('Проверьте часы ГУ');
            return null;
        }
        if (this.plan.length && now-this.start > WINDOW) {
            if (this.replies['4140'] && this.replies['4140'].ok) {
                this.plan.forEach(k => { this.replies[k] = {ok:false,error:'Тайм-аут'}; });
                this.finish();
                return null;
            }
            this.stop('Истекло время чтения');
            return null;
        }
        if (this.plan.length) return this.plan[0];
        if (auto && (!this.next || now >= this.next)) return 'F150';
        return null;
    }
    stop(reason) {
        this.plan = [];
        this.error = reason;
    }
    finish() {
        this.plan = [];
        const r = this.replies, p = r['413A'], t = r['4140'];
        const value = k => r[k] && r[k].ok ? r[k].values[0] : undefined;
        this.sample = Object.assign({at:t.at, pressure:p.values.slice(), time:t.values.slice()},
            oilFields(value('6000'), value('DA12')));
        this.display = {sample:this.sample, replies:this.replies};
        this.archive.append(this.sample);
        this.next = t.at + PERIOD;
    }
    accept(did, uds, at, auto) {
        if (this.due(at,auto) !== did) return;
        this.lastAt = at;
        const r = this.replies[did] = Object.assign(B1.decode(did,uds),{at});
        this.plan.shift();
        if ((did === '413A' || did === '4140') && !r.ok) {
            this.stop(did+' · '+r.error);
            return;
        }
        if (!this.plan.length) this.finish();
    }
}
module.exports = {Archive,Cycle,PERIOD,LIMIT};
