'use strict';
const assert=require('assert'),eq=assert.strictEqual;
const {prepare}=require('../dist/getproger_eq_config/source/javascript/remote');
const settle=()=>new Promise(r=>setImmediate(r));
function fixture(reason,delay,display,early=false,argv=['--startReason',reason]){
    const events={},fields={},opts=[],calls={open:0,close:0,seen:0,drop:0};
    let t=0,tick,release,visible=false;
    const pending=new Promise(r=>{release=r;});
    const app={startReason:reason,on(k,f){events[k]=f;}};
    const ui={onVisible(f){events.visible=f;},isVisible:()=>visible,comp(){return {updateResources:()=>delay==='prep'?pending:Promise.resolve()};},
        rhmi:{async openState(id){eq(id,'MAIN');calls.open++;if(delay==='error')throw Error('rejected');if(delay==='open')await pending;},
            async closeState(id){eq(id,'MAIN');calls.close++;}},
        _setVisible(id,on){eq(id,'MAIN');visible=on;calls.seen++;events.visible(id,on);}};
    const signals={async watch(iface,instance,h,log,o){
        Object.assign(fields,h);opts.push(o);eq(o.latestOnly,true);
        o.onService('offline');o.onService('online');
        if(delay==='watch')await pending;
        return {available:true,shutdown(){calls.drop++;}};
    }};
    global.setInterval=f=>{tick=f;return f;};
    global.clearInterval=f=>{if(tick===f)tick=null;};
    const ctx={app,ui,signals,display,log:{info(){},warn(){}},onPanic(f){events.panic=f;}};
    const boot=prepare(ctx,argv,()=>t);
    let draw;
    function bind(){draw=boot.bind(ctx);}
    function ready(){boot.ready(ctx);}
    if(!early){bind();ready();}
    function gear(g){fields.DataPowerTrain2({statusGearSelectionDrive:g});}
    function speed(v){fields.statusCarSpeed2({speedVehicleCentreOfGravity:v});}
    function at(ms){t=ms;if(tick)tick();}
    async function run(){
        await settle();gear('P');speed(0);at(500);speed(0);at(999);gear(3);speed(0);eq(calls.open,0);at(1000);await settle();
    }
    const remote=()=>events.changeVisibility({visible:true,reason:'OTHER_APP'});
    return {calls,events,opts,fields,gear,speed,at,run,remote,release,draw,app,ui,bind,ready,boot};
}
async function test(){
    const cold=()=>fixture('OTHER_APP',null,null,true);
    const y=cold();await y.run();eq(y.calls.open,0);y.bind();await settle();eq(y.calls.open,0);
    y.ready();await settle();eq(y.calls.open,1);eq(y.opts.length,2);
    for(const argv of [[],['--startReason'],['--startReason','UNKNOWN'],
        ['--startReason','OTHER_APP','--startReason','OTHER_APP']]){
        const a=fixture('OTHER_APP',null,null,false,argv);eq(a.opts.length,0);
    }
    for(const abort of [
        a=>a.events.shutdown(),a=>a.events.entryPointExecute(),a=>a.events.changeVisibility({visible:false}),
        a=>a.events.changeVisibility({visible:true,reason:'ENTRY_POINT'}),
        a=>a.boot.cancel(),a=>a.boot.ready(null),a=>{a.app.startReason='CONFIG_STATE';},
        a=>{a.app.shuttingDown=true;},a=>{a.app.getLastExecutedEntryPointUuid=()=>'manual';},
        a=>{a.ui.isVisible=k=>k==='SETTINGS';},a=>a.speed(2),a=>a.gear('N'),
        a=>{a.opts[1].onService('offline');a.opts[1].onService('online');},
        a=>a.at(4001)
    ]){
        const a=cold();await settle();abort(a);a.remote();await a.run();a.bind();a.ready();await settle();
        eq(a.calls.drop,2);eq(a.calls.open,0);eq(a.opts.length,2);
    }
    const p=cold();await p.run();p.bind();p.events.panic(true);p.events.panic(false);p.ready();await settle();
    eq(p.calls.open,0);eq(p.calls.drop,2);
    const late=fixture('OTHER_APP','watch',null,true);
    late.events.entryPointExecute();late.release();await settle();eq(late.calls.drop,2);eq(late.calls.open,0);
    const expired=cold();await expired.run();expired.at(1090);expired.bind();expired.ready();await settle();
    eq(expired.calls.open,0);expired.speed(0);await settle();eq(expired.calls.open,1);
    const deadline=cold();await deadline.run();
    for(let n=1500;n<=4000;n+=500){deadline.at(n);deadline.gear('P');deadline.speed(0);}
    deadline.bind();deadline.at(4001);deadline.ready();await settle();eq(deadline.calls.open,0);
    const aged=fixture('OTHER_APP','prep');await aged.run();aged.at(1160);aged.speed(0);aged.release();
    await settle();eq(aged.calls.open,0);
    console.log('OK: early parking, SDK readiness, cancellation before UI, delayed watches, original deadline and fresh samples');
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
        x=fixture('OTHER_APP');await x.run();eq(x.calls.seen,1);stop(x);await settle();eq(x.calls.close,1);eq(x.calls.drop,2);
    }
    for(const cancel of [x=>x.events.shutdown(),x=>x.events.entryPointExecute(),x=>x.events.changeVisibility({visible:false}),x=>x.at(4001)]){
        const x=fixture('OTHER_APP');await settle();cancel(x);await x.run();eq(x.calls.open,0);
    }
    let x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(801);x.speed(0);x.gear('P');x.at(1000);await settle();eq(x.calls.open,0);
    x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(600);x.speed(0);x.at(1000);await settle();eq(x.calls.open,0);
    x.at(1151);x.gear('P');await settle();eq(x.calls.open,0);
    x=fixture('OTHER_APP','prep');await x.run();x.speed(3);x.release();await settle();eq(x.calls.open,0);
    x=fixture('OTHER_APP','open');await x.run();x.speed(3);x.release();await settle();eq(x.calls.seen,0);eq(x.calls.close,1);
    x=fixture('OTHER_APP','error');await x.run();x.at(2200);eq(x.calls.seen,0);eq(x.calls.open,1);
    x=fixture('OTHER_APP');await x.run();x.at(1800);await settle();eq(x.calls.close,1);
    x=fixture('OTHER_APP');await settle();x.gear('P');x.speed(0);x.at(500);x.speed(0);x.gear('P');
    x.at(1000);x.speed(0);await settle();eq(x.calls.open,0);
    x.at(1500);x.gear('P');await settle();eq(x.calls.open,0);
    x.at(1520);x.speed(0);await settle();eq(x.calls.open,1);
    x.at(2200);x.speed(0);x.at(2500);x.gear('P');await settle();eq(x.calls.close,0);
    x=fixture('OTHER_APP');await x.run();eq(x.draw(),true);
    x.at(1480);eq(x.draw(),false);x.at(1560);x.speed(0);eq(x.draw(),false);
    x.at(1960);x.speed(0);x.at(2000);x.gear('P');eq(x.draw(),true);eq(x.draw(),false);
    x.events.entryPointExecute();eq(x.draw(),true);
    const gpu={native:true,ready:true,info:{controller:false}}, display={gpu};
    x=fixture('OTHER_APP',null,display);await x.run();eq(x.draw(),false);
    display.ctlTries=1;gpu.ready=false;x.at(1450);x.speed(0);eq(x.draw(),false);
    x.at(1950);x.speed(0);x.at(2000);x.gear('P');gpu.ready=true;
    eq(x.draw(),'preview');eq(x.draw(),false);x.at(2410);x.speed(0);
    eq(x.draw(),true);gpu.onScreen=true;eq(x.draw(),true);
    x.speed(1);await settle();eq(x.calls.close,1);
    console.log('OK: remote, manual, configuration, stale/missing/conflicting signals, cancellation, delayed RHMI and shutdown');
}
const saved=[global.setInterval,global.clearInterval];
test().then(()=>{[global.setInterval,global.clearInterval]=saved;},e=>{console.error(e);process.exit(1);});
