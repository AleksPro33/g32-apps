'use strict';

// EdiabasX SGBD: HSR_G11 / VDP_G11 / DSC_G11, RES_0x<DID>_D.
// The caller checks ECU variant, response SID and echoed DID. Payload starts
// AFTER 62 xx xx. Do not try another layout or reuse values on a mismatch.
const SIZE = { DB33: 11, DC05: 16, DC06: 8, D7A4: 28, DC75: 56, DBE4: 19, DC6D: 3, DC6E: 3 };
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
    case 'DBE4': {
        // DSC_G11: 5 signed speeds, 5 direction flags, 4 signal qualities.
        // All four corners belong to one response. Never fill gaps from another frame.
        const speedCounts = [0,1,2,3,4].map(i => payload.readInt16BE(i * 2));
        const speed = i => within(speedCounts[i] / 100, -320, 320);
        const wheelQuality = WHEELS.map(i => within(payload[15 + i], 0, 100));
        const direction = [0,1,2,3,4].map(i => within(payload[10 + i], 0, 2));
        const wheels = WHEELS.map(i => wheelQuality[i] > 50 ? speed(i) : null);
        const spread = wheels.every(Number.isFinite) ?
            Math.round((Math.max(...wheels) - Math.min(...wheels)) * 100) / 100 : null;
        return { wheels, wheelQuality, direction, reference: speed(4), speedCounts, spread };
    }
    case 'DC6D':
    case 'DC6E': {
        // Availability, NOT an intervention flag or the selected DSC mode.
        const asc = did === 'DC6D';
        const states = ['Недоступна','Доступна',asc ? 'Резерв' : null,'Допуск выше',asc ? 'Резерв +' : null];
        const name = asc ? 'asc' : 'fdr';
        return { [name+'State']: states[payload[0]] || null, [name+'Bytes']: Array.from(payload) };
    }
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
