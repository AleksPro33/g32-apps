'use strict';
// Start an actual kit getter, deliver a newer notification first, then resolve the getter.
const assert = require('assert'), fs = require('fs'), Module = require('module');
const read = fs.readFileSync, load = Module._load;
let event, complete;
const fake = {buildProxy: async () => ({init:async()=>{}, isAvailable:()=>true,
    subscribe:o=>{event=o.onReceive;}, getValue:()=>new Promise(r=>{complete=r;})})};
Module._load = function(key) { return key === 'someip' ? fake : load.apply(this, arguments); };
fs.readFileSync = function(file) {
    if (String(file).endsWith('vehicle_CDS.json')) return JSON.stringify({fields:{statusEngineTemperature:{getter:{id:27}}}});
    return read.apply(this, arguments);
};
const root = '../dist/warmup/source/javascript/';
const signals = require(root+'kit/signals'), live = require(root+'live')({signals});
const raw = n => ({temperatureEngineOilDrive:n+48,temperatureEngineDrive:138});
(async () => {
    const got = [];
    const sub = await live.context.signals.watch('de.bmw.infotainment.vehicle.CDS','1',{
        statusEngineTemperature:v=>got.push(live.filter({oil:v.temperatureEngineOilDrive-48}).oil)
    });
    event(raw(135)); complete(raw(90));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepStrictEqual(got,[135]);
    await sub.shutdown();
    console.log('Warmup CDS: 135 C retained after delayed 90 C getter');
})().catch(e=>{console.error(e);process.exitCode=1;});
