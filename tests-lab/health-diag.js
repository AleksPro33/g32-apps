'use strict';
// Exercise the staged kit's readonly transport, including its busy retry path.
const assert=require('assert'),eq=assert.strictEqual;
const diag=require('../dist/g32_lab/source/javascript/health-diag');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const expect={0x44BE:[6,126],0x44BD:[7,59],0x44BF:[0,6,224,120],0x4B2F:[0,8,205,232],0x467E:[0,0,0,0],0x44BB:[5],0x6000:[111]};
const vehicle='de.bmw.infrastructure.VehicleCondition';
const tasu='com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const power='de.bmw.infotainment.lifecycle.lifecycle.Lifecycle';
const instance='SystemFunctionsInternalTasuInst1';
const proxies=require('../dist/g32_lab/source/manifest.json').proxies;
assert.deepStrictEqual(proxies[tasu],{instances:instance,methods:['sendTasuRequest'],broadcasts:['sendTasuResponse']});
eq(proxies[vehicle].instances,'1');
eq(proxies[vehicle].attributes.VehicleCondition,'s');
eq(proxies[vehicle].attributes.vehicleConditionNoCrc,'s');
eq(proxies[power].instances,'Front');eq(proxies[power].attributes.powerStateDetailed,'rs');
function bench(mode){
    const reads=[],closed=[],results=[];
    let active=true,receive,command,condition,service;
    const shutdown=key=>()=>closed.push(key);
    const signals={
        hasNative:()=>mode!=='nonative',
        async watch(iface,id,handlers,log,opts){
            if(iface===vehicle){
                condition=k=>handlers.vehicleConditionNoCrc({statusConditionVehicle:k});
                service=opts.onService;
                if(mode==='late')service('offline');
                if(mode!=='missing')condition(mode==='parked'?3:7);
            }else if(iface===power)handlers.powerStateDetailed({powerStateDetailed:mode==='sleep'?9:99});
            return {shutdown:shutdown(iface)};
        },
        async proxy(iface,id){
            eq(iface,tasu);eq(id,instance);
            return {shutdown:shutdown('tasu'),callMethod(name,params){
                eq(name,'sendTasuRequest');eq(params.serviceID,0x22);
                const ecu=params.targetAddress,did=params.udsData.readUInt16BE(0);
                assert(ecu===18||ecu===24);
                reads.push([ecu,did]);
                if(mode==='busy')return 'BUSY';
                if(mode==='stale')return 'NO_ERROR';
                const variants=ecu===18?[15,31,232,0]:[15,37,208];
                if(mode.startsWith('b1')&&ecu===24)variants[1]=33;
                if(mode==='b1suffix'&&ecu===24)variants.push(0);
                if(mode==='other')variants[1]=0;
                let data=did===0xf150?variants:expect[did];
                if(did===0xda12)data=mode==='b1short'?[119]:[0,119];
                if(mode==='active'&&did===0x467e)data=[0,0,0,2];
                if(mode==='bad'&&did===0x44be)data=[1];
                if(mode==='bad'&&did===0x44bb)data=[255];
                if(mode==='bad'&&did===0x6000)data=[201];
                if(mode==='bad'&&did===0x44bd)data=[0,0];
                const reply=mode==='bad'&&did===0x44bf?[127,34,49]:[98,did>>8,did&255].concat(data);
                receive([0,0,0,0,0,0,ecu,0,0].concat(reply));
                if(mode==='lose')service('offline');
                if(mode==='stop')condition(3);
                return 'NO_ERROR';
            }};
        },
        on(p,k,fn){eq(k,'sendTasuResponse');receive=fn;},
        onAvailable(p,fn){fn(true);},
        call(p,k,params,t){
            command=()=>p.callMethod(k,params,t);
            if(mode==='hide')active=false;
            return command();
        }
    };
    const api=diag.create({signals,log:{info(){},warn(){}},settings:{get:()=>mode==='demo'?'on':'off'}},()=>active,r=>results.push(r));
    return {api,signals,reads,closed,results,start:()=>api.start(),late:()=>receive([0,0,0,0,0,0,18,0,0,98,241,80,15,31,232])};
}
async function run(mode){
    const b=bench(mode);
    eq(b.reads.length,0);eq(b.api.busy(),false);eq(b.start(),true);
    if(b.api.busy())eq(b.start(),false);
    for(let i=0;i<200&&b.api.busy();i++)await wait(25);
    await wait(5);
    eq(b.api.busy(),false);
    if(mode!=='nonative')eq(b.closed.length,3);
    if(mode==='hide'){eq(b.results.length,0);eq(b.reads.length,0);return;}
    eq(b.results.length,1);
    const r=b.results[0],v=r.values;
    if(['nonative','missing','sleep','parked','stop','lose','late'].includes(mode)){
        eq(b.reads.length,['stop','lose'].includes(mode)?1:0);eq(r.dde,'offline');assert.deepStrictEqual(v,{});return;
    }
    if(mode==='busy'){eq(r.dde,'error');eq(b.reads.length,1);return;}
    if(mode==='other'){eq(r.dde,'unknown');eq(r.egs,'unknown');eq(b.reads.length,2);assert.deepStrictEqual(v,{});return;}
    assert.deepStrictEqual(b.reads,[[18,0xf150],[18,0x44be],[18,0x44bd],[18,0x44bf],[18,0x4b2f],[18,0x467e],[18,0x44bb],[24,0xf150],[24,0x6000]]);
    if(mode==='bad'){
        eq(r.dde,'partial');eq(r.egs,'error');eq(v.ash,0);
        assert.deepStrictEqual(Object.keys(v).sort(),['ash','average']);return;
    }
    eq(r.dde,'ok');eq(r.egs,'ok');eq(v.atf,71);eq(v.regen,mode==='active'?2:1);
    eq(v.soot,1662*0.01525902);eq(v.ash,1851*0.01525902);
    eq(v.since,0x06e078*0.001);eq(v.average,0x08cde8*0.001);
}
async function test(){
    for(const mode of ['b1','b1short','b1suffix','b1auto']){
        const b=bench(mode);
        assert(b.api.start({dde:false,egs:true,compareB1:mode!=='b1auto'}));
        while(b.api.busy())await wait(25);
        const r=b.results[0];
        assert.deepStrictEqual(r.values,{});
        if(mode==='b1suffix'||mode==='b1auto'){
            assert.deepStrictEqual(b.reads,[[24,0xf150]]);
            eq(r.egs,mode==='b1auto'?'manual':'error');
        }else{
            assert.deepStrictEqual(b.reads,[[24,0xf150],[24,0xda12]]);
            eq(r.egs,'compare');
            if(mode==='b1short')assert(r.b1.error&&!r.b1.oil);
            else eq(r.b1.oil,71);
        }
    }
    const verify=bench('b1'),saved=[];
    const check=require('../dist/g32_lab/source/javascript/poll').create(
        {signals:verify.signals,log:{info(){},warn(){}}},{recording:()=>true,
            diagnostic:r=>saved.push(r)},()=>true,()=>{});
    check.press(false,false);while(check.busy())await wait(25);
    eq(check.state.b1.oil,71);eq(saved.length,1);
    assert(!saved[0].b1&&!('atf' in saved[0].values));
    check.cancel();assert(!check.state.b1);
    console.log('GSZFB1 Lab: manual DA12, no automatic polling or archive, bad length and F150 suffix rejected.');
    const car=bench('normal'),results=[];
    let ms=0,visible=true;
    const auto=require('../dist/g32_lab/source/javascript/poll').create(
        {signals:car.signals,log:{info(){},warn(){}}},{recording:()=>true,health:()=>({age:{atf:3000}}),
            diagnostic:r=>results.push(r)},()=>visible,()=>{},()=>ms,undefined,()=>false);
    auto.press(false,true);
    while(auto.busy())await wait(25);
    eq(car.reads.length,9);eq(results[0].auto,true);
    ms=60000;auto.tick();while(auto.busy())await wait(25);
    eq(car.reads.length,16);eq(results[1].egs,undefined);
    visible=false;ms+=60000;auto.tick();eq(car.reads.length,16);assert(!auto.state.auto);
    eq(bench('demo').start(),false);
    const e=bench('normal');
    assert(!e.api.start({dde:false,egs:false}));
    assert(e.api.start({dde:false,egs:true}));
    while(e.api.busy())await wait(25);
    assert.deepStrictEqual(e.reads,[[24,0xf150],[24,0x6000]]);
    assert.deepStrictEqual(e.results,[{egs:'ok',values:{atf:71}}]);
    const d=bench('normal');assert(d.api.start({egs:false}));
    while(d.api.busy())await wait(25);
    assert(d.reads.length===7&&d.reads.every(pair=>pair[0]===18));eq(d.results[0].egs,undefined);
    await Promise.all(['normal','nonative','sleep','parked','missing','other','active','bad','stop','lose','hide','busy','late'].map(run));
    const b=bench('stale');b.start();await wait(120);eq(b.reads.length,1);
    b.api.cancel();b.late();await wait(60);eq(b.reads.length,1);eq(b.results.length,0);eq(b.closed.length,3);
    console.log('Lab manual DDE/EGS: profile, units, malformed/NRC, sleep, availability, cancellation, no busy retries OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
