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
assert.deepStrictEqual(rows[0].injection,[[-1000,65530],[0,4]]);
assert.strictEqual(rows[0].speed64.raw,3200);
assert.strictEqual(rows[0].bc1.raw,104);
assert(!JSON.stringify(rows).includes('do not log'));
check.feed('statusInjectionVolume',{injectionVolumeFuelEngine:65535},1800);
check.feed('currentConsumption',{consumptionCombustionCurrentDigit:65535,combustionUnit:'unexpected'},1900);
check.tick(2000);
assert.strictEqual(rows[1].countsPerSec,null);
assert.deepStrictEqual(rows[1].injection,[[-200,65535]]);
assert.deepStrictEqual(rows[1].current,{ageMs:100,digit:null,scale:null,unit:null});
check.tick(5000);
assert.strictEqual(rows[2].current,null);
assert.strictEqual(rows[2].speed64,null);
assert.strictEqual(rows[2].average.digit,103);
for(let t=6000;t<90000;t+=1000) check.tick(t);
assert.strictEqual(rows.length,60);
assert.strictEqual(rows[59].bc1,null);
console.log('Hunter: raw fuel comparison, wrap, invalidation, age and 60-line limit OK');
const F=require('../apps/live_data/fuel-check');
const [a,b,c]=F.interfaces;
const packets=[];
const probe=F.create({info:s=>packets.push(JSON.parse(s.slice(11)))});
const data={activeResetLogic:0,bcUnits:{consumption:'DEFAULT'},bcData:[
    {resetOption:'INDIVIDUAL',currentConsumption:0,consumptionAverage:65535,private:'skip'},
    {resetOption:4,currentConsumption:57,consumptionAverage:98}]};
assert.deepStrictEqual(F.decode(a,data),{active:0,unit:'DEFAULT',avgUnit:'DEFAULT',
    rows:[['INDIVIDUAL',0,null,null,null],[4,57,null,98,null]]});
const newer = {resetOption:'STARTOFDRIVING',consumptionCombustionCurrentDigit:15,
    consumptionCombustionCurrentScale:24,consumptionCombustionAverageDigit:72,
    consumptionCombustionAverageScale:36,consumptionElectricCurrentDigit:99};
assert.deepStrictEqual(F.decode(b,{bcData:[newer]}).rows[0],['STARTOFDRIVING',15,24,72,36]);
assert.strictEqual(F.decode(c,data).rows,null);
assert.strictEqual(F.decode(c,{bcData3:Array(6)}).rows,null);
assert.strictEqual(F.decode('unknown',data),null);
probe.options(a).onService('offline');
probe.options(b).onSubscription('bcDataAll','failed');
probe.feed('bcDataAll',data,100,a);
probe.feed('bcDataAll',{bcData3:[newer],bcUnits:{currentConsumptionCombustion:'CONSUMPTION_L_H',
    averageConsumptionCombustion:'CONSUMPTION_KM'}},200,c);
probe.feed('bcDataAll',{bcData:[]},300,b);
for(let i=0;i<70;i++)probe.feed('statusInjectionVolume',{injectionVolumeFuelEngine:i},300+i);
probe.tick(400);
const sample1=packets[0];
assert.strictEqual(sample1.bc.ResetLogic.n,1);
assert.strictEqual(sample1.bc.ResetLogic.service,'offline');
assert.strictEqual(sample1.bc.ResetLogic2.sub,'failed');
assert.deepStrictEqual(sample1.bc.ResetLogic2.data.rows,[]);
assert.strictEqual(sample1.bc.ResetLogic3.data.unit,'CONSUMPTION_L_H');
assert.strictEqual(sample1.bc.ResetLogic3.data.avgUnit,'CONSUMPTION_KM');
assert.strictEqual(sample1.bc.ResetLogic3.ageMs,200);
assert.strictEqual(sample1.injection.length,64);
assert.strictEqual(sample1.dropped,6);
assert(!JSON.stringify(sample1).includes('skip'));
probe.tick(8000);
assert.strictEqual(packets[1].bc.ResetLogic3.data,null);
assert.strictEqual(packets[1].bc.ResetLogic3.n,1);
assert.strictEqual(packets[1].dropped,0);
const flow=new (require('../apps/live_data/signals').Flow)();
flow.feed(0,100);flow.feed(400,1100);
assert.strictEqual(flow.rateAt(1100),400);
flow.feed(399,1200);
assert.strictEqual(flow.rateAt(1200),null);
console.log('Hunter: three BC layouts, units, periods, delivery, stale data and injection gaps OK');
