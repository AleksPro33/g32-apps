'use strict';

// Synthetic bodies only. No diagnostic transport or vehicle is needed.
const assert = require('assert');
const decode = require('../apps/g32_chassis/decode');
const hex = text => Buffer.from(text.replace(/ /g, ''), 'hex');
const near = (value, wanted) => assert(Number.isFinite(value) && Math.abs(value - wanted) < 1e-8);

for (const did of ['dc05', '0xDB33', 'FFFF', 'constructor', null, ['DB33']]) {
    assert.throws(() => decode(did, Buffer.alloc(11)), /Неизвестный/);
}
const sizes = { DC05: 16, DC06: 8, D7A4: 28, DC75: 56, DB33: 11, DBE4:19, DC6D:3, DC6E:3 };
for (const did of Object.keys(sizes)) {
    const n = sizes[did];
    for (const bad of [null, new Uint8Array(n), Buffer.alloc(n - 1), Buffer.alloc(n + 1),
        Buffer.concat([hex('62' + did), Buffer.alloc(n)])]) {
        assert.throws(() => decode(did, bad), /байт/);
    }
}

const rear = hex('8000 01 8100 FFFF 1111 ABCD');
near(decode('DB33', rear).actual, 0.013696); // raw 32768
near(decode('DB33', rear).target, 0.716928); // raw 33024
for (const quality of [0, 6, 8, 255]) {
    rear[2] = quality;
    assert.strictEqual(decode('DB33', rear).actual, null);
    near(decode('DB33', rear).target, 0.716928);
}
assert.deepStrictEqual(decode('DB33', hex('FFFF 01 0000 0000 0000 0000')), { actual: null, target: null });
near(decode('DB33', hex('7F00 01 8000 0000 0000 0000')).actual, -0.689536);

assert.deepStrictEqual(decode('DC05', hex('3D800000 BD000000 00000000 3E000000')),
    { height: [62.5, -31.25, 0, 125] });
assert.deepStrictEqual(decode('DC05', hex('7FC00000 FF800000 40000000 BD800000')),
    { height: [null, null, null, -62.5] });
assert.deepStrictEqual(decode('DC06', hex('0000 0001 00FF 0100')), {
    sensor: ['Исправен', 'Ошибка', 'Ошибка', 'Неизвестно'],
    valid: [true, false, false, false]
});

const ehc = Buffer.alloc(28, 0x11);
ehc.writeInt16BE(12345, 24);
ehc.writeInt16BE(-1275, 26);
assert.deepStrictEqual(decode('D7A4', ehc), { pressure: 12.345, temperature: -12.75 });
ehc.writeInt16BE(-32768, 24);
assert.deepStrictEqual(decode('D7A4', ehc), { pressure: null, temperature: -12.75 });
assert.deepStrictEqual(decode('D7A4', Buffer.alloc(28, 255)), { pressure: null, temperature: null });

const valves = hex('0000 0100 1234 3456 7890 ABCD 0001 0101 1234 3456 7890 ABCD ' +
    '0002 0102 1234 3456 7890 ABCD 0003 0103 1234 3456 7890 ABCD 04040404 FFFFFFFF');
assert.deepStrictEqual(decode('DC75', valves), { mode: [4,4,4,4], current: [0, 1, 2, 3], set: [256, 257, 258, 259] });
valves[48] = 8; // PWM
valves[49] = 128; // invalid
valves[50] = 2; // initialising
valves.writeUInt16BE(65535, 36);
assert.deepStrictEqual(decode('DC75', valves), { mode: [8,128,2,4], current: [0, null, null, null], set: [null, null, null, 259] });
console.log('OK · DB33, DC05, DC06, D7A4, DC75 · synthetic payloads and invalid frames');
