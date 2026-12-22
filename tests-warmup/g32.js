'use strict';
// Run in a separate Node process after a preview build. No live transport.
const assert = require('assert');
const load = name => require('../dist/warmup/source/javascript/' + name);
const live = load('live'), Car = load('kit/car'), Ready = load('ready');
const Moving = load('gearbox').Moving;
const config = require('../apps/warmup/app.json');
assert.strictEqual(config.version,'1.12.18');
assert(!config.settings.some(s => s.key === 'demo'));
const set = {warmOil:80,warmCoolant:80,warmGearbox:60};
const verdict = s => Ready.verdict(Ready.checks(s,set)).state;
const now = Date.now, interval = global.setInterval;
try {
    let ms = 100000;
    Date.now = () => ms;
    global.setInterval = () => ({unref(){}});
    for (const old of ['auto','on','off',undefined]) {
        const handlers = {};
        const signals = {watch(iface,id,callbacks) {
            Object.assign(handlers,callbacks);
            return Promise.resolve({available:false});
        }};
        const inputs = live({signals, spec:config, log:{info(){}}, settings:{get:()=>old}});
        const car = new Car(inputs.context,['rpm','temps','speed','torque']);
        const data = () => inputs.filter(car.data());
        ms+=6000;
        assert.strictEqual(car._wantDemo(),false);
        assert.strictEqual(verdict(data()),'none');
        const temp = raw => handlers.statusEngineTemperature({temperatureEngineOilDrive:raw,temperatureEngineDrive:138});
        temp(138);
        assert.strictEqual(data().oil,90);
        assert.strictEqual(verdict(data()),'none');
        assert.strictEqual(verdict(Object.assign(data(),{gearbox:75})),'ok');
        assert.strictEqual(verdict(Object.assign(data(),{gearbox:112})),'check');
        temp(255);
        assert.strictEqual(data().oil,null);
        assert.strictEqual(data().coolant,90);
        temp(138);
        handlers.statusActualValueTorque2({actualValueTorqueCrankshaft:2250});
        assert(data().torque>0);
        ms+=5000;
        assert.strictEqual(data().torque,null);
        ms+=15000;
        handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:4000});
        assert.strictEqual(data().rpm,1000);
        assert.strictEqual(data().oil,null);
        assert.strictEqual(data().coolant,null);
        temp(138);
        assert.strictEqual(data().oil,90);
    }
    const gb = new Moving(false);
    gb.put(60,ms); assert.strictEqual(gb.get(ms),null);
    gb.put(61,ms); assert.strictEqual(gb.get(ms),61);
    assert.strictEqual(gb.get(ms-1),null);
    assert.strictEqual(gb.get(ms+20000),null);
    gb.put(255,ms); assert.strictEqual(gb.get(ms),null);
    console.log('Warmup G32: old settings, missing, invalid, hot, expiry, recovery and gearbox OK');
} finally { Date.now=now; global.setInterval=interval; }
