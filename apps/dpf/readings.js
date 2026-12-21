'use strict';

// Keep both clocks: a wall-clock correction must not make an old sample current,
// and sleep may suspend the monotonic counter on a head unit.
function time() {
    const t = process.hrtime();
    return { wall: Date.now(), mono: t[0] * 1000 + t[1] / 1e6 };
}
function age(reading, now) {
    if (!reading) return Infinity;
    const wall = now.wall - reading.at.wall, mono = now.mono - reading.at.mono;
    return wall >= 0 && mono >= 0 ? Math.max(wall, mono) : Infinity;
}
function positive(u, did, len) {
    if (!u || u.length !== len + 3 || u[0] !== 0x62 ||
        u[1] !== (did >> 8) || u[2] !== (did & 255)) return false;
    for (const byte of u) if (!Number.isInteger(byte) || byte < 0 || byte > 255) return false;
    return true;
}

function negativeCode(u) {
    if (!u || u.length !== 3 || u[0] !== 0x7F || u[1] !== 0x22 ||
        !Number.isInteger(u[2]) || u[2] < 0 || u[2] > 255) return null;
    return u[2];
}

// 44EB is shown to one decimal place. Two raw counts (0 and 1) can
// render as the formula's floor, leaving the measured pressure uncertain.
function atPressureFloor(value, offset) {
    return value.toFixed(1) === offset.toFixed(1);
}

module.exports = { time, age, positive, negativeCode, atPressureFloor };
