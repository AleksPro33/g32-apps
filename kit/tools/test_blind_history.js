'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../../apps/dtc_scanner/blind-history');
const row = (at, side, level, partial) => ({ at, side, level, partial });

const h = create(null);
h.sample(1, 0, 10);
h.sample(2, 1, 11);
h.sample(4, 1, 12);
h.sample(1, 3, 13);
h.sample(1, 2, 14);
assert.deepStrictEqual(h.rows, [row(11, 'right', 3, false), row(10, 'left', 4, true)]);
h.sample(0, 3, 15);
h.sample(2, 0, 16);
assert.deepStrictEqual(h.rows[0], row(16, 'left', 2, false));
h.gap();
h.sample(4, 1, 17);
assert.deepStrictEqual(h.rows.filter(r => r.side === 'left')[0], row(17, 'left', 4, true));
assert.deepStrictEqual(h.rows.filter(r => r.side === 'right')[0], row(17, 'right', 1, true));
h.flush();
assert.strictEqual(h.error, null);

for (const invalid of [13, 255, -1, 5, 1.5, '0', '1', false, null, undefined, NaN]) {
    const s = create(null);
    s.sample(0, 0, 0);
    s.sample(invalid, 1, 1);
    s.sample(2, 4, 2);
    s.sample(3, invalid, 3);
    s.sample(2, 1, 4);
    assert.deepStrictEqual(s.rows, [
        row(4, 'right', 1, true), row(2, 'left', 3, true), row(1, 'right', 4, false)
    ]);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dtc-blind-'));
const file = path.join(dir, 'blind_history.json');
try {
    const s = create(dir);
    s.sample(0, 0, 0);
    s.flush();
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    for (let i = 1; i <= 105; i++) {
        s.sample(1, 1, i * 2);
        s.sample(0, 0, i * 2 + 1);
    }
    for (let i = 1; i <= 110; i++) {
        s.sample(1, 0, 300 + i * 2);
        s.sample(0, 0, 301 + i * 2);
    }
    assert.strictEqual(s.rows.length, 200);
    assert.deepStrictEqual(s.rows[99], row(322, 'left', 1, false));
    assert.deepStrictEqual(s.rows[100], row(210, 'right', 1, false));
    assert.deepStrictEqual(s.rows[199], row(12, 'right', 1, false));
    s.flush();
    assert.strictEqual(s.error, null);
    const t = create(dir);
    assert.deepStrictEqual(t.rows, s.rows);
    t.sample(1, 0, 600);
    t.flush();
    assert.deepStrictEqual(create(dir).rows[0], row(600, 'left', 1, true));

    // Simulate an atomic rename failing, then retry with no additional sample.
    const rename = fs.renameSync;
    try {
        fs.renameSync = () => { throw new Error('test rename failure'); };
        t.sample(1, 0, 601);
        t.flush();
        assert.strictEqual(t.error, null); // unchanged: no attempt to write
        t.sample(4, 0, 602);
        t.flush();
        assert.ok(t.error);
        assert.strictEqual(create(dir).rows[0].level, 1);
        assert.deepStrictEqual(fs.readdirSync(dir), ['blind_history.json']);
    } finally { fs.renameSync = rename; }
    t.flush();
    assert.strictEqual(t.error, null);
    assert.deepStrictEqual(create(dir).rows[0], row(600, 'left', 4, true));

    for (const bad of ['{', '{}', '{"version":2,"rows":[]}',
        JSON.stringify({ version: 1, rows: [row(1, 'left', 255, false)] })]) {
        fs.writeFileSync(file, bad);
        const u = create(dir);
        assert.ok(u.error);
        u.sample(0, 0, 1);
        u.sample(1, 0, 2);
        u.flush();
        assert.deepStrictEqual(u.rows, [row(2, 'left', 1, false)]);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), bad);
    }
    t.sample(0, 1, 603);
    t.flush();
    assert.ok(t.error); // archive was damaged externally after t loaded it
    assert.ok(create(dir).error);
} finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
}
console.log('Blind indicator history OK');
