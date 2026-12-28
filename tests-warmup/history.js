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
    // Migration from 1.12.20. The last minute checkpoint can be quite
    // old when the updater restarts the UI. No actual user data here.
    const boot = () => background({ signals, settings, log: console, dataDir }, () => 3000);
    const start = Date.UTC(2026, 9, 1, 10);
    function legacy(duration, gap) {
        store.drives = [{ at:start, live:true, ms:duration, ch:{oil:{min:10,max:75},gearbox:{min:65,max:75}},
            oil0:10, s:{ km:3.2, moving:192, vAvg:60, vMax:90, kwMax:40, warm:null, brakes:0 } }];
        store.coldStarts = { starts:7, cold:3, revved:1,
            last:[{at:start-2, oil:10, counted:true, revved:false, cold:true}] };
        ms = start + duration + gap;
    }
    legacy(240210, 79000);
    let b = await boot();
    h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: 65535 });
    assert.strictEqual(b.drives.cur, null);
    rpm(900); tick();
    assert.strictEqual(b.drives.drives().length, 1);
    assert.strictEqual(b.cs.stats().starts, 7);
    assert.strictEqual(b.drives.cur.ms, 240210);
    assert.strictEqual(b.drives.cur.s.km, 3.2);
    assert.strictEqual(b.drives.cur.s.vAvg, 60);
    assert.strictEqual(b.drives.cur.s.moving, 192);
    assert(!Number.isFinite(b.drives.last.gearbox) && !Number.isFinite(b.drives.last.oil));
    assert.strictEqual(b.cs.oilC, null);
    rpm(4200);
    assert.strictEqual(b.cs.stats().revved, 1);
    speed(60); tick();
    for (let i=0; i<60; i++) { ms+=1000; speed(60); rpm(900); tick(); }
    assert.strictEqual(b.drives.cur.ms, 300210);
    assert.strictEqual(b.drives.cur.s.km, 4.2);
    assert.strictEqual(b.drives.cur.s.moving, 252);
    assert.strictEqual(b.drives.cur.s.vAvg, 60);
    const checkpointKm = store.drives[0].s.km;
    ms += 45000;
    b = await boot();
    oil(82); rpm(800); tick();
    assert.strictEqual(b.cs.stats().starts, 7);
    assert.strictEqual(b.drives.cur.s.km, checkpointKm);
    assert.strictEqual(b.drives.cur.ms, 300210);
    assert.strictEqual(b.drives.cur.s.warm, 300);
    assert.strictEqual(b.drives.cur.ch.oil.max, 82);
    assert.strictEqual(b.drives.drives().length, 1);
    rpm(0); ms += 10000;
    b = await boot();
    rpm(810);
    assert.strictEqual(b.cs.stats().starts, 7);
    assert.strictEqual(b.drives.drives().length, 1);
    rpm(0); ms += 30000;
    b = await boot();
    rpm(850); oil(22);
    assert.strictEqual(b.cs.stats().starts, 8);
    assert.strictEqual(b.drives.drives().length, 2);
    assert.strictEqual(b.drives.cur.ch.gearbox, undefined);
    legacy(130000, 15000);
    b = await boot();
    rpm(0); ms += 15000; rpm(850); oil(22);
    assert.strictEqual(b.drives.drives().length, 2);
    for (const pair of [[130000, 31000], [240210, 91000], [240210, -1000]]) {
        legacy(pair[0],pair[1]);
        b = await boot(); rpm(850); oil(25);
        assert.strictEqual(b.cs.stats().starts, 8);
        assert.strictEqual(b.drives.drives().length, 2);
    }
    legacy(240210, 15000);
    const read = fs.readFileSync;
    try {
        fs.readFileSync = function(file) {
            return file === '/proc/uptime' ? '5.01 4.00' : read.apply(this, arguments);
        };
        b = await boot(); rpm(850); oil(25);
        assert.strictEqual(b.cs.stats().starts, 8);
        assert.strictEqual(b.drives.drives().length, 2);
    } finally { fs.readFileSync = read; }
    console.log('Warmup restart: 1.12.20 migration, .21 resume, distance and time, no cached readings, stop and reboot OK');
    console.log('Warmup history: fresh samples, gaps, resets, CSV, previous drives and cold starts OK');
}
test().then(() => { Date.now = original; global.setInterval = interval; }, e => {
    Date.now = original; global.setInterval = interval; console.error(e); process.exitCode = 1;
});
