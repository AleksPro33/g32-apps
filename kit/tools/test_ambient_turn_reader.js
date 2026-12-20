'use strict';
// Deterministic clock and BMW service doubles. No hardware or real timers.
const assert=require('assert');
const {TurnSync}=require('../../apps/ambient_config/turn-sync');
const {Control}=require('../../apps/ambient_config/control');
const light='de.bmw.body.Light',cds='de.bmw.infotainment.vehicle.CDS2';
const f='StatusFunctionsIndicators',g=f+'2',lamp='Indicators',vehicle='statusLightStatus';
const get={getter:{}},both={getter:{},notifier:{}};
let checks=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);checks++;};
async function rig(fields,on){
    let ms=0,id=0;
    const pending=new Map(),values={},calls=[],handlers={},prefs={turnGlow:on!==false};
    const log={info(){},warn(){}};
    const clock={now:()=>ms,set(fn,t){pending.set(++id,{fn,at:ms+t});return id;},clear(k){pending.delete(k);}};
    const advance=async t=>{
        const end=ms+t;
        while(true){
            const first=Array.from(pending.entries()).sort((a,b)=>a[1].at-b[1].at)[0];
            if(!first || first[1].at>end)break;
            pending.delete(first[0]);ms=first[1].at;
            await first[1].fn();
        }
        ms=end;
    };
    const result={available:true,proxy:{getValue(name,timeout){
        assert.strictEqual(timeout,400);
        calls.push(name);
        const v=values[name];
        if(v instanceof Error)throw v;
        return typeof v==='function'?v():Promise.resolve(v);
    }}};
    const signals={loadConfig:()=>({fields}),watch(iface,id,h,logger,opts){
        assert.strictEqual(opts.manualRead,true);
        handlers[iface]=h;
        if(iface===light)logger.warn('subscribe '+light+'.Indicators: Error: denied\n42');
        return Promise.resolve(result);
    }};
    const c={settings:{get:k=>prefs[k]},log,turn(side,phase){this._turn=side;this._turnPhase=phase;}};
    const s=c.sync=new TurnSync(c,clock);
    s.monitor.vehicle.group={signals,iface:'Vehicle2',result};
    s.watch(signals,log);
    await Promise.resolve();await Promise.resolve();
    return {s,c,advance,calls,values,prefs,result,pending,h:handlers[light],cd:handlers[cds],snap:()=>s.monitor.snapshot(s)};
}
async function run(){
    const a=await rig({[f]:get,[g]:get});
    a.values[f]={controlIndicateDirection:'TIPP_BLINKEN_LINKS_EIN'};
    a.values[g]=0;
    await a.advance(2500);
    eq(a.s.side,'left');eq(a.s.source,null);eq(a.s.count,0);
    eq(a.snap().rows[0].left.key,'controlIndicateDirection');
    eq(a.snap().rows[0].access.events,0);
    eq(a.calls.length<=28,true);
    a.values[f]={controlIndicateDirection:'BLINKEN_AUS'};
    await a.advance(300);eq(a.c._turn,null);
    a.values[g]=8;
    await a.advance(300);eq(a.c._turn,'right');
    a.values[g]=Error('unavailable');
    await a.advance(1400);eq(a.c._turn,null);eq(a.snap().rows[1].access.readError,'unavailable');
    const before=a.calls.length;
    a.result.available=false;await a.advance(2000);eq(a.calls.length,before);
    a.result.available=true;a.values[g]=7;
    await a.advance(1000);eq(a.c._turn,'left');
    a.c._away=true;a.s.stop();a.s.reader.update();eq(a.pending.size,0);
    a.c._away=false;a.s.reader.update();await a.advance(350);eq(a.s.side,'left');
    Control.prototype.stop.call(a.c);eq(a.pending.size,0);eq(a.c._turn,null);
    const b=await rig({[f]:both,[lamp]:get,statusIndicate:get,[vehicle]:get},false);
    await b.advance(500);eq(b.calls.length,0);
    b.values[f]=8;b.values[lamp]=1;b.values.statusIndicate=2;
    b.values[vehicle]={statusDippedBeam:1,statusIndicatorLeft:'EIN'};
    b.s.reader.diagnostic(true);await b.advance(700);
    eq(b.s.side,null);eq(b.snap().rows[0].right.code,'8');
    eq(b.snap().rows[2].left.reason,'lampOnly');eq(b.snap().rows[3].right.reason,'lampOnly');
    eq(b.snap().vehicle.sample,'statusIndicatorLeft = "EIN"');
    eq(b.snap().rows[2].access.error,'Error: denied 42');
    const fixed=b.snap();
    b.s.monitor.clear();eq(b.snap().vehicle.reads,0);eq(fixed.vehicle.reads,1);
    await b.advance(2000);eq(b.pending.size,0);
    const c=await rig({[f]:both});
    let finish;
    c.values[f]=()=>new Promise(resolve=>{finish=resolve;});
    const wait=c.advance(100);eq(c.calls.length,1);
    c.h[f](8);finish(7);await wait;
    eq(c.s.side,'right');eq(c.snap().rows[0].left,null);
    c.h[f](0);eq(c.s.side,null);
    const d=await rig({[f]:get});
    d.values[f]=()=>new Promise(resolve=>{finish=resolve;});
    const wait2=d.advance(100);
    d.c._away=true;d.s.reader.update();finish(7);await wait2;
    eq(d.s.side,null);eq(d.pending.size,0);eq(d.snap().rows[0].count,0);
    const e=await rig({[f]:{notifier:{}}});
    e.h[f]({controlIndicateDirection:'DAUER_BLINKEN_RECHTS_EIN'});eq(e.s.side,'right');
    e.h[f]({activeFunctionIndicateDirection:0,controlIndicateDirection:'DAUER_BLINKEN_RECHTS_EIN'});eq(e.s.side,null);
    e.h[f]({controlIndicateDirection:7});eq(e.s.side,null);
    e.h[f]({activeFunctionIndicateDirection:3,controlIndicateDirection:'TIPP_BLINKEN_LINKS_EIN'});eq(e.s.side,null);
    e.h[lamp](3);e.cd.statusIndicate(1);eq(e.c._turn||null,null);
    await e.advance(2000);eq(e.calls.length,0);
    const k=await rig({[f]:both,[g]:both});
    k.h[f](8);k.values[f]=0;k.values[g]=0;
    k.h[g](0);eq(k.s.side,'right');
    await k.advance(500);eq(k.s.side,'right');
    await k.advance(350);eq(k.s.side,null);
    k.values[f]=7;
    for(let i=0;i<12;i++){k.h[g](0);await k.advance(100);}
    eq(k.s.side,'left');eq(k.s.source,null);
    k.result.available=false;eq(k.snap().rows[0].status,'offline');
    await k.advance(1300);eq(k.s.side,null);
    e.h[f](8);e.h[g](8);e.h[f](0);eq(e.s.side,null);
    const z=await rig({[f]:get});
    z.values[f]=()=>Promise.reject({code:'E_READ',message:'no data'});
    await z.advance(200);eq(z.snap().rows[0].access.readError,'E_READ · no data');
    eq(z.snap().rows[0].status,'readError');
    z.values[f]=8;await z.advance(3200);eq(z.snap().rows[0].status,'read');
    eq(z.snap().rows[0].access.readError,null);eq(z.s.side,'right');
    console.log('PASS direct turn reader: '+checks+' checks');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
