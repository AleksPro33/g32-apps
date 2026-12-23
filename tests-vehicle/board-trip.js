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
const counter=(v,unit='KM',period='STARTOFDRIVING',when=t)=>({
    counterDistance:{t:when,v},unitDistance:{t,v:unit},resetOption:{t,v:period}
});
for (const raw of [1116,11160,111600]) assert.strictEqual(B.finer(t,111,[counter(raw)]),111.6);
assert.strictEqual(B.finer(t,112,[counter(1116,0,4)]),111.6);
assert.strictEqual(B.finer(t,111,[{},counter(1110)]),111);
assert.strictEqual(B.finer(t,111,[counter(1116),counter(1117)]),null);
assert.strictEqual(B.finer(t,111,[counter(1116),counter(111600)]),111.6);
assert.strictEqual(B.finer(t,0,[counter(4)]),null);
for (const c of [counter(111),counter(2948780),counter(1116,'MLS'),counter(1116,1),
    counter(1116,0,1),counter(1116,0,4,t-8000),counter(1116,0,4,t+1),
    counter(null),counter(4294967295),counter('1116'),{},counter(0)]) {
    assert.strictEqual(B.finer(t,111,[c]),null);
}
// Replay the four usable samples from G32. ResetLogic2, not the counter,
// identifies the active period. No cross-service substitution for v3.
const actual=B.decode(Object.assign({},packet,{activeResetLogic:4}));
const travelAt=km=>({[B.startKey]:{v:start,t},[B.dataKey]:{v:Object.assign({},travel,{wayPassed:km}),t}});
for (const [raw,whole] of [[1413,141],[1415,142],[1417,142],[1419,142]]) {
    const c=counter(raw,'KM',null);
    const out=B.snapshot(t,{v:actual,t},travelAt(whole),92,[c,{}]);
    assert.strictEqual(out.precise,true);
    assert.strictEqual(out.km,raw/10);
    assert.strictEqual(out.litres,out.km*9.9/100);
    assert.strictEqual(B.snapshot(t,{v:B.decode(packet),t},travelAt(whole),92,[c]).precise,false);
    assert.strictEqual(B.finer(t,whole,[{},c],true),null);
    assert.strictEqual(B.finer(t,whole,[counter(raw,'KM','REFUEL')],true),null);
    assert.strictEqual(B.finer(t,whole,[counter(raw,'MLS',null)],true),null);
    assert.strictEqual(B.finer(t,whole,[counter(raw,'KM',null,t-8000)],true),null);
}
assert.strictEqual(B.finer(t,142,[counter(1413,'KM',null)],true),null);
assert.strictEqual(B.finer(t,142,[counter(1417,'KM','DEFAULT')],true),141.7);
assert.strictEqual(B.finer(t,142,[counter(14170,'KM',null)],true),null);
assert.strictEqual(B.finer(t,142,[counter(2949150,'KM',null)],true),null);
const conflict=travelAt(142); conflict[B.dataKey].v.rideDurationMinutes=25;
assert.strictEqual(B.snapshot(t,{v:actual,t},conflict,92,[counter(1417,'KM',null)]).km,null);
async function run(){
    const pending=[];
    const board=B.create({watch:(i,n,h,l,o)=>new Promise(resolve=>{
        const w={receive:h.bcDataAll,h,opts:o};
        w.ready=()=>resolve({shutdown:()=>{w.closed=true;}});
        pending.push(w);
    })},console);
    board.sync(true);board.sync(true);board.sync(false);board.sync(true);
    assert.strictEqual(pending.length,6);
    pending.forEach(w=>w.ready());
    await new Promise(resolve=>setImmediate(resolve));
    assert(pending.slice(0,3).every(w=>w.closed) && pending.slice(3).every(w=>!w.closed));
    const last={[B.startKey]:{t:Date.now(),v:start},[B.dataKey]:{t:Date.now(),v:travel}};
    const read=()=>board.read(Date.now(),last,92);
    pending[0].receive(packet);assert.strictEqual(read().avg,null);
    pending[3].receive(packet);assert.strictEqual(read().avg,9.9);
    pending[3].receive(Object.assign({},packet,{activeResetLogic:'STARTOFDRIVING'}));
    const h=pending[4].h;
    h.unitDistance('KM'); h.counterDistance(904);
    assert.strictEqual(read().km,90.4);
    h.resetOption('REFUEL'); h.counterDistance(904); h.resetOption(null);
    assert.strictEqual(read().km,90);
    pending[4].opts.onService('offline');
    pending[3].receive(packet);
    const send=w=>{w.h.counterDistance(904);w.h.unitDistance(0);w.h.resetOption(4);};
    send(pending[1]);assert.strictEqual(read().km,90);
    send(pending[4]);assert.strictEqual(read().km,90.4);
    pending[4].h.resetOption(2);pending[4].h.resetOption(4);
    assert.strictEqual(read().km,90);
    send(pending[4]);pending[4].opts.onService('offline');
    assert.strictEqual(read().km,90);
    send(pending[5]);assert.strictEqual(read().km,90.4);
    pending[3].receive({bcUnits:units,bcData:[Object.assign({},drive,{
        dateTimeReset:Object.assign({},drive.dateTimeReset,{second:41})})]});
    assert.strictEqual(read().km,90);
    pending[3].opts.onService('offline');assert.strictEqual(read().avg,null);
    board.sync(false);assert(pending.every(w=>w.closed));
    pending[3].receive(packet);assert.strictEqual(read().avg,null);
    console.log('BMW board trip: matching, rollover, expiry, isolates, price and subscription lifetime OK');
}
run().catch(e=>{console.error(e);process.exit(1);});
