'use strict';
// Entire staged application. All services are fakes, including Comfort.
const path=require('path'),fs=require('fs'),assert=require('assert');
process.env.MGU_RENDERER='software';
const out=path.resolve(__dirname,'../preview/mgu-090');
if(!fs.existsSync(out))fs.mkdirSync(out);
const root=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=name=>require(path.join(root,'source/javascript',name));
const {items,optional,inspect,profile}=app('capability-map');
const caps=app('capabilities'), report=app('capability-report'), comfort=app('comfort-probe');
const {headUnit}=require('../kit/tools/hu-stub'), {sample,Fake}=require('./comfort');
const manifest=require(path.join(root,'source/manifest.json'));
const eq=assert.deepStrictEqual, cfg={}, events={}, calls=[];
const meta={interfaces:{},datatypes:{Seat:{members:[{name:'upperBackrest'},{name:'lumbar',dataRef:'Seat'}]}}};
for(const [iface,name,source] of items){
    const entry=meta.interfaces[iface]||(meta.interfaces[iface]={fields:{},methods:{}});
    if(source==='monitor'||source==='observe'){
        const f={getter:{id:1},notifier:{}};
        if(name==='statusSeatAdjustment')f.dataRef='Seat';
        entry.fields[name]=f;
        const config=cfg[iface]||(cfg[iface]={fields:{}});
        config.fields[name]=f;
        eq(manifest.proxies[iface].attributes[name],'rs');
    }else if(name==='getCurrentPosition')entry.methods[name]={};
    else if(name==='seatMassageFL'||name==='operationStratificationSeatHeating')entry.fields[name]={setter:{}};
}
meta.interfaces[optional[0]].fields.statusAdjustmentLumbarRR={};
for(const iface of Object.keys(cfg))for(const k of Object.keys(cfg[iface].fields))eq(manifest.proxies[iface].attributes[k],'rs');
const data=inspect(meta);
eq(data.hints,5);eq(data.codes.slice(14,19),[9,9,0,0,16]);
eq(inspect({interfaces:{[items[0][0]]:{fields:[{name:items[0][1],notifier:{},setter:null}]}}}).codes[0],5);
eq(inspect({interfaces:{[optional[0]]:{fields:{statusAdjustmentLumbarRR:{},statusThighSupportRear:{}}}}}).hints,0);
eq(profile({loadConfig(){throw Error('missing');}}).filter(Boolean).length,0);
assert.throws(()=>report.decode('junk'));
function file(error,size,text,live=true){
    let state,reads=0;
    caps.catalog((s,m)=>{state=s;if(s==='ok')eq(m,data);},()=>live,{
        stat(p,fn){fn(error,{isFile:()=>true,size});},
        readFile(p,enc,fn){reads++;fn(null,text);}
    });
    return [state,reads];
}
eq(file({code:'EACCES'}),['denied',0]);eq(file({code:'ENOENT'}),['missing',0]);
eq(file(null,40000000),['large',0]);eq(file(null,7,'{}'),['format',1]);
eq(file(null,3,'bad'),['format',1]);eq(file(null,3,'bad',false),[undefined,0]);
eq(file(null,800,JSON.stringify(meta)),['ok',1]);
let t=1000, state='ok', attempts=0, capture, recorder, socket, visible, focus, panic, readCount=0, last;
const create=caps.create, original=comfort.create;
Date.now=()=>t;
caps.create=(a,b,c,changed)=>{
    last=create(a,b,c,changed,()=>t,(done,alive)=>{
        readCount++;
        if(state!=='timeout'&&alive())done(state,state==='ok'?data:null);
    });
    return last;
};
comfort.create=fn=>original(fn,()=>{attempts++;return socket=new Fake();},()=>t);
const hu=headUnit(root,{fresh:true,dataDir:out,image(name,cv){
    if(capture){
        cv.roundRect(787,2,292,32,10,'#412c17');
        cv.text('Тестовые данные',933,26,22,'#ffc078',{align:'center',font:'label'});
        fs.writeFileSync(path.join(out,'cap-'+capture+'.png'),cv.png());
    }
}});
hu.ctx.signals={
    loadConfig(iface){return cfg[iface];},
    async watch(iface,id,handlers){
        eq(id,'1');Object.assign(events,handlers);
        const sub={iface,available:true,shutdown(){this.closed=true;}};
        calls.push(sub);return sub;
    },
    set(){throw Error('write');},call(){throw Error('method');}
};
hu.ui.isVisible=hu.ui.hasFocus=()=>true;
hu.ui.onVisible=fn=>{visible=fn;};hu.ui.onFocus=fn=>{focus=fn;};hu.ctx.onPanic=fn=>{panic=fn;};
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>recorder=canvas(w,h);
const find=id=>recorder.targets.find(x=>x.key===id);
async function run(id,name){
    capture=name;t+=650;
    if(id&&hu.handlers[id])hu.handlers[id]();
    else if(id){const x=find(id);assert(x,id);x.run();}
    await Promise.resolve();
    await hu.loopFn();
    for(const x of recorder.targets)assert(x.y>=38&&x.y+x.h<=520&&x.x>=0&&x.x+x.w<=1600,x.key);
}
async function test(){
    hu.start();await Promise.resolve();
    eq(calls.length,2);
    events.statusSeatClimatePS(3);
    await run('BTN_DIAG','entry');
    await run('cap-open','intro');
    eq(attempts,0);eq(readCount,0);
    const start=find('cap-start');
    await run('cap-start','running');start.run();
    eq(attempts,1);eq(readCount,1);eq(calls.length,4);
    assert(!find('cap-start'));
    const packet=sample();
    packet.state.seats.wheel=true;packet.state.seats.exit={driver:true};
    socket.emit('data',JSON.stringify(packet)+'\n');
    assert(socket.gone);
    events.statusSeatHeatingDR(0);events.statusSeatHeatingPS(0);
    events.statusSeatClimateDR('STUFE_2');
    events.statusSeatMassageFL({statusMassageFLH:'SIGNAL_UNBEFUELLT',statusIntensityPneumaticSeatFLH:'STUFE_1'});
    events.statusSeatMassageFR({statusMassageFRH:'SIGNAL_UNBEFUELLT',statusIntensityPneumaticSeatFRH:'RESERVIERT'});
    events.statusSeatAdjustmentDR({switch:'PRESSED',private:'NEVER_EXPORT_ME'});events.statusSeatAdjustmentPS(null);
    events.statusConfigSMFAMode(false);events.statusMemoryModeDR(0);
    t+=8100;await run(null,'signals');
    const d=last.view().report;
    eq(d.seen.slice(0,14),[2,2,2,2,0,1,1,0,0,1,1,0,0,0]);
    assert(calls.slice(2).every(s=>s.closed));
    events.statusSeatAdjustmentPS(1);eq(d.seen[7],0);
    eq(d.comfort.sides[0].axes,63);
    const payload=report.encode(d), summary=report.decode(payload);
    assert(payload.startsWith('G32/090/'));
    const previous=Object.assign({},summary);delete previous.check;
    for(const tag of ['060','070','080','081','082'])
        eq(report.decode(payload.split('/').slice(0,8).join('/').replace('G32/090/','G32/'+tag+'/')),previous);
    assert.throws(()=>report.decode(payload.slice(0,-1)+'V'));
    const evidence={input:6,blocked:true,feedback:{index:1,axis:'SHV',outcome:'timeout',sent:true}};
    const observed={rear:[{data:{known:true}},{data:{},stale:true}],online:true,modes:['AUTO','manual'],modeAge:3};
    const result=report.decode(report.encode(Object.assign({},d,{check:report.check(observed,evidence)}))).check;
    eq(result,{rear:['recognized','stale'],modes:['AUTO','manual'],modeAgeSeconds:3,lastInput:'manual-touch',lastAttempt:'timeout',
        sent:true,motionReported:false,sensorChanged:false,blocked:true,side:'passenger',axis:'SHV'});
    eq(summary.comfort.driver.axes,['SLV','SHV','LNV','SNV','KHV','STV']);
    eq(summary.fields[0].reply,'recognized');
    assert(summary.comfort.exitInfo && summary.comfort.wheelReported);
    assert(!JSON.stringify(summary).includes('NEVER_EXPORT_ME'));
    assert(!JSON.stringify(d).match(/NEVER_EXPORT_ME|34021|PRESSED|STUFE_/));
    for(const [i,name] of ['signals','drives','equipment','permission','qr'].entries())await run('cap-'+i,name);
    console.log('QR '+payload);
    await run('cap-back');
    eq(last.view().state,'idle');
    state='denied';t+=22000;
    await run('cap-open');await run('cap-start');
    socket.emit('error',{code:'EACCES'});
    events.statusSeatHeatingDR(2);
    t+=8500;await run(null,'denied');
    eq(last.view().report.catalog,'denied');
    eq(last.view().report.seen[0],2);eq(last.view().report.seen[1],0);
    await run('cap-3','no-catalog');
    state='timeout';await run('cap-start');t+=8500;await run(null);
    eq(last.view().report.catalog,'timeout');
    for(const stop of [()=>focus('MAIN',false),()=>panic(true),()=>visible('MAIN',false),()=>hu.handlers.BTN_MODE(),()=>hu.handlers.BTN_SEATS(),()=>find('cap-back').run()]){
        if(!find('cap-start')){await run('BTN_DIAG');await run('cap-open');}
        t+=22000;await run('cap-start');stop();await run(null);
        assert(socket.gone);eq(last.view().state,'idle');
        if(find('level-0')||recorder.targets.some(x=>x.key==='level-2'))await run('BTN_MODE');
        panic(false);focus('MAIN',true);visible('MAIN',true);await run('BTN_DIAG');
        if(!find('cap-open'))await run('BTN_MODE');
    }
    await run('BTN_MODE');assert(!find('cap-open'));
    console.log('Capabilities: staged UI, catalog failures, redaction, QR, 6 interruptions passed');
}
test().catch(e=>{if(last)last.clear();console.error(e);process.exitCode=1;});
