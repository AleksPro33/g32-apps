'use strict';

// Particulate filter readouts already used on this DDE in apps/dpf/dde-profiles.js.
// Keep them out of Read all, gauges, widgets and the generic DME catalog.
const channels = [
    ['44BE', 'Сажа', 2, 0.01525902, 0, 'g', 2],
    ['44BD', 'Зола', 2, 0.01525902, 0, 'g', 2],
    ['44BF', 'После регенерации', 4, 0.001, 0, 'km', 1],
    ['44EF', 'Температура перед DPF', 2, 0.03128099, -50, '°C', 1],
].map(([key, name, bytes, k, o, unit, decimals]) => ({
    key, name, bytes, k, o, u: unit, decimals, kind: 'b57', e: { sid: 0x22, id: parseInt(key, 16) },
}));

function matches(u) {
    return !u.demo && u.addr === 0x12 && u.index === '0F1FE8' && u.variant === 'D83BX7C0';
}

function summary(obd) {
    const first = ['OBD 0C', 'OBD 05', 'OBD 42', 'OBD 10'];
    const rows = [
        { header: 'Прогрев и питание' },
        { sig: 'oil', name: 'Масло двигателя · BMW CDS' },
        { sig: 'range', name: 'Запас хода · приборка' },
    ];
    first.forEach(key => {
        const row = obd.find(r => r.key === key);
        if (row) rows.push(row);
    });
    rows.push({ header: 'Сажевый фильтр · DDE' });
    const rest = obd.filter(row => first.indexOf(row.key) < 0);
    return rows.concat(channels, rest.length ? [{ header: 'Остальные параметры OBD-II' }].concat(rest) : []);
}

// Do not accept another DID's frame, a truncated value or an all-ones sentinel.
function sample(row, reply, now) {
    const r = { t: now };
    if (!reply) return Object.assign(r, { why: 'Нет ответа' });
    if (reply.length === 3 && reply[0] === 0x7F && reply[1] === 0x22 &&
        Number.isInteger(reply[2]) && reply[2] >= 0 && reply[2] <= 255)
        return Object.assign(r, { nrc: reply[2] });
    if (reply.length !== 3 + row.bytes || reply[0] !== 0x62 ||
        reply[1] !== (row.e.id >> 8) || reply[2] !== (row.e.id & 255))
        return Object.assign(r, { why: 'Формат ответа' });
    let raw = 0;
    for (let i = 3; i < reply.length; ++i) {
        const b = reply[i];
        if (!Number.isInteger(b) || b < 0 || b > 255) return Object.assign(r, { why: 'Формат ответа' });
        raw = raw * 256 + b;
    }
    if (raw === Math.pow(256, row.bytes) - 1) return Object.assign(r, { why: 'Нет значения' });
    return Object.assign(r, { ok: 1, n: raw * row.k + row.o });
}

// A single expiry for the dashboard, engine overview and detailed list.
function value(r, now) {
    return r && r.ok && Number.isFinite(r.n) && Number.isFinite(r.t) &&
        now >= r.t && now - r.t < 15000 ? r.n : null;
}

function due(r, now, period = 5000, retry = 15000) {
    if (!r) return true;
    // A rescan creates a new unit, allowing a fresh attempt at unsupported channels.
    if ([0x11, 0x12, 0x31, 0x33].indexOf(r.nrc) >= 0) return false;
    return now < r.t || now - r.t >= (r.ok ? period : retry);
}

function display(row, r, now, unitText) {
    if (!r) return { text: 'Ожидание', dim: true };
    if (r.nrc !== undefined) return { text: 'DDE · NRC ' + r.nrc.toString(16).toUpperCase(), dim: true };
    if (!r.ok) return { text: r.why, dim: true };
    if (value(r, now) === null) return { text: 'Устарело', dim: true };
    return { text: unitText(r.n, row.u, row.decimals) };
}

