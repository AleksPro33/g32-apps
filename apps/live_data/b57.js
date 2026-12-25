'use strict';

// Only the readouts already used on this DDE in apps/dpf/dde-profiles.js.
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

module.exports = { matches, summary, sample, due, value, display };
