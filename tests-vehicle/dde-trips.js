'use strict';
// Offline replay through the built app. No vehicle IPC.
const assert=require('assert'), fs=require('fs'), path=require('path');
const stage=path.resolve(__dirname,'../dist/live_data');
const load=id=>require(path.join(stage,'source/javascript',id));
const B=load('b57'), Trips=load('trips').Trips, dash=load('dashboard');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const dir=fs.mkdtempSync(path.join(stage,'dde-trips-'));
const warnings=[], calls=[], timers=[], signals={}, panic=[], changes=[];
let now=1798002729339, visible=false, frame, last, lastTrip, cds, failIdentity=true;
let answer='624456000d', blocked=null;
Date.now=()=>now;
global.setInterval=(cb,ms)=>{timers.push([ms,cb]);return {unref(){}};};
fs.writeFileSync(path.join(dir,'trips.json'),JSON.stringify({v:2,price:92,currency:'RUB'}));
fs.writeFileSync(path.join(dir,'signals.json'),JSON.stringify({source:'OBD 5E',fuelK:0.0036}));
const hu=require('../kit/tools/hu-stub').headUnit(stage,{fresh:true,dataDir:dir,
    log:{info(){},debug(){},warn:s=>warnings.push(s),error:s=>warnings.push(s)}});