// D83BX7C0 rev 22.010, FlSys_dvolFlConsAvrg. One-second average.
// Deliberately separate from the OBD map, generic sweeps and trip calibration.
const fuelRow = {kind:'b57',key:'4456',bytes:2,k:0.05,o:0,e:{sid:0x22,id:0x4456}};
// Before a full scan, require a live, single-ECU identification. Never trust
// the saved scan or a generic address to authorize this manufacturer DID.
function fuelIdentity(reply) {
    const bytes = [0x62,0xf1,0x50,0x0f,0x1f,0xe8];
    return !!reply && reply.length === bytes.length && bytes.every((b,i) => reply[i] === b);
}
function fuelRate(u, now) {
    if (!matches(u) || u.silent) return {why:'Нет связи'};
    const r = u.b57 && u.b57[fuelRow.key];
    if (!r) return {why:'Ожидание'};
    if (r.nrc !== undefined) return {why:'Отказ DDE'};
    if (!r.ok) return {why:r.why || 'Нет данных'};
    const n = value(r, now);
    return n === null || now - r.t >= 3500 ? {why:'Устарело'} : {n};
}

// SAE J1979-DA, service 01. PID 70 is a compound response, so keep it
// out of the generic scalar decoder and the automatic Read All sweep.
const boostRow = {kind:'obd', key:'OBD 70', e:{sid:1, id:0x70}};
const directPids = {
    0x33:{key:'OBD 33',length:3,ttl:10000},
    0x70:{key:'OBD 70',length:12,ttl:3500},
    0x5e:{key:'OBD 5E',length:4,ttl:1500}
};
function direct(pid, reply) {
    if (!reply || !reply.length) return {why:'Нет ответа'};
    if (reply[0] === 0x7f) return {why:'Отказ DDE'};
    if (!directPids[pid] || reply.length !== directPids[pid].length ||
        reply[0] !== 0x41 || reply[1] !== pid) return {why:'Формат ответа'};
    for (let i=2; i<reply.length; i++) {
        if (!Number.isInteger(reply[i]) || reply[i] < 0 || reply[i] > 255) return {why:'Формат ответа'};
    }
    if (pid === 0x33) {
        return reply[2]===0 || reply[2]===255 ? {why:'Нет значения'} : {n:reply[2]};
    }
    if (pid === 0x5e) {
        const raw = reply[2]*256 + reply[3];
        return raw === 65535 ? {why:'Нет значения'} : {n:raw/20};
    }
    // Data A bit 1 enables BP_A_ACT at D,E. B,C are the commanded value.
    // Keep absolute kPa here. Only the overview combines the two readings.
    const mask = reply[2], status = reply[11] & 3;
    if (mask & 0xc0) return {why:'Формат ответа'};
    if (!(mask & 2)) return {why:'Нет канала A', unsupported:true};
    if ((mask & 4) && (status === 3 || status === 0)) return {why:'Сбой сигнала'};
    const raw = reply[5]*256 + reply[6];
    return raw === 0 || raw === 65535 ? {why:'Нет значения'} : {n:raw/32};
}

function reading(u, pid, now) {
    if (!matches(u) || u.silent) return {why:'Нет связи'};
    if (!u.obd || u.obd.indexOf(pid) < 0)
        return {why:!u.obd || (u.obdRetry && pid > u.obdBase) ? 'Проверка' : 'Нет поддержки'};
    const channel = directPids[pid];
    if (!channel) return {why:'Нет поддержки'};
    const r = u.res[channel.key];
    if (!r) return {why:'Ожидание',pending:true};
    if (r.direct && r.direct.unsupported) return r.direct;
    if (!(Number.isFinite(r.t) && now >= r.t && now - r.t < channel.ttl)) return {why:'Устарело'};
    return r.direct || {why:'Нет данных'};
}

// Signed gauge pressure in kPa. Never mix units, ECU profiles or scan sessions.
function relativeBoost(u, now) {
    const absolute = reading(u, 0x70, now);
    const ambient = reading(u, 0x33, now);
    if (absolute.why && !absolute.pending) return absolute;
    if (ambient.why) return {why:'Атм. · ' + ambient.why};
    if (absolute.why) return absolute;
    return {n:absolute.n - ambient.n};
}

module.exports = { matches, summary, sample, due, value, display, boostRow, direct, reading, relativeBoost, fuelRow, fuelRate, fuelIdentity };
