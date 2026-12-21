'use strict';
const fs = require('fs');
const path = require('path');
const B1 = require('./kit/gszfb1');
const LIMIT = 120, REPEAT = 15 * 60000, PERIOD = 60000, WINDOW = 12000;
const validWords = a => Array.isArray(a) && a.length === 5 &&
    a.every(v => Number.isInteger(v) && v >= -32768 && v <= 32767);
const valid = r => r && Number.isSafeInteger(r.at) && r.at > 0 && r.at <= 8640000000000000 &&
    validWords(r.pressure) && validWords(r.time);
const equal = (a,b) => a.every((v,i) => v === b[i]);

// Separate from the legacy triplet: no temperature, VIN, demo data or cached live fields.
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
        if (prev && row.at-prev.at < REPEAT && equal(row.pressure,prev.pressure) && equal(row.time,prev.time)) {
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

// Each cycle begins with identification. No old replies survive that boundary.
class Cycle {
    constructor(archive, start, mode) {
        this.archive = archive;
        this.start = start;
        this.manual = mode === 'manual' || mode === 'oil';
        this.plan = mode === 'idle' ? [] : ['413A','4140'];
        if (mode === 'oil') this.plan.push('DA12');
        this.replies = {};
        this.sample = null;
        this.error = '';
        this.next = 0;
    }
    due(now, auto) {
        if (this.error) return null;
        if (now < this.start || (this.plan.length && now-this.start > WINDOW)) {
            this.stop('Истекло время чтения');
            return null;
        }
        if (this.plan.length) {
            if (!auto && !this.manual) { this.stop('Автоопрос выключен'); return null; }
            return this.plan[0];
        }
        if (auto && (!this.next || now >= this.next)) return 'F150';
        return null;
    }
    stop(reason) {
        this.plan = [];
        this.error = reason;
    }
    accept(did, uds, at, auto) {
        if (this.due(at,auto) !== did) return;
        const r = this.replies[did] = Object.assign(B1.decode(did,uds),{at});
        this.plan.shift();
        if (did !== 'DA12' && !r.ok) {
            this.stop(did+' · '+r.error);
            return;
        }
        if (did === '4140') {
            const p = this.replies['413A'];
            if (!p || !p.ok || at < p.at) { this.stop('Неполный замер'); return; }
            this.sample = {at,pressure:p.values.slice(),time:r.values.slice()};
            this.archive.append(this.sample);
            this.next = at + PERIOD;
        }
    }
}
module.exports = {Archive,Cycle,PERIOD,LIMIT};
