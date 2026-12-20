'use strict';
// Four existing read-only subscriptions. No car, sockets or timed output.
const assert=require('assert');
const {TurnSync}=require('../../apps/ambient_config/turn-sync');
const {TurnMonitor}=require('../../apps/ambient_config/turn-monitor');
let n=0;
function eq(a,b){assert.deepStrictEqual(a,b);n++;}
const light='de.bmw.body.Light', cds='de.bmw.infotainment.vehicle.CDS2';
const warnings=[],log={info(){},warn(v){warnings.push(v);}};
async function run(){
    let time=0;
    const handlers={}, sub={available:true}, calls=[];
    const signals={
        watch(iface,id,fields,logger){
            calls.push([iface,id]);handlers[iface]=fields;
            if(iface===cds)return Promise.reject(Error('offline'));
            logger.warn('subscribe '+light+'.StatusFunctionsIndicators2: test');
            return Promise.resolve(sub);
        },
        loadConfig(iface){
            return iface===light?{fields:{StatusFunctionsIndicators:{notifier:{}},StatusFunctionsIndicators2:{notifier:{}}}}:{};
        }
    };
    const control={log,lights:{},settings:{get:k=>k==='turnGlow'},turn(side,p){this._turn=side;this._turnPhase=p;}};
    const sync=new TurnSync(control,{now:()=>time,clear(){},set:()=>1});
    const read=()=>sync.monitor.snapshot(sync);
    const status=()=>read().rows.map(r=>r.status);
    sync.watch(signals,log);
    await Promise.resolve();
    eq(calls,[[light,'1'],[cds,'1']]);eq(warnings.length,2);
    eq(status(),['waiting','failed','missing','error']);
    const h=handlers[light], f=h.StatusFunctionsIndicators;
    sub.available=false;eq(status()[0],'offline');
    sub.available=true;
    h.Indicators({statusIndicateDirection:2});
    eq(sync.side,null);eq(read().rows[2].right.reason,'lampOnly');
    eq(status()[2],'data');
    control._away=true;f(7);eq(sync.side,null);eq(read().rows[0].left.reason,'away');
    control._away=false;
    f({activeFunctionIndicateDirection:'8'});eq(sync.side,null);eq(read().rows[0].other.code,'"8"');
    f({alternate:{value:'unexpected'}});eq(read().rows[0].last.reason,'empty');
    assert(read().rows[0].last.raw.includes('unexpected'));
    f(7);time+=300;f(0);time+=200;f(8);
    const fixed=read();eq(sync.side,'right');
    time+=300;f(0);f(0);
    const row=read().rows[0];
    eq([row.left.code,row.right.code,row.last.code],['7','8','0']);
    eq(row.history.map(x=>x.code),['0','8','0','7']);
    eq(fixed.rows[0].last.code,'8');eq(fixed.rows[0].history[0].code,'8');
    f(1);eq(read().rows[0].both.code,'1');
    sync.monitor.clear();eq(sync.side,'both');eq(control._turn,'both');
    eq(read().rows.map(r=>r.count),[0,0,0,0]);eq(status(),['waiting','failed','missing','error']);
    eq(calls.length,2);
    for(const test of ['config','notifier','error']){
        const m=new TurnMonitor();
        await m.watch({
            loadConfig(){if(test==='config')throw Error('missing');return {fields:{Indicators:test==='notifier'?{}:{notifier:{}}}};},
            watch(){if(test==='error')throw Error('sync failure');return {available:true};}
        },log,light,{Indicators(){}});
        eq(m.status(m.rows[2]),test);
    }
    const original=sync.monitor.record;
    sync.monitor.record=()=>{throw Error('observer failure');};
    f(7);eq(sync.side,'left');sync.monitor.record=original;
    console.log('PASS turn monitor: '+n+' checks');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
