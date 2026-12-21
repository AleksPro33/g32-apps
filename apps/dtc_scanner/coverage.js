'use strict';
// These addresses only affect display order. Never extend the diagnostic target list.
const profile = [
    [0x53, 'Пневматика Л'], [0x59, 'Пневматика П'], [0x6D, 'Водитель'], [0x6E, 'Пассажир'],
    [0x78, 'Климат'], [0x40, 'BDC'], [0x63, 'MGU'], [0x0D, 'HKFM']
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
    const first = scan.demo ? [] : profile.map(([addr, label]) => {
        const e = all.get(addr);
        all.delete(addr);
        return Object.assign({addr, label, missing: !e, dtcs: []}, e);
    });
    return first.concat(Array.from(all.values()).sort((a, b) => a.addr - b.addr));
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
module.exports = {demo, read, complete, units, state, refusal, summary};
