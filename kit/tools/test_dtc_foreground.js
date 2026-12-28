'use strict';
const assert=require('assert'),eq=assert.strictEqual;
const {attach}=require('../../apps/dtc_scanner/foreground');
const settle=()=>new Promise(r=>setImmediate(r));
function fixture(reason,delay,visibilityData){
    const events={},fields={},opts=[],calls={open:0,close:0,seen:0,drop:0,cancelled:0};
    let t=0,tick,release,visible=false;
    const pending=new Promise(r=>{release=r;});
    const app={visibilityData,startReason:reason,on(k,f){events[k]=f;}};
    const ui={onVisible(f){events.visible=f;},isVisible:()=>visible,comp(){throw Error('premature resources');},
        rhmi:{async openState(id){eq(id,'MAIN');calls.open++;if(delay==='error')throw Error('rejected');if(delay==='open')await pending;
            else if(delay!=='missing'){visible=true;calls.seen++;events.visible(id,true);}},
            async closeState(id){eq(id,'MAIN');calls.close++;}},
        _setVisible(){throw Error('synthetic visibility');}};
    const signals={async watch(iface,instance,h,log,o){
        Object.assign(fields,h);opts.push(o);eq(o.latestOnly,true);
        o.onService('offline');o.onService('online');
        return {available:true,shutdown(){calls.drop++;}};
    }};
    global.setInterval=f=>{tick=f;return f;};
    global.clearInterval=f=>{if(tick===f)tick=null;};
    const display={};
    const draw=attach({app,ui,signals,display,log:{info(){},warn(){}},onPanic(f){events.panic=f;}},()=>t,()=>{calls.cancelled++;});
    function gear(g){fields.DataPowerTrain2({statusGearSelectionDrive:g});}
    function speed(v){fields.statusCarSpeed2({speedVehicleCentreOfGravity:v});}
    function at(ms){t=ms;if(tick)tick();}
    async function run(){
        await settle();gear('P');speed(0);at(500);speed(0);at(999);gear(3);speed(0);eq(calls.open,0);at(1000);await settle();
    }
    const remote=()=>events.changeVisibility({visible:true,reason:'OTHER_APP'});
    return {display,calls,events,opts,fields,gear,speed,at,run,remote,release,draw};
}
async function test(){
    for(const reason of ['CONFIG_STATE','ENTRY_POINT','BOOKMARK','LUM','AUTOSTART',undefined]){
        const x=fixture(reason);eq(x.opts.length,0);
        x.events.changeVisibility({visible:true,reason:'UNKNOWN'});eq(x.opts.length,0);
    }
    const warm=fixture('ENTRY_POINT');warm.remote();warm.remote();await warm.run();
    eq(warm.calls.seen,1);eq(warm.opts.length,2);
    warm.events.entryPointExecute();warm.gear('D');await settle();eq(warm.calls.close,0);
    for(const stop of [
        x=>x.gear('D'),x=>x.gear(1),x=>x.gear(null),x=>x.speed(1),x=>x.speed('0'),
        x=>x.speed(undefined),x=>x.speed(65535),x=>x.fields.statusGearboxDrive({statusActualStageDrive:'R'}),
        x=>x.opts[0].onService('offline'),x=>x.opts[1].onService('unknown'),x=>x.events.panic(true)
    ]){
        let x=fixture('OTHER_APP');await settle();stop(x);await x.run();eq(x.calls.open,0);eq(x.calls.drop,2);
        x=fixture('OTHER_APP');await x.run();eq(x.calls.seen,1);stop(x);await settle();eq(x.calls.close,1);eq(x.calls.drop,2);eq(x.calls.cancelled,1);
    }
    for(const cancel of [x=>x.events.shutdown(),x=>x.events.entryPointExecute(),x=>x.events.changeVisibility({visible:false}),x=>x.at(4001)]){
        const x=fixture('OTHER_APP');await settle();cancel(x);await x.run();eq(x.calls.open,0);
    }
    let x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(801);x.speed(0);x.gear('P');x.at(1000);await settle();eq(x.calls.open,0);
    x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(600);x.speed(0);x.at(1000);await settle();eq(x.calls.open,0);
    x.at(1151);x.gear('P');await settle();eq(x.calls.open,0);
    x=fixture('AUTOSTART','missing',{visible:true,reason:'OTHER_APP'});await x.run();
    for(let i=1500;i<=4000;i+=500){x.at(i);x.speed(0);x.gear('P');}
    await settle();eq(x.calls.open,1);eq(x.calls.seen,0);eq(x.calls.close,1);eq(x.calls.drop,2);
    x=fixture('OTHER_APP',null,{visible:false,reason:'OTHER_APP'});eq(x.opts.length,0);
    x=fixture('OTHER_APP','open');await x.run();x.speed(3);x.release();await settle();eq(x.calls.seen,0);eq(x.calls.close,1);
    x=fixture('OTHER_APP','error');await x.run();x.at(2200);eq(x.calls.seen,0);eq(x.calls.open,1);
    x=fixture('OTHER_APP');await x.run();x.at(1800);await settle();eq(x.calls.close,1);
    x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(500);x.speed(0);x.gear('P');
    x.at(1000);x.speed(0);await settle();eq(x.calls.open,0);
    x.at(1500);x.gear('P');await settle();eq(x.calls.open,0);
    x.at(1520);x.speed(0);await settle();eq(x.calls.open,1);
    x.at(2200);x.speed(0);x.at(2500);x.gear('P');await settle();eq(x.calls.close,0);
    x=fixture('OTHER_APP');x.events.visible('MAIN',false);await x.run();eq(x.calls.open,1);
    x.display.gpu={ready:true,native:true,info:{controller:false}};eq(x.draw(),false);
    x.display.ctlTries=1;eq(x.draw(),true);
    x.at(1480);eq(x.draw(),false);x.at(1560);x.speed(0);eq(x.draw(),false);
    x.at(1960);x.speed(0);x.at(2000);x.gear('P');eq(x.draw(),true);eq(x.draw(),false);
    x.events.entryPointExecute();eq(x.draw(),true);
    console.log('OK: remote, manual, configuration, stale/missing/conflicting signals, cancellation, delayed RHMI and shutdown');
}
const saved=[global.setInterval,global.clearInterval];
test().then(()=>{[global.setInterval,global.clearInterval]=saved;},e=>{console.error(e);process.exit(1);});
