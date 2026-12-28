'use strict';
// Exercise the real Kit and TurnSync handlers with an in-memory SOME/IP binding.
const assert=require('assert'), fs=require('fs'), Module=require('module');
const {TurnSync}=require('../../apps/ambient_config/turn-sync');
const light='de.bmw.body.Light', first='StatusFunctionsIndicators', second=first+'2';
const log={info(){},warn(){}};
let proxy,fields,checks=0,reads=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);checks++;};
const load=Module._load, readFile=fs.readFileSync;
Module._load=function(name){
    if(name==='someip')return {buildProxy:async()=>proxy};
    return load.apply(this,arguments);
};
const signals=require('../runtime/signals');
Module._load=load;
fs.readFileSync=function(file){
    if(/de_bmw_(body_Light|infotainment_vehicle_CDS2)\.json$/.test(String(file)))return JSON.stringify({fields});
    return readFile.apply(this,arguments);
};
async function run(){
    let ms=0,change;
    const callbacks={},attempts=[];
    const control={settings:{get:()=>false},log,turn(){}};
    const sync=new TurnSync(control,{now:()=>ms,set(){},clear(){}});
    const monitor=sync.monitor;
    const rows=()=>monitor.snapshot(sync).rows;
    const states=()=>rows().slice(0,3).map(r=>[r.access.service,r.access.subscription,r.status]);
    const handlers={
        [first]:v=>sync.direction(v,1),[second]:v=>sync.direction(v,2),Indicators:v=>sync.lamp(v,'Indicators')
    };
    const watch=()=>monitor.watch(signals,log,light,handlers);
    const close=()=>monitor.rows[0].group.result.shutdown();
    fields={[first]:{},[second]:{},Indicators:{getter:true}};
    proxy={
        init:async()=>{}, subscribeToAvailability(fn){change=fn;},
        getValue:async()=>{reads++;},
        subscribe({name,onReceive}){
            callbacks[name]=onReceive;
            attempts.push([name,states()[attempts.length][1]]);
        }
    };
    await watch();
    eq(attempts,[[first,'pending'],[second,'pending']]);
    eq(states(),[['unknown','ok','waiting'],['unknown','ok','waiting'],['unknown','skipped','waiting']]);
    eq(rows().slice(0,2).map(r=>[r.access.events,r.access.firstEvent]),[[0,null],[0,null]]);
    change(false);eq(states()[0],['offline','ok','offline']);
    change(true);eq(states()[0],['online','ok','waiting']);
    monitor.rows[0].reads++;
    sync.observe(8,0,true);
    eq(rows()[0].access.firstEvent,null);
    ms=50;callbacks[first](0);
    ms=60;callbacks[second]({activeFunctionIndicateDirection:7});
    ms=70;callbacks[first](8);
    const frozen=rows();
    eq(frozen[0].access.firstEvent,{time:50,code:'0',key:'activeFunctionIndicateDirection',side:null,reason:'off'});
    eq(frozen[1].access.firstEvent,{time:60,code:'7',key:'activeFunctionIndicateDirection',side:'left',reason:'ok'});
    eq([frozen[0].access.events,frozen[0].access.reads],[2,1]);
    change(false);
    monitor.clear();
    eq(states()[0],['offline','ok','offline']);
    eq(rows().map(r=>[r.access.events,r.access.reads,r.access.firstEvent]),Array(4).fill([0,0,null]));
    callbacks[first](7);eq(rows()[0].access.firstEvent.code,'7');
    eq([frozen[0].access.service,frozen[0].access.events,frozen[0].access.firstEvent.code],['online',2,'0']);
    await close();

    // A notification can arrive before subscribe settles. Errors and missing
    // fields are independent; one must not erase the other field's delivery.
    monitor.clear();
    delete fields.Indicators;
    delete proxy.subscribeToAvailability;
    proxy.isAvailable=()=>true;
    proxy.subscribe=({name,onReceive})=>{
        if(name===second)return Promise.reject({code:'E_DENIED',message:'no\naccess'});
        onReceive(8);
    };
    await watch();
    eq(states(),[['online','ok','data'],['online','failed','failed'],['online','skipped','missing']]);
    eq(rows()[0].access.firstEvent.side,'right');
    eq(rows()[1].access.error,'E_DENIED · no access');
    monitor.clear();
    eq(states()[1],['online','failed','failed']);
    await close();

    proxy.isAvailable=()=>false;
    proxy.subscribe=()=>false;
    await watch();
    eq(states()[0],['offline','failed','failed']);
    await close();
    delete proxy.isAvailable;
    proxy.subscribe=()=>{};
    await watch();
    eq(states()[0],['unknown','ok','waiting']);
    await close();
    // Installed profiles can contain either or neither of the stalk notifiers.
    const names=require('../../apps/ambient_config/turn-stalk').fields;
    const manifest=require('../../apps/ambient_config/app.json').signals[light];
    eq(names.map(n=>manifest[n]),['s','s']);
    for(const enabled of [[],[0],[1],[0,1]]){
        fields={};
        for(const i of enabled)fields[names[i]]={notifier:{}};
        const got={},c={settings:{get:k=>k==='turnGlow'},log,turn(side){this._turn=side;}};
        const test=new TurnSync(c,{now:()=>1,set(){},clear(){}});
        proxy.subscribe=({name,onReceive})=>{got[name]=onReceive;};
        proxy.subscribeToAvailability=fn=>{change=fn;fn(true);};
        let ready;
        test.watch({loadConfig:signals.loadConfig,watch(iface,id,h,logger,opts){
            if(iface===light)return ready=signals.watch(iface,id,h,logger,opts);
            return Promise.resolve({available:false});
        }},log);
        const sub=await ready;
        eq(Object.keys(got),enabled.map(i=>names[i]));
        eq(test.monitor.snapshot(test).stalks.map(r=>r.subscription),names.map(n=>got[n]?'ok':'skipped'));
        for(const i of enabled)got[names[i]]({operationColumnStalks:8});
        eq(test.side,enabled.length?'left':null);
        change(false);eq(test.side,null);
        await sub.shutdown();
    }
    // The G32 generator uses event instead of notifier alongside a getter.
    // Exercise the real manual-read filtering and the normalised delivery status.
    const cds='de.bmw.infotainment.vehicle.CDS2';
    fields={statusIndicate:{getter:{id:39},event:{id:32807,groups:[1]}}};
    let receive;
    proxy.subscribe=({name,onReceive})=>{eq(name,'statusIndicate');receive=onReceive;};
    const base=await signals.watch(cds,'1',{statusIndicate(){}},log,{manualRead:true});
    eq(receive,undefined);
    await base.shutdown();
    const active=new TurnSync({settings:{get:k=>k==='turnGlow'||k==='turnSync'},log,turn(side,phase){
        this._turn=side;this._turnPhase=phase;
    }},{now:()=>ms,set(){},clear(){}});
    await active.monitor.watch(signals,log,cds,{statusIndicate:v=>active.lamp(v,'CDS2')});
    const row=active.monitor.rows[3];
    eq(active.monitor.access(row).notifier,true);
    eq(row.subscription,'ok');
    receive({statusIndicateDirection:1});eq(active.side,null);
    active.stalk({operationColumnStalks:8},0);
    for(let i=0;i<8;i++){
        receive({statusIndicateDirection:1});eq(active.control._turnPhase,true);
        ms+=274;receive({statusIndicateDirection:0});eq(active.control._turnPhase,false);
        ms+=402;
    }
    eq(active.learned,676);
    eq(active.monitor.access(row).events,17);
    active.stop();
    await row.group.result.shutdown();
    proxy.init=async()=>{throw Error('init failed');};
    await watch();
    eq(states()[0],['error','skipped','error']);
    eq(signals.watching(light),0);
    eq(reads,0);
    console.log('PASS turn subscriptions: '+checks+' checks');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).then(()=>{fs.readFileSync=readFile;});