load('kit/readonly-diag').ReadOnlyDiag=class {
    async init(){this.stats={};this.available=true;}
    wake(){} cancel(){} silent(){return false;}
    async discover(){calls.push('unexpected full scan');return new Map();}
    async physical(){calls.push('unexpected OBD');return null;}
    async read(addr,did){
        calls.push([addr,did,now]);
        if(did===0xf150)return Buffer.from(failIdentity?'62f1500f1f':'62f1500f1fe8','hex');
        if(blocked)await blocked;
        return answer && Buffer.from(answer,'hex');
    }
};
const saved=Trips.prototype.feed;
Trips.prototype.feed=function(t,x){const out=saved.call(this,t,x);lastTrip=this.cur;return out;};
const draw=dash.draw;
dash.draw=(cv,t,g,d)=>{last=d;return draw(cv,t,g,d);};
const labels=[],canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    const cv=canvas(w,h), text=cv.text;
    labels.length=0;
    cv.text=function(s){labels.push(s);return text.apply(this,arguments);};
    return cv;
};
hu.ctx.widget=null;
Object.assign(hu.settings.values,{trips:true,injectionLog:false,autoScan:false,demo:'off',language:'ru',currency:'RUB'});
hu.settings.onChange=f=>changes.push(f);
hu.ctx.onPanic=f=>panic.push(f);
hu.ctx.signals.hasNative=()=>true;
hu.ctx.signals.watch=async(i,n,h,log,opts)=>{
    Object.assign(signals,h);
    if(h.statusEngineStatus)cds=opts;
    return {iface:i,available:true,shutdown(){}};
};
hu.ui.isVisible=n=>visible&&n==='MAIN';
hu.ui.text=hu.ui.selected=()=>{};
hu.ui.image=async(n,c)=>{frame=c;};
function set(k,v){hu.settings.values[k]=v;changes.forEach(f=>f(k));}
function status(on=true){
    signals.statusEngineStatus({statusEngineRunDrive:on?'MOTOR_LAEUFT':'MOTOR_AUS'});
    signals.statusCarSpeed2({speedVehicleCentreOfGravity:3200});
}
function tick(ms){
    now+=ms;
    for(const [d,cb] of timers)if(d===100||d===500)cb();
}
async function render(tab){
    visible=true;
    hu.display.onTab(tab);
    tick(0);
    await hu.loopFn();
}
function save(name){
    if(!process.env.G32_PREVIEW)return;
    const c=new (load('kit/canvas').Canvas)(1600,520);
    load('kit/record').play(frame.words(),c);
    c.text('СТЕНД',1500,28,18,'#ffb060',{literal:true});
    fs.writeFileSync(path.join(process.env.G32_PREVIEW,name+'.png'),c.png());
}
async function expect(count){
    for(let i=0;i<80&&calls.length<count;i++)await delay(10);
    await delay(55);
    assert.strictEqual(calls.length,count,JSON.stringify({calls,warnings}));
}
async function run(){
    assert(B.fuelIdentity([98,241,80,15,31,232]));
    for(const s of ['62f1500f1fe8ff','62f1500f1f','62f1500f1fe9','62f1510f1fe8','7f2231'])
        assert(!B.fuelIdentity(Buffer.from(s,'hex')));
    hu.start(); await delay(20); tick(0); await delay(30);
    // Refresh only the two trip inputs on their existing subscriptions.
    const sig=load('signals');
    for (const [factory,id,interval,packet] of [
        ['runningReader','running',10000,{statusEngineRunDrive:'MOTOR_LAEUFT'}],
        ['speedReader','speed',3000,{speedVehicleCentreOfGravity:3200}]
    ]) {
        const item=sig.ITEMS[id], key=item.i+' '+item.f, seen=[];
        const reader=sig[factory]({[key]:{v:packet,t:0}},(i,f,v)=>seen.push([i,f,v]),{info(){}});
        const subs=[{iface:item.i,available:true,proxy:{getValue:f=>{assert.strictEqual(f,item.f);return packet;}}}];
        await reader(subs,interval-1);assert.deepStrictEqual(seen,[]);
        await reader(subs,interval);assert.deepStrictEqual(seen,[[item.i,item.f,packet]]);
    }
    await expect(0);
    status(); await expect(1);
    assert.strictEqual(calls[0][1],0xf150);
    failIdentity=false;
    tick(14999); await expect(1);
    tick(1); await expect(3);
    assert.deepStrictEqual(calls.map(r=>r[1]),[0xf150,0xf150,0x4456]);
    // Hidden recording, injection recorder disabled, no full scan and no OBD 5E.
    tick(500);tick(499);await expect(3);
    assert(lastTrip.src['DDE 4456']);
    assert(Math.abs(lastTrip.dde.l-0.65*499/3600000)<1e-10);
    answer='6244560064';tick(1);await expect(4);
    await render(0);
    assert.strictEqual(last.instant,null,'stale speed must not convert l/h into l/100 km');
    status();tick(0);await hu.loopFn();
    assert.deepStrictEqual([last.dde,last.flow,last.instant,last.perHour],[true,5,10,false]);
    assert(labels.includes('5,00 л/ч') && labels.includes('10,0 л/100 км'));
    await render(1);await expect(4);
    assert(labels.includes('5,00 л/ч') && labels.includes('10,0 л/100 км'));
    assert(labels.some(x=>/^По замерам DDE.*есть пропуски/.test(x)));
    save('trip-dde');
    await render(0);
    answer='6244560000';tick(1000);await expect(5);tick(1);await hu.loopFn();
    assert.strictEqual(last.flow,0);
    assert.strictEqual(last.instant,0);
    answer=null;tick(1000);await expect(6);tick(1);await hu.loopFn();
    assert.strictEqual(last.flow,null);
    const litres=lastTrip.dde.l;
    tick(2000);await expect(6);assert.strictEqual(lastTrip.dde.l,litres);
    status(false);tick(3000);await expect(6);
    status();answer='624456000d';await expect(7);tick(100);await hu.loopFn();
    assert.strictEqual(last.flow,0.65);
    cds.onService('offline');tick(1500);await expect(7);await hu.loopFn();
    assert.strictEqual(last.flow,null);
    visible=false;set('trips',false);status();tick(1100);await expect(7);
    set('demo','on');set('trips',true);tick(1050);await expect(7);
    set('demo','off');panic.forEach(f=>f(true));tick(1500);await expect(7);
    panic.forEach(f=>f(false));status();await expect(9);
    assert.strictEqual(calls[7][1],0xf150);
    let release;
    blocked=new Promise(r=>{release=r;});
    tick(1100);await expect(10);
    panic.forEach(f=>f(true));release();await delay(75);
    tick(1000);await expect(10);
    blocked=null;answer='7f2231';panic.forEach(f=>f(false));await expect(11);
    tick(17000);status();await expect(11);
    assert(calls.every(r=>r[0]===18 && [0xf150,0x4456].includes(r[1])));
    assert.deepStrictEqual(warnings,[]);
    const tr=new Trips({v:2,price:92,currency:'RUB'},'RUB');
    const moving={speed:50,lph:5,src:'DDE 4456',running:'running'};
    for(let i=0;i<=7200;i++)tr.feed(now+i*500,moving);
    assert(Math.abs(tr.cur.dde.km-50)<1e-8 && Math.abs(tr.cur.dde.l-5)<1e-8);
    assert(Math.abs(tr.cost(tr.cur)-460)<1e-7);
    // Replay the complete simulated hour in the trip header and retain BMW's
    // separate, independent STARTOFDRIVING readout underneath it.
    set('demo','on');set('demo','off');status();answer='6244560064';
    await expect(13);
    signals.statusBordcomputerTravelStart({yearDepartureBC:2026,monthDepartureBC:12,dayDepartureBC:23,hourDepartureBC:7,minuteDepartureBC:50});
    signals.statusBordcomputerTravelData({rideDurationHours:1,rideDurationMinutes:49,wayPassed:90});
    signals.bcDataAll({activeResetLogic:4,bcUnits:{consumption:'CONSUMPTION_KM',tachoDigital:'KILOMETERS'},
        bcData:[{resetOption:'STARTOFDRIVING',dateTimeReset:{year:26,month:12,day:23,hour:7,minute:50,second:26},
            dateTimeTrip:{day:0,hour:1,minute:49,second:16},speedAverage:512,consumptionCombustionAverageDigit:99}]});
    tick(0);
    Object.assign(lastTrip,tr.cur,{start:now-3600000,end:now});
    await render(1);
    assert(labels.some(x=>/^По замерам DDE.*5,00 л.*50,0 км.*10,0 л\/100 км.*460 руб\./.test(x)));
    assert(labels.includes('9,9') && labels.includes('8,91'));
    save('trip-hour');
    status(false);await render(0);
    assert.strictEqual(last.flow,null);
    const restored=new Trips(JSON.parse(JSON.stringify(tr.toJSON())),'RUB');
    restored.feed(now+3610000,moving);
    assert.strictEqual(restored.cost(restored.cur),null);
    assert.strictEqual(restored.cur.dde.l,tr.cur.dde.l);
    const finished=restored.finish();
    assert.strictEqual(finished.src,'DDE 4456');
    assert.strictEqual(finished.dde.ms,3600000);
    console.log('DDE 4456: hidden identification, shared rate, zero, expiry, trips, gaps, panic and rejection OK');
}
run().then(()=>process.exit(0),e=>{console.error(e.stack,calls.slice(-12),warnings,labels.slice(0,22));process.exit(1);});
