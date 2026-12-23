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
    trip:{row:1,resetOption:4,dateTimeReset:null,dateTimeTrip:null,speedAverage:null,tachoDigital:null},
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
const start={year:26,month:12,day:23,hour:0,minute:2,second:0};
const elapsed={day:1,hour:0,minute:0,second:12};
const drive={resetOption:'STARTOFDRIVING',dateTimeReset:start,dateTimeTrip:elapsed,
    speedAverage:0,counterDistance:120000};
const multi={bcUnits:{tachoDigital:'KILOMETERS'},activeResetLogic:1,
    bcData:[{resetOption:1,dateTimeReset:{year:72}},drive]};
assert.deepStrictEqual(F.decode(b,multi).trip,{row:1,resetOption:'STARTOFDRIVING',
    dateTimeReset:start,dateTimeTrip:elapsed,speedAverage:0,tachoDigital:'KILOMETERS'});
assert.strictEqual(F.decode(c,{bcData3:[drive]}).trip.counterDistance,120000);
assert.strictEqual(F.decode(b,{activeResetLogic:4,bcData:[{resetOption:1}]}).trip,null);
assert.strictEqual(F.decode(b,{bcData:[drive,{resetOption:4}]}).trip,null);
assert.strictEqual(F.decode(b,{bcData:Array(33)}).trip,null);
const invalid=F.decode(b,{bcData:[{resetOption:4,dateTimeTrip:{day:65535,hour:255,minute:60,second:255},speedAverage:65535}]}).trip;
assert.deepStrictEqual(invalid.dateTimeTrip,{day:null,hour:null,minute:null,second:null});
assert.strictEqual(invalid.speedAverage,null);
const k='de.bmw.infotainment.KombiIF', opts=probe.options(k);
opts.onService('online'); opts.onSubscription('statusBordcomputerTravelStart','ok');
probe.options(b).onSubscription('gwsz','failed');
probe.feed('bcDataAll',multi,8100,b);
probe.feed('gwsz',{drivenDistance:300000,unit:'KM',private:'skip'},8200,b);
probe.feed('gwsz',{drivenDistance:1,unit:1},8210,a);
probe.feed('statusBordcomputerTravelStart',{yearDepartureBC:2026,monthDepartureBC:12,dayDepartureBC:23,
    hourDepartureBC:0,minuteDepartureBC:2,private:'skip'},8300,k);
probe.feed('statusBordcomputerTravelData',{wayPassed:0,rideDurationHours:0,rideDurationMinutes:0},8300,k);
probe.feed('statusRangeTankStatus',{mileageKilometre:300000},8300,k);
probe.tick(9000);
const travel=packets[2].travel;
assert.deepStrictEqual(travel.gwsz,{service:'unknown',sub:'failed',n:1,ageMs:800,data:{drivenDistance:300000,unit:'KM'}});
assert.deepStrictEqual(travel.statusBordcomputerTravelStart,{service:'online',sub:'ok',n:1,ageMs:700,
    data:{year:2026,month:12,day:23,hour:0,minute:2}});
assert.strictEqual(travel.statusBordcomputerTravelData.data.wayPassed,0);
assert.strictEqual(travel.statusRangeTankStatus.data.mileageKilometre,300000);
assert(!JSON.stringify(packets[2]).includes('skip'));
probe.tick(15200);
assert.strictEqual(packets[3].travel.gwsz.data,null);
assert.strictEqual(packets[3].travel.statusBordcomputerTravelData.data.wayPassed,0);
assert.deepStrictEqual(probe.feed('statusBordcomputerTravelData',{rideDurationHours:4095,rideDurationMinutes:255,
    wayPassed:65535},15300,k),{rideDurationHours:null,rideDurationMinutes:null,wayPassed:null});
assert.deepStrictEqual(probe.feed('statusBordcomputerTravelStart',{yearDepartureBC:65535,monthDepartureBC:15,
    dayDepartureBC:255,hourDepartureBC:255,minuteDepartureBC:255},15300,k),{year:null,month:null,day:null,hour:null,minute:null});
assert.deepStrictEqual(check.feed('gwsz',{drivenDistance:0,unit:0,secret:1},91000,b),{drivenDistance:0,unit:0});
assert.deepStrictEqual(check.feed('gwsz',{drivenDistance:4294967295,unit:'other'},91001,b),{drivenDistance:null,unit:null});
console.log('Hunter: drive period, reset date, duration, distance, units, Kombi and independent expiry OK');
