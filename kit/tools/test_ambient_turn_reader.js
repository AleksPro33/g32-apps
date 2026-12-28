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
        if(on!==false && (name===f||name===g))assert(timeout===400 || timeout===3000);
        else if(on!==false && (name===lamp || name==='statusIndicate'))assert(timeout===100 || timeout===3000 ||
            (name==='statusIndicate' && timeout===500));
        else assert.strictEqual(timeout,3000);
        calls.push(name);
        const v=values[name];
        if(v instanceof Error)throw v;
        return typeof v==='function'?v(timeout):Promise.resolve(v);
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
    b.s.monitor.clear();eq(b.snap().vehicle.reads,0);eq(fixed.vehicle.reads,4);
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
    // A slow timing getter cannot hold up immediate direction reads or overwrite
    // a newer notification. Keep the simulated diagnostic screen visible.
    const slow=await rig({[f]:get,statusIndicate:get,[vehicle]:get});
    let done;
    slow.values[f]=8;
    slow.values[vehicle]={lights:{unknown:[false,0]}};
    slow.values.statusIndicate=()=>new Promise(resolve=>{done=resolve;});
    const keep=async ms=>{
        while(ms>0){
            slow.s.reader.diagnostic(true);
            await slow.advance(Math.min(ms,500));
            ms-=500;
        }
    };
    await keep(1000);
    eq(slow.c._turn,'right');
    slow.values[vehicle].lights.unknown[1]=1;slow.values[f]=0;
    await keep(500);eq(slow.s.side,null);
    slow.values[vehicle].lights.unknown[1]=0;
    await keep(1480);
    eq(slow.calls.filter(x=>x==='statusIndicate').length,1);
    done({statusIndicateDirection:2});await new Promise(resolve=>setImmediate(resolve));
    eq(slow.snap().rows[3].access.reads,1);eq(slow.s.side,null);
    eq(slow.snap().fields.changed.some(r=>r.path.endsWith('unknown[1]') && r.returns===1),true);
    await keep(3500);
    done(2);await new Promise(resolve=>setImmediate(resolve));eq(slow.snap().rows[3].access.readError,'Ответ позже 3000 мс');
    await keep(3200);slow.cd.statusIndicate(1);done(2);await new Promise(resolve=>setImmediate(resolve));
    eq(slow.snap().rows[3].last.code,'1');
    await keep(400);slow.s.monitor.clear();done(2);await new Promise(resolve=>setImmediate(resolve));
    eq(slow.snap().rows[3].last,null);
    await keep(200);slow.s.reader.diagnostic(false);done(2);await new Promise(resolve=>setImmediate(resolve));
    eq(slow.snap().rows[3].last,null);
    await keep(200);slow.c._away=true;slow.s.stop();slow.s.reader.update();done(2);await new Promise(resolve=>setImmediate(resolve));
    eq(slow.snap().rows[3].last,null);eq(slow.pending.size,0);
    const retry=await rig({[f]:get});
    const delays=[];
    retry.values[f]=timeout=>{
        delays.push(timeout);
        if(timeout===400)throw Error('fast timeout');
        return Promise.resolve(7);
    };
    retry.s.reader.diagnostic(true);
    await retry.advance(900);
    eq(delays,[400,3000]);eq(retry.s.side,null);
    eq(retry.snap().rows[0].left.code,'7');eq(retry.c._turn,undefined);
    const p=await rig({statusIndicate:get});
    await p.advance(1000);eq(p.calls,[]);
    p.values.statusIndicate=2;p.h.IndicatorSteeringColumn(2);
    await p.advance(280);eq(p.s.source,null);
    p.values.statusIndicate=0;await p.advance(50);
    eq(p.s.source,'CDS2');eq(p.c._turnPhase,false);eq(p.s.fromRead,true);
    await p.advance(370);eq(p.c._turnPhase,false);
    p.values.statusIndicate=2;await p.advance(50);
    eq(p.c._turnPhase,true);
    await p.advance(100);eq(p.s.count,2);eq(p.s.period,700);eq(p.s.periodKnown,true);
    p.h.IndicatorSteeringColumn(0);eq(p.c._turn,null);eq(p.pending.size,0);
    const stopped=p.calls.length;await p.advance(1000);eq(p.calls.length,stopped);
    p.prefs.turnSync=false;p.h.IndicatorSteeringColumn(2);await p.advance(300);
    eq(p.calls.length,stopped);p.s.stop();
    const steady=await rig({statusIndicate:get});
    steady.values.statusIndicate=1;steady.h[f](7);await steady.advance(1500);
    eq(steady.s.source,null);eq(steady.s.count,0);
    eq(steady.calls.length<=30,true);steady.s.stop();
    // Red hazards can run with both ordinary turn glow and its timing off.
    const hz=await rig({statusIndicate:get});
    hz.prefs.turnGlow=false;
    hz.prefs.hazardRed=true; hz.prefs.turnSync=false;
    hz.s.reader.update();
    hz.h[f]('WARNBLINKEN_MANUELL');
    for(let i=0;i<5;i++){
        hz.values.statusIndicate=3;await hz.advance(300);
        eq(hz.c._turnPhase,true);
        hz.values.statusIndicate=0;await hz.advance(400);
        eq(hz.c._turnPhase,false);
    }
    eq(hz.s.source,'CDS2');eq(hz.s.fromRead,true);eq(hz.s.hazardPeriod,700);
    hz.h[f](0);eq(hz.pending.size,0);
    const dual=await rig({Indicators:get,statusIndicate:get});
    dual.values.Indicators=1;
    dual.h[f](7);
    for(let i=0;i<4;i++){
        dual.values.statusIndicate=1;await dual.advance(300);
        dual.values.statusIndicate=0;await dual.advance(400);
    }
    eq(dual.s.source,'CDS2');eq(dual.s.fromRead,true);
    eq(dual.s.rhythm.stable,true);eq(dual.s.rhythm.ms,700);
    eq(dual.calls.length<=56,true);
    dual.h[f](0);eq(dual.pending.size,0);
    const stale=await rig({statusIndicate:get});
    stale.values.statusIndicate=()=>new Promise(resolve=>{finish=resolve;});
    stale.h[f](7); const flight=stale.advance(1);
    stale.h[f](8);finish(1);await flight;
    eq(stale.s.sampleRise,null);eq(stale.s.side,'right');
    stale.values.statusIndicate=Error('timeout');await stale.advance(900);
    eq(stale.calls.length,2);eq(stale.s.source,null);
    stale.s.stop();eq(stale.pending.size,0);
    const events=await rig({statusIndicate:both});
    events.h[f](7); events.cd.statusIndicate(1);await events.advance(300);
    events.cd.statusIndicate(0);eq(events.c._turnPhase,false);
    eq(events.calls,[]);events.s.stop();
    for(const description of [both,{getter:{id:39},event:{id:32807}}]){
        const silent=await rig({statusIndicate:description});
        silent.h.IndicatorSteeringColumn(8);
        for(let i=0;i<7;i++){
            silent.values.statusIndicate=1;await silent.advance(320);
            silent.values.statusIndicate=0;await silent.advance(380);
        }
        eq(silent.s.learned,700);eq(silent.s.source,'CDS2');
        eq(silent.s.fromRead,true);
        silent.cd.statusIndicate(1);eq(silent.s.fromRead,false);
        const n=silent.calls.length;
        await silent.advance(310);silent.cd.statusIndicate(0);
        await silent.advance(390);silent.cd.statusIndicate(1);
        eq(silent.calls.length,n);
        silent.h.IndicatorSteeringColumn(0);eq(silent.pending.size,0);
    }
    // Sampled ON edges alternate between 650 and 700 ms. The combined
    // interval is a better estimate than either single sample.
    const sampled=await rig({statusIndicate:get});
    sampled.h.IndicatorSteeringColumn(8);
    for(const period of [650,700,650,650,700,650,650]){
        sampled.values.statusIndicate=1;await sampled.advance(300);
        sampled.values.statusIndicate=0;await sampled.advance(period-300);
    }
    eq(sampled.s.learned,667);
    sampled.s.stop();
    const late=await rig({statusIndicate:both});
    late.h.IndicatorSteeringColumn(8);
    late.values.statusIndicate=1;await late.advance(300);
    late.values.statusIndicate=0;await late.advance(338);
    eq(late.c._turnPhase,false);
    late.cd.statusIndicate(1);
    eq(late.c._turnPhase,true);eq(late.s.periodKnown,false);
    // The following OFF comes from a backup read alone. The second ON
    // notification must not be discarded as a duplicate of the first.
    await late.advance(580);eq(late.c._turnPhase,false);
    await late.advance(58);late.cd.statusIndicate(1);
    eq(late.c._turnPhase,true);eq(late.s.period,638);eq(late.s.fromRead,false);
    late.s.stop();
    // Error kinds must be unambiguous. No raw fields or native error text
    // can leak to either the gesture trace or the standalone notice.
    for(const [response,kind] of [
        [null,'empty'],[Error('timed out secret'),'timeout'],
        [{code:'ETIMEDOUT',message:'secret'},'timeout/ETIMEDOUT'],
        [{code:'EACCES',message:'secret'},'exception/EACCES'],
        [{code:'secret',message:'private'},'exception'],
        [{errno:32,message:'private'},'exception/32']
    ]){
        const test=await rig({statusIndicate:get}), notices=[],parts=[];
        test.s.trace.notice=(k,v)=>{if(k==='read3')notices.push(k+'='+v);};
        test.s.trace.add=(k,v)=>{if(k==='readError')parts.push(k+'='+v);};
        test.values.statusIndicate=()=>response===null?null:Promise.reject(response);
        test.h.IndicatorSteeringColumn(8);
        await test.advance(2999);
        eq(test.calls.length,1);
        eq(parts,['readError=3/'+kind+'/0/100']);
        eq(notices,['read3=CDS2/live/'+kind+'/0/100']);
        eq(test.s.source,null);
        test.s.stop();eq(test.pending.size,0);
    }
    const over=await rig({statusIndicate:get}),notice=[];
    over.s.trace.notice=(k,v)=>{if(k==='read3')notice.push(v);};
    over.values.statusIndicate=()=>new Promise(resolve=>{finish=resolve;});
    over.h.IndicatorSteeringColumn(8);
    const overFlight=over.advance(1);
    await over.advance(136);finish(1);await overFlight;
    eq(notice,['CDS2/live/late/136/100']);eq(over.s.source,null);
    over.s.stop();

    for(const mode of ['reply','timeout','cancel','event']){
        const x=await rig({statusIndicate:get}),timeouts=[],details=[];
        x.s.trace.notice=(k,v)=>{if(k==='read3')details.push(v);};
        x.values.statusIndicate=limit=>{
            timeouts.push(limit);
            if(limit===100)return Promise.reject(Error('timeout'));
            if(mode==='timeout')return Promise.reject(Error('ETIMEDOUT'));
            if(mode==='cancel')x.s.stop();
            if(mode==='event')x.cd.statusIndicate(1);
            return {statusIndicateDirection:1,statusIndicateDirectionStop:1};
        };
        x.h.IndicatorSteeringColumn(8);
        await x.advance(6000);eq(timeouts,[100,100]);
        await x.advance(240);eq(timeouts,[100,100,500]);
        eq(x.s.source,mode==='event'?'CDS2':null);
        eq(x.s.monitor.rows[3].reads,0);
        if(mode==='reply'||mode==='timeout'){
            eq(details[2],'CDS2/probe/'+mode+'/0/500');
            await x.advance(7100);eq(timeouts,[100,100,500,100,100]);
        }else eq(details.length,2);
        x.s.stop();eq(x.pending.size,0);
    }
    console.log('PASS direct turn reader: '+checks+' checks');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
