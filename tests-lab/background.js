'use strict';
const assert=require('assert'),eq=assert.deepStrictEqual,fs=require('fs'),os=require('os'),path=require('path');
const root='../dist/g32_lab/source/javascript/';
// Exercise the staged readers and kit. Only the coordinator, clock, native
// services and installed package inventory are replaced by fixtures.
let t=500000;
require(root+'experiment').now=()=>t;
const recorder=require(root+'recorder'),diag=require(root+'health-diag'),queue=require(root+'kit/g32-queue');
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sync=()=>new Promise(r=>setImmediate(r));
let reason='',panel=false,busy=false,pending,panic,feed,cbs=0,checks=0,mode=7,power=99;
const requests=[],watchers=[],grants=[];
require(root+'compat').check=()=>reason;
require(root+'suite').dpfPanel=()=>panel;
queue.take=async options=>{
    eq(options.priority,'lab');eq(options.wait,0);grants.push(options);
    if(busy)throw Error('G32_QUEUE_BUSY');
    const lease={valid:()=>true,release(){}};
    if(options.key==='12:01:42')Object.assign(lease,{data:[65,66,54,176],age:500});
    return lease;
};
const signals={
    hasNative:()=>true,
    async watch(iface,id,handlers,log,opts){
        const w={handlers,live:true,service:opts.onService};watchers.push(w);
        if(handlers.VehicleCondition)handlers.VehicleCondition({statusConditionVehicle:mode});
        else handlers.powerStateDetailed(power);
        return {shutdown(){w.live=false;}};
    },
    async proxy(){return {shutdown(){},callMethod(name,a){
        const ecu=a.targetAddress,d=a.udsData,query=d.length===1?d[0]:d[0]*256+d[1];
        eq(name,'sendTasuRequest');assert([1,34].includes(a.serviceID));
        requests.push([t,ecu,query]);
        const payload={0xf150:ecu===18?[15,31,232]:[15,37,208],0x44be:[1,3],0x44bd:[2,6],
            0x44bf:[0,0,9,10],0x467e:[0,0,0,0],0x44bb:[4],0x6000:[91]};
        const frame=d.length===1?[65,query].concat(query===64?[64,0,0,0]:[0,0,0,1]):
            query===0x4b2f?[127,34,49]:[98,d[0],d[1]].concat(payload[query]);
        this.reply([0,0,0,0,0,0,ecu,0,0].concat(frame));
        return 'NO_ERROR';
    }};},
    on(p,event,fn){p.reply=fn;},
    onAvailable(p,fn){fn(true);},
    call(p,name,args){return pending?pending(()=>p.callMethod(name,args)):p.callMethod(name,args);}
};
function change(n,p){
    mode=n;power=p;
    watchers.filter(w=>w.live).forEach(w=>{
        const h=w.handlers;
        if(h.VehicleCondition)h.VehicleCondition({statusConditionVehicle:n});
        else h.powerStateDetailed(p);
    });
}
const source={create(s,receive){
    feed=receive;
    return {start(){},stop(){},refreshBrakes(active){
        assert(active());if(!checks++)return false;
        cbs++;return true;
    }};
}};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lab-seven-'));
const boot=()=>recorder.create({dataDir:dir,signals,log:{info(){},warn(){},error(){}},onPanic(fn){panic=fn;}},
    ()=>t,()=>1700000000000+t,source);
async function test(){
    fs.writeFileSync(path.join(dir,'lab-mode.json'),JSON.stringify({mode:-1,since:1700000000000,health:true}));
    let r=boot();await r.ready;
    const step=n=>{for(let i=0;i<n;i++){t+=10000;r.tick();}};
    const done=async()=>{
        for(let i=0;i<200&&/^Читаем/.test(r.background().note);i++)await sleep(10);
        assert(!/^Читаем/.test(r.background().note));
    };
    const count=id=>requests.filter(x=>x[2]===id).length;
    step(6);assert(r.recording());eq(watchers.length,0);
    assert(r.configure('automatic'));await sync();
    const fg=require(root+'poll').create({},r,()=>true,()=>{},()=>t,[],()=>false);
    fg.press(false,true);assert(!fg.busy()&&!fg.state.auto);
    step(3);eq(grants.length,0);eq(cbs,0);
    change(10,9);step(3);eq(grants.length,0);
    change(10,99);step(1);eq(grants.length,0);
    feed('atf',30);step(1);await done();
    eq(cbs,0);eq(checks,1);eq(count(0x6000),0);eq(count(0x4b2f),1);
    eq(r.health().state.soot,'seen');eq(r.health().state.average,'partial');
    step(3);await done();eq(cbs,1);eq(r.health().age.voltage,500);
    eq(count(66),0);eq(count(64),1);
    const v=r.health().recent.voltage;
    eq(v.at+v.values.voltage[3],1700000000000+t-500);
    step(3);await done();eq(count(0x6000),1);eq(count(0x44be),2);eq(count(0x44bd),1);
    busy=true;step(3);await done();assert(/занято/.test(r.background().note));
    busy=false;panel=true;step(3);await done();eq(count(0x44be),2);eq(count(0x6000),2);
    panel=false;reason='Нет службы';step(3);eq(r.background().note,reason);eq(count(64),1);
    reason='';for(let i=0;i<7;i++){step(3);await done();}
    eq(count(0x4b2f),1);eq(count(0x44bd),2);eq(cbs,1);
    const stamp=requests.length;
    t+=300000;r.tick();await sync();step(1);eq(requests.length,stamp);
    let late;
    pending=send=>new Promise(resolve=>{late=()=>resolve(send());});
    step(1);await sync();assert(late);
    change(3,9);assert.throws(late,/closed/);pending=null;
    step(5);eq(requests.length,stamp);
    change(10,99);step(2);await done();eq(count(0x4b2f),2);
    const car=watchers.find(w=>w.live&&w.handlers.VehicleCondition);
    car.service('offline');const before=grants.length;step(8);eq(grants.length,before);
    feed('atf',36);assert(r.configure('external'));eq(r.health().age.atf,0);
    feed('speed',20);assert(r.snapshot().freshSpeed);
    // Simulate a process restart by retaining the durable preferences.
    const config=path.join(dir,'lab-mode.json'),saved=fs.readFileSync(config);
    await r.off();fs.writeFileSync(config,saved);
    r=boot();await r.ready;step(8);eq(grants.length,before);
    assert(r.background().external&&r.background().automatic);
    assert(r.configure('external'));await sync();step(2);await done();assert(grants.length>before);
    panic(true);eq(r.running(),false);eq(r.background().automatic,false);
    const after=grants.length;step(12);eq(grants.length,after);
    await sync();eq(watchers.filter(w=>w.live).length,0);
    const state={};
    for(const n of [17,17,33,17,17,120,17,17])diag.trackAverage(state,[127,34,n]);
    assert(!state.unsupported);
    diag.trackAverage(state,[127,34,17]);assert(state.unsupported);
    console.log('Lab 0.7: consent, lifecycle, queue, staggered reads, shared timestamps, partial DDE, ATF, CBS, suspension, external pause and panic OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
