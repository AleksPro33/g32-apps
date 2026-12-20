'use strict';
// A fake head unit behind the packaged read-only kit. No native connection.
const assert=require('assert'),eq=assert.strictEqual;
const battery=require('../dist/g32_lab/source/javascript/battery');
const condition=require('../dist/g32_lab/source/javascript/kit/condition');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const tasu='com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const all=[0,32,64,66];
function fixture(mode){
    const reads=[],closed=[],results=[];
    let active=true,receive,vehicle,service,power,available,queued;
    function frame(ecu,u){receive([0,0,0,0,0,0,ecu,0,0].concat(u));}
    const signals={
        hasNative:()=>mode!=='nonative',
        async watch(iface,id,h,log,opts){
            if(iface===condition.IFACE){
                vehicle=n=>h.vehicleConditionNoCrc({statusConditionVehicle:n});
                service=opts.onService;
                if(mode==='service')service('offline');
                if(mode!=='missing')vehicle(mode==='parked'?3:mode==='running'?10:7);
            }else{
                eq(iface,'de.bmw.infotainment.lifecycle.lifecycle.Lifecycle');
                power=n=>h.powerStateDetailed({powerStateDetailed:n});
                power(mode==='asleep'?9:99);
            }
            return {shutdown:()=>closed.push(iface)};
        },
        async proxy(iface,id){
            eq(iface,tasu);eq(id,'SystemFunctionsInternalTasuInst1');
            return {shutdown:()=>closed.push(iface),callMethod(method,a){
                const pid=a.udsData[0];
                reads.push([method,a.sourceAddress,a.targetAddress,a.serviceID,a.subroutineID,a.udsDataLength,Array.from(a.udsData)]);
                if(mode==='busy')return 'BUSY';
                if(mode==='stale'||mode==='timeout')return 'NO_ERROR';
                frame(0x18,[65,pid,0,0,0,0]); // another ECU
                frame(0x12,[65,0x04,0]);       // another PID
                frame(0x12,[127,0x22,49]);     // another service
                const data=pid===66?[0x36,0x83]:pid===64?[0x40,0,0,0]:[0,0,0,1];
                if(mode==='no'+pid)data.splice(0,4,0x80,0,0,0);
                if(mode==='mapLength'&&pid===32)data.pop();
                if(mode==='mapInvalid'&&pid===64)data[0]=320;
                if(pid===66){
                    if(mode==='zero')data.splice(0,2,0,0);
                    if(mode==='sentinel')data.splice(0,2,255,255);
                    if(mode==='short')data.pop();
                    if(mode==='extra')data.push(0);
                    if(mode==='invalid')data[1]=0.5;
                }
                frame(0x12,mode==='nrc'?[127,1,49]:[65,pid].concat(data));
                if(mode==='powerLoss')power(9);
                if(mode==='ignitionLoss')vehicle(3);
                if(mode==='serviceLoss')service('offline');
                if(mode==='linkLoss')available(false);
                return 'NO_ERROR';
            }};
        },
        on(p,k,fn){eq(k,'sendTasuResponse');receive=fn;},
        onAvailable(p,fn){available=fn;fn(true);},
        call(p,k,a,t){
            queued=()=>p.callMethod(k,a,t);
            if(mode==='hide')active=false;
            if(mode==='queue')return 'NO_ERROR';
            if(mode==='tamper')a.udsData[0]=66;
            return queued();
        }
    };
    const api=battery.create({signals,log:{info(){},warn(){},error(){}},settings:{get:()=>mode==='demo'?'on':'off'}},
        ()=>active,r=>results.push(r));
    return {api,reads,closed,results,inQueue:()=>!!queued,queued:()=>queued(),late:()=>frame(18,[65,0,0,0,0,1])};
}
async function run(mode,expected,count){
    const b=fixture(mode);
    eq(b.api.busy(),false);eq(b.api.start(),true);
    if(b.api.busy())eq(b.api.start(),false);
    if(mode==='queue'||mode==='stale'){
        for(let i=0;i<100&&!b.inQueue();i++)await sleep(5);
        assert(b.inQueue());b.api.cancel();b.late();
        if(mode==='queue')assert.throws(b.queued,/closed/);
    }
    for(let i=0;i<200&&b.api.busy();i++)await sleep(25);
    await sleep(5);
    eq(b.api.busy(),false,mode);
    eq(b.closed.length,mode==='nonative'?0:3,mode);
    assert.deepStrictEqual(b.reads,all.slice(0,count).map(pid=>['sendTasuRequest',242,18,1,0,1,[pid]]),mode);
    assert.deepStrictEqual(b.results,expected?[{battery:expected,values:expected==='ok'?{voltage:13.955}:{}}]:[],mode);
}
async function test(){
    eq(fixture('demo').api.start(),false);
    await Promise.all([
        run('normal','ok',4),run('running','ok',4),run('nrc','error',1),run('busy','error',1),
        run('stale',null,1),run('queue',null,0),run('hide',null,0),run('tamper','error',0),
        run('timeout','timeout',1),run('mapLength','error',2),run('mapInvalid','error',3),
        ...[0,32,64].map((pid,i)=>run('no'+pid,'unknown',i+1)),
        ...['zero','sentinel','short','extra','invalid'].map(m=>run(m,'error',4)),
        ...['parked','asleep','nonative','missing','service'].map(m=>run(m,'offline',0)),
        ...['powerLoss','ignitionLoss','serviceLoss','linkLoss'].map(m=>run(m,'offline',1))
    ]);
    console.log('Lab DDE supply: OBD maps, PID 42, malformed/NRC, no retry, session loss, cancellation OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
