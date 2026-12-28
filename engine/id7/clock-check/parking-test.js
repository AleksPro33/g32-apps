'use strict';
const assert=require('assert');
const parking=require('./parking');
async function run(){
    let now=0;
    const h={};
    const signals={loadConfig:()=>({fields:{DataPowerTrain2:{},statusGearboxDrive:{}}}),
        watch:async(_,n,handlers)=>{Object.assign(h,handlers);return {available:true};}};
    const p=parking.monitor(signals,()=>{},()=>now,true);
    p.start();
    await Promise.resolve();
    function feed(t,stage,v){
        now=t;
        h.DataPowerTrain2({statusGearSelectionDrive:stage});
        h.statusCarSpeed2({speedVehicleCentreOfGravity:v});
        return p.status();
    }
    assert(!feed(0,'P',0).ready);
    assert(!feed(500,'P',0).ready);
    assert(feed(1001,'P',0).ready);
    assert.strictEqual(p.status().until,1801);
    assert(!feed(1010,'P',1).ready);
    assert(!feed(1020,'P',0).ready);
    assert(!feed(1500,'P',0).ready);
    assert(feed(2050,'P',0).ready);
    h.statusGearboxDrive({statusActualStageDrive:'D'});
    assert(!p.status().ready);
    assert(!feed(2100,'N',0).ready);
    assert(!feed(2200,'P',65535).ready);
    assert(!feed(2300,'P',0).ready);
    assert(!feed(2800,'P',0).ready);
    assert(feed(3400,'P',0).ready);
    now=4201;assert(!p.status().ready);
    p.stop();assert(!p.status().ready);
    console.log('ok: stable P/0, expiry, D, N, moving, invalid speed, stopped');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
