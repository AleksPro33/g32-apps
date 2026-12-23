'use strict';

// EdiabasX SGBD: HSR_G11 / VDP_G11, RES_0x<DID>_D.
// The caller checks ECU variant, response SID and echoed DID. Payload starts
// AFTER 62 xx xx. Do not try another layout or reuse values on a mismatch.
const SIZE = { DB33: 11, DC05: 16, DC06: 8, D7A4: 28, DC75: 56 };
const WHEELS = [0, 1, 2, 3]; // VL, VR, HL, HR

// Deliberately wide display sanity limits, not BMW fault or service thresholds.
function within(value, low, high) {
    return value >= low && value <= high ? value : null;
}

function rearAngle(raw) {
    return within(raw * 2.747 / 1000 - 90, -15, 15);
}

function decode(did, payload) {
    if (typeof did !== 'string' || !Object.prototype.hasOwnProperty.call(SIZE, did)) {
        throw new Error('Неизвестный параметр шасси');
    }
    if (!Buffer.isBuffer(payload) || payload.length !== SIZE[did]) {
        throw new Error(did + ' · ожидалось байт: ' + SIZE[did]);
    }
    switch (did) {
    case 'DB33':
        // TAB_LENKWINKEL_ISTWERT_GUELTIGKEIT_NR applies only to actual.
        // Remaining six bytes are reference positions, not additional angles.
        return {
            actual: payload[2] === 1 ? rearAngle(payload.readUInt16BE(0)) : null,
            target: rearAngle(payload.readUInt16BE(3))
        };
    case 'DC05':
        // Signed offsets in metres, not road clearance. Combine with DC06
        // from the same observation before exposing any wheel to the display.
        return { height: WHEELS.map(i => within(payload.readFloatBE(i * 4) * 1000, -1000, 1000)) };
    case 'DC06': {
        // TAB_HOHENSTAND_SENSOR (not the calibration status table).
        const codes = WHEELS.map(i => payload.readInt16BE(i * 2));
        return {
            sensor: codes.map(code => code === 0 ? 'Исправен' :
                code === 1 || code === 255 ? 'Ошибка' : 'Неизвестно'),
            valid: codes.map(code => code === 0)
        };
    }
    case 'D7A4':
        // Twelve voltages followed by a single pressure and temperature.
        // A completely erased response must not appear as -0.01 °C.
        if (payload.every(b => b === 255)) return { pressure: null, temperature: null };
        return {
            pressure: within(payload.readInt16BE(24) / 1000, 0, 32),
            temperature: within(payload.readInt16BE(26) / 100, -100, 300)
        };
    case 'DC75': {
        // Six u16 values per corner, then two banks of four mode bytes.
        // Report only the first valve, never the pressure valve. A PWM
        // command has no current setpoint (TAB_VDC_VENTILE_VORGABE_ENDSTUFE).
        const milliAmps = offset => within(payload.readUInt16BE(offset), 0, 10000);
        const mode = i => payload[48 + i];
        return {
            mode: WHEELS.map(mode),
            current: WHEELS.map(i => mode(i) === 4 || mode(i) === 8 ? milliAmps(12 * i) : null),
            set: WHEELS.map(i => mode(i) === 4 ? milliAmps(12 * i + 2) : null)
        };
    }
    }
}

module.exports = decode;
