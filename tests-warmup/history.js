'use strict';
// Run after a Warm-Up preview build. No network, native modules or vehicle.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const background = require('../dist/warmup/source/javascript/background');
const { ColdStarts } = require('../dist/warmup/source/javascript/coldstarts');
const original = Date.now, interval = global.setInterval;

async function test() {
    let ms = Date.UTC(2026, 11, 25), tick;
    Date.now = () => ms;
    global.setInterval = fn => { tick = fn; return { unref() {} }; };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'warmup-history-'));
    const store = { drives: [{ at: ms - 90000, ch: { oil: { min: 55, max: 88 } } }],
        driveCsv: true, warmOil: 80, engine: 'diesel' };
    const settings = { get: k => store[k], set: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } };
    const h = {}, options = {};
    const signals = { watch(iface, id, fields, log, opts) {
        assert.strictEqual(opts.latestOnly, true);
        Object.assign(h, fields);
        options[iface.split('.').pop()] = opts;
        return Promise.resolve({});
    } };
    const { cs, drives, v } = await background({ signals, settings, log: console, dataDir }, () => 3000);
    const rpm = n => h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: 4 * n });
    const oil = n => h.statusEngineTemperature({ temperatureEngineOilDrive: n + 48, temperatureEngineDrive: n + 48 });
    const speed = n => h.statusCarSpeed2({ speedVehicleCentreOfGravity: n * 64 });
    const gear = n => drives.value('gearbox', n);
    rpm(1000); oil(90); gear(85); speed(60);
    h.statusActualValueTorque2({ actualValueTorqueCrankshaft: 2247 });
    h.statusRangeTankStatus({ mileageKilometre: 300000 });
    tick();
    assert.strictEqual(drives.cur.s.kwMax, 10);
    for (let i = 0; i < 60; i++) { ms += 1000; tick(); }
    assert.strictEqual(drives.cur.s.km, 0);
    assert.strictEqual(drives.cur.s.moving, 0);
    assert.strictEqual(v.speed, null);
    assert.strictEqual(v.rpm, null);
    assert.strictEqual(v.torque, null);
    assert.strictEqual(v.odo, null);
    assert.strictEqual(drives.last.gearbox, null);
    rpm(1000); speed(60); tick();
    assert.strictEqual(cs.stats().starts, 1);
    assert.strictEqual(drives.cur.s.moving, 0);
    for (let i = 0; i < 60; i++) { ms += 1000; rpm(1000); speed(60); tick(); }
    assert.strictEqual(drives.cur.s.km, 1);
    assert.strictEqual(drives.cur.s.moving, 60);
    for (let i = 0; i < 10; i++) { ms += 1000; rpm(1000); tick(); }
    assert.strictEqual(drives.cur.s.moving, 60);
    assert(fs.readFileSync(path.join(dataDir, 'drives.csv'), 'utf8').trim().endsWith(',,,'));
    oil(90); gear(85); rpm(0); ms += 3600000; rpm(800);
    assert.strictEqual(cs.stats().starts, 1);
    assert.deepStrictEqual(drives.cur.ch, {});
    oil(10);
    assert.strictEqual(cs.stats().cold, 1);
    assert.strictEqual(cs.stats().last[0].oil, 10);
    assert.deepStrictEqual(drives.cur.ch.oil, { min: 10, max: 10 });
    assert.strictEqual(drives.cur.ch.gearbox, undefined);
    const passive = n => h.basicDataSet({valueTemperatureTransmissionOil: n + 48});
    passive(20);
    assert.strictEqual(drives.cur.ch.gearbox, undefined);
    passive(21);
    assert.deepStrictEqual(drives.cur.ch.gearbox, {min: 21, max: 21});
    drives.dashboardActive = () => true;
    passive(40);
    assert.strictEqual(drives.cur.ch.gearbox.max, 21);
    assert.strictEqual(store.drives[2].ch.oil.min, 55);
    gear(50); gear(null);
    assert.strictEqual(drives.last.gearbox, null);
    h.statusEngineTemperature({ temperatureEngineOilDrive: 255, temperatureEngineDrive: 255 });
    rpm(4100);
    assert.strictEqual(cs.stats().revved, 0);
    assert.strictEqual(drives.last.coolant, null);
    speed(60); options.Vehicle2.onService('offline');
    assert.strictEqual(v.speed, null);
    options.CDS.onService('offline'); ms += 60000; tick(); rpm(850);
    assert.strictEqual(cs.stats().starts, 2);
    assert.strictEqual(drives.drives().length, 3);
    oil(32); speed(50); ms -= 3600000; tick(); rpm(4100);
    assert.strictEqual(cs.stats().revved, 0);
    assert.strictEqual(drives.last.oil, null);
    assert.strictEqual(v.speed, null);
    const other = new ColdStarts({ settings, limit: () => 3000 });
    other.oil(20); ms += 20000; other.rpm(850);
    assert.strictEqual(other.stats().starts, 2);
    other.oil(42); ms += 20000; other.rpm(4100);
    assert.strictEqual(other.stats().starts, 3);
    assert.strictEqual(other.stats().revved, 0);
    console.log('Warmup history: fresh samples, gaps, resets, CSV, previous drives and cold starts OK');
}
test().then(() => { Date.now = original; global.setInterval = interval; }, e => {
    Date.now = original; global.setInterval = interval; console.error(e); process.exitCode = 1;
});
