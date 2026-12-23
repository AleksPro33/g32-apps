'use strict';
const assert=require('assert');
const B=require('../apps/live_data/board-trip');
const units={consumption:'CONSUMPTION_KM',tachoDigital:'KILOMETERS'};
const drive={resetOption:4,dateTimeReset:{year:26,month:12,day:23,hour:7,minute:50,second:26},
    dateTimeTrip:{day:0,hour:1,minute:49,second:16},speedAverage:512,consumptionCombustionAverageDigit:99};
const packet={bcUnits:units,bcData:[{resetOption:1,consumptionCombustionAverageDigit:11},drive]};
const start={yearDepartureBC:2026,monthDepartureBC:12,dayDepartureBC:23,hourDepartureBC:7,minuteDepartureBC:50};
const travel={rideDurationHours:1,rideDurationMinutes:49,wayPassed:90};
const t=30000;
function check(row,fields,date,price,at,u) {
    const v=B.decode({bcUnits:u||units,bcData:[Object.assign({},drive,row)]});
    return B.snapshot(at || t,{v,t},{
        [B.startKey]:{v:Object.assign({},start,date),t:t-4000},
        [B.dataKey]:{v:Object.assign({},travel,fields),t:t-4000}
    },price===undefined ? 92 : price);
}
const ok=check();
assert.strictEqual(ok.start,'23.12.2026  07:50:26');
assert.strictEqual(ok.duration,'01:49:16');
assert.strictEqual(ok.km,90);
assert.strictEqual(ok.speed,51.2);
assert.strictEqual(ok.avg,9.9);
assert.strictEqual(ok.litres.toFixed(2),'8.91');
assert.strictEqual(ok.cost.toFixed(0),'820');
assert.strictEqual(check(null,null,null,0).cost,null);
assert.strictEqual(check(null,{wayPassed:0}).km,0);
assert.strictEqual(check(null,{wayPassed:0}).litres,null);
assert.strictEqual(check({consumptionCombustionAverageDigit:0}).litres,0);
assert.strictEqual(check({speedAverage:65535}).speed,null);
assert.strictEqual(check({consumptionCombustionAverageDigit:999}).cost,null);
assert.strictEqual(check(null,{wayPassed:65535}).km,null);
assert.strictEqual(check(null,null,null,92,t,{consumption:'DEFAULT',tachoDigital:'MILES'}).cost,null);
for (const x of [check(null,null,{dayDepartureBC:22}),check(null,null,{minuteDepartureBC:51}),
    check(null,{rideDurationMinutes:4}),check(null,{rideDurationMinutes:48})]) {
    assert(x.conflict);
    assert.strictEqual(x.km,null);
    assert.strictEqual(x.litres,null);
    assert.strictEqual(x.duration,'01:49:16');
}
assert.strictEqual(check({dateTimeTrip:{day:0,hour:1,minute:49,second:2}},{rideDurationMinutes:48}).km,90);
assert.strictEqual(check({dateTimeTrip:{day:1,hour:1,minute:49,second:0}},{rideDurationHours:25}).duration,'25:49:00');
assert.strictEqual(check(null,null,{monthDepartureBC:15}).km,null);
assert.strictEqual(check(null,null,null,92,t+8000).clusterOnly,true);
assert.strictEqual(check(null,null,null,92,t+11000).km,null);
assert.strictEqual(check(null,null,null,92,t-5000).duration,null);
assert.strictEqual(B.decode({bcData:[drive,drive]}),null);
assert.strictEqual(B.decode({activeResetLogic:4,bcData:[{resetOption:'REFUEL'}]}),null);
assert.strictEqual(B.decode(packet).avg,9.9);
async function run(){
    const pending=[];
    const board=B.create({watch:(i,n,h,l,o)=>new Promise(resolve=>{
        const w={receive:h.bcDataAll,opts:o};
        w.ready=()=>resolve({shutdown:()=>{w.closed=true;}});
        pending.push(w);
    })},console);
    board.sync(true);board.sync(true);board.sync(false);board.sync(true);
    assert.strictEqual(pending.length,2);
    pending.forEach(w=>w.ready());
    await new Promise(resolve=>setImmediate(resolve));
    assert(pending[0].closed && !pending[1].closed);
    const read=()=>board.read(Date.now(),{},92);
    pending[0].receive(packet);assert.strictEqual(read().avg,null);
    pending[1].receive(packet);assert.strictEqual(read().avg,9.9);
    pending[1].opts.onService('offline');assert.strictEqual(read().avg,null);
    board.sync(false);assert(pending[1].closed);
    pending[1].receive(packet);assert.strictEqual(read().avg,null);
    console.log('BMW board trip: matching, rollover, expiry, isolates, price and subscription lifetime OK');
}
run().catch(e=>{console.error(e);process.exit(1);});
