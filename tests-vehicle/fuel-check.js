'use strict';
const assert = require('assert');
const rows = [];
const check = require('../apps/live_data/fuel-check').create({
    info:s=>rows.push(JSON.parse(s.slice('fuel check '.length)))
});
const sample = {consumptionCombustionCurrentDigit:103,consumptionCombustionCurrentScale:101,
    combustionUnit:'CONSUMPTION_KM',extra:'do not log'};
check.feed('currentConsumption',sample,0);
check.feed('averageConsumption',sample,0);
check.feed('statusBordcomputerAverage',{consumptionAverage1BC1:104,statusUnitOfMeasurementConsumptionBC:'VERBRAUCH_IN_L_S_100KM'},0);
check.feed('statusCarSpeed2',{speedVehicleCentreOfGravity:3200},0);
check.feed('statusInjectionVolume',{injectionVolumeFuelEngine:65530},0);
check.feed('statusInjectionVolume',{injectionVolumeFuelEngine:4},1000);
check.tick(1000);
check.tick(1250);
assert.strictEqual(rows.length,1);
assert.deepStrictEqual(rows[0].current,{ageMs:1000,digit:103,scale:101,unit:'CONSUMPTION_KM'});
assert.strictEqual(rows[0].countsPerSec,10);
assert.strictEqual(rows[0].speed64.raw,3200);
assert.strictEqual(rows[0].bc1.raw,104);
assert(!JSON.stringify(rows).includes('do not log'));
check.feed('statusInjectionVolume',{injectionVolumeFuelEngine:65535},1800);
check.feed('currentConsumption',{consumptionCombustionCurrentDigit:65535,combustionUnit:'unexpected'},1900);
check.tick(2000);
assert.strictEqual(rows[1].countsPerSec,null);
assert.deepStrictEqual(rows[1].current,{ageMs:100,digit:null,scale:null,unit:null});
check.tick(5000);
assert.strictEqual(rows[2].current,null);
assert.strictEqual(rows[2].speed64,null);
assert.strictEqual(rows[2].average.digit,103);
for(let t=6000;t<90000;t+=1000) check.tick(t);
assert.strictEqual(rows.length,60);
assert.strictEqual(rows[59].bc1,null);
console.log('Hunter: raw fuel comparison, wrap, invalidation, age and 60-line limit OK');
