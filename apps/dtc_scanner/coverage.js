'use strict';
// Two successful ID7 scans on 27 Dec. Display expectations only, never diagnostic targets.
// Put steering, brakes, drivetrain and BDC in the first row even on the compact display.
const profile = [
    0x30,0x29,0x2B,0x12,0x40,0x18,0x2C,0x22,0x28,0x20,0x2A,0x08,0x53,0x59,0x6D,0x6E,
    0x78,0x63,0x0D,0x01,0x06,0x10,0x19,0x21,0x37,0x43,0x44,0x5D,0x5E,0x60,0x61,0x67,0x76
];
const demo = (mode) => mode === 'on';
// Older snapshots did not distinguish an empty positive reply from an info-only ECU.
const read = (e) => !!e && e.nrc == null && (e.faultOK === true ||
    (e.faultOK === undefined && e.dtcs.some((d) => d.mem === 'fault')));
const complete = (uds, params, p) => p.ok && uds.length >= 1 + params.length &&
    (uds.length - 1 - params.length) % 4 === 0;
const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
function units(scan) {
    const all = new Map(scan.ecus.map((e) => [e.addr, e]));
    if (scan.demo) return Array.from(all.values());
    const expected = new Set(profile);
    for (const addr of scan.expected || []) if (Number.isInteger(addr) && addr >= 0 && addr < 256) expected.add(addr);
    const rows = Array.from(expected, addr => {
        const e = all.get(addr);
        all.delete(addr);
        return e || {addr, missing:true, dtcs:[]};
    });
    return rows.concat(Array.from(all.values()).sort((a,b)=>a.addr-b.addr));
}
function known(previous, ids) {
    const seen = new Set(profile);
    if (previous && !previous.demo) {
        const confirmed = new Set(previous.expected || []);
        units(previous).forEach(e => { if (read(e) || confirmed.has(e.addr)) seen.add(e.addr); });
    }
    Object.keys(ids).forEach(k => { if (/^[0-9A-F]{2}$/.test(k) && ids[k]) seen.add(parseInt(k,16)); });
    return Array.from(seen);
}
function comparable(old, next, mask) {
    return read(old) && read(next) && ((old.available == null ? 255 : old.available) & mask) ===
        ((next.available == null ? 255 : next.available) & mask);
}
// Only a newly returned scan can establish recurrence. A new code on the same ECU is a different result.
function verification(before, after, cleared) {
    const missing = [], repeated = [], different = [];
    const valid = after && after !== before && !after.demo && before.mask === after.mask;
    for (const addr of cleared) {
        const old = before.ecus.find(e=>e.addr===addr);
        const next = valid && after.ecus.find(e=>e.addr===addr);
        if (!comparable(old,next,before.mask)) { missing.push(hex(addr)); continue; }
        const codes = new Set(old.dtcs.filter(d=>d.mem==='fault').map(d=>d.code));
        next.dtcs.filter(d=>d.mem==='fault').forEach(d => {
            (codes.has(d.code) ? repeated : different).push(hex(addr)+':'+d.code);
        });
    }
    return {missing,repeated,different};
}
function refusal(n) {
    if (!Number.isInteger(n)) return 'Блок не указал причину отказа';
    const reason = { 0x11: 'Нет поддержки', 0x12: 'Нет поддержки', 0x21: 'Блок занят',
        0x22: 'Условия не выполнены', 0x31: 'Запрос недоступен', 0x33: 'Доступ закрыт',
        0x78: 'Блок ещё отвечает', 0x7E: 'Режим не подходит', 0x7F: 'Режим не подходит' };
    return (reason[n] || 'Блок отклонил запрос') + ' · NRC ' + hex(n);
}
function state(e) {
    if (e.missing) return 'Нет ответа';
    if (e.nrc != null) return refusal(e.nrc);
    if (e.unsupported) return 'Фильтр не поддержан';
    if (!read(e)) return e.faultOK === false ? 'Нет чтения' : 'Неизвестно';
    const codes = e.dtcs.filter((d) => d.mem === 'fault');
    return codes.length ? String(codes.length) : '0';
}
function summary(scan) {
    const rows = units(scan), good = rows.filter(read);
    const codes = [].concat(...good.map((e) => e.dtcs.filter((d) => d.mem === 'fault')));
    const info = rows.reduce((n, e) => n + e.dtcs.filter((d) => d.mem === 'info').length, 0);
    return {read: good.length, unknown: rows.length - good.length, info,
        stored: codes.length, active: codes.filter((d) => d.status & 1).length};
}
module.exports = {known, comparable, verification, demo, read, complete, units, state, refusal, summary};
