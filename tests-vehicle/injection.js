'use strict';
const fs=require('fs'), path=require('path'), assert=require('assert');
const stage=path.resolve(__dirname,'../dist/live_data');
const I=require(path.join(stage,'source/javascript/injection'));
const eq=assert.strictEqual;
eq(require(path.join(stage,'source/package.json')).mguAppStartType,'autostart');
const t=Date.UTC(2026,11,28,5,45);
function bc(at,km,avg=8) {
    return {start:'28.12.2026  08:32:10',activeDrive:true,precise:true,sampleAt:at,distanceAt:at,km,avg};
}
// Join an existing trip. Only 24 km of its 44 km are in the counter trace.
const r=new I.Recorder();
for(let i=0;i<=36000;i++){
    const at=t+i*100;
    r.feed((3000+50*i)%65536,at);
    if(i%5===0) r.tick(at,i%150===0?bc(at,20+i/1500):null,i>0);
}
const current=r.data.current, c=current.comparison;
eq(current.count,1800000); eq(current.wraps,27); eq(current.samples,36001);
eq(current.maxGap,100); eq(current.points.length,60);
assert(Math.abs(c.estimate-0.00384)<1e-10 && c.low<c.estimate && c.high>c.estimate);
assert(Math.abs(c.litres-1.92)<1e-10);
const restored=new I.Recorder(JSON.parse(JSON.stringify(r.data)));
eq(restored.data.current,null); eq(restored.data.segments[0].endReason,'restart');
r.tick(t+3601600,null,false);
eq(r.data.current,null); eq(r.data.segments[0].endReason,'gap');
for (const [raw,dt,why] of [[65535,100,'invalid'],[NaN,100,'invalid'],[null,100,'invalid'],
    [0,100,'jump'],[120,1501,'gap'],[120,-1,'clock']]) {
    const x=new I.Recorder();
    x.feed(10000,t); x.tick(t,bc(t,0),true); x.feed(raw,t+dt);
    eq(x.data.current,null); eq(x.data.partial[0].endReason,why); eq(x.data.partial[0].count,0);
}
for (const invalid of [{activeDrive:false},{avg:null},{avg:0},{precise:false},{sampleAt:t-1501},{distanceAt:t-5000}]) {
    const x=new I.Recorder();
    x.feed(100,t); x.tick(t,Object.assign(bc(t,45),invalid),true);
    assert(!x.data.current.from);
}
for (const change of [{start:'new'},{km:9},{activeDrive:false}]) {
    const x=new I.Recorder();
    x.feed(65486,t); x.tick(t,bc(t,10),true);
    x.feed(0,t+76); eq(x.row.count,50); eq(x.row.wraps,1);
    x.tick(t+76,Object.assign(bc(t+76,10),change),true);
    eq(x.data.current,null); eq(x.data.partial.length,1);
}
assert(!I.compare({km:240,avg:8,count:0,at:t},{km:250,avg:8,count:10000,at:t+600000}));
const partial=new I.Recorder();
for(let i=0;i<20;i++) {
    partial.feed(10,t+i*3000); partial.tick(t+i*3000,null,true);
}
eq(partial.data.partial.length,8);
const file='injection-check.json', tmp=()=>fs.mkdtempSync(path.join(stage,'injection-'));
const warnings=[], keys=[], panic=[], fields={}, opts={}, settings={trips:true,demo:'off'};
const ctx={app:{startReason:'AUTOSTART'},dataDir:tmp(),log:{warn:s=>warnings.push(s),info(){}},
    settings:{get:k=>settings[k],onChange:f=>keys.push(f)},onPanic:f=>panic.push(f),
    signals:{hasNative:()=>true,watch:async(i,n,h,l,o)=>{
        assert(!/tasu/i.test(i)); eq(o.latestOnly,true);
        fields[i.split('.').pop()]=h; opts[i.split('.').pop()]=o;
        return {shutdown:async()=>{}};
    }}};
const set=(k,v)=>{settings[k]=v;keys.forEach(fn=>fn(k));};
const read=()=>JSON.parse(fs.readFileSync(path.join(ctx.dataDir,file),'utf8'));
let now=t,timer;
Date.now=()=>now;
global.setInterval=(cb,ms)=>{eq(ms,500);timer=cb;return cb;};
global.clearInterval=()=>{timer=null;};
I.background(Object.assign({},ctx,{app:{rhmiApplication:{}}}));
I.background(Object.assign({},ctx,{app:{startReason:'CONFIG_STATE'}}));
eq(keys.length,0);
I.background(ctx);
eq(Object.keys(fields).length,6);
function send(i){
    now=t+i*100;
    fields.CDS2.statusInjectionVolume({injectionVolumeFuelEngine:(1000+50*i)%65536});
    if(i%10) return;
    fields.Vehicle2.statusCarSpeed2({speedVehicleCentreOfGravity:i?1500:0});
    const seconds=i/10, km=Math.round(i/150)/10, minutes=Math.floor(seconds/60);
    fields.KombiIF.statusBordcomputerTravelStart({yearDepartureBC:2026,monthDepartureBC:12,dayDepartureBC:28,
        hourDepartureBC:8,minuteDepartureBC:45});
    fields.KombiIF.statusBordcomputerTravelData({rideDurationHours:0,rideDurationMinutes:minutes,wayPassed:Math.round(km)});
    fields.ResetLogic2.bcDataAll({activeResetLogic:4,bcUnits:{consumption:'CONSUMPTION_KM',tachoDigital:1},
        bcData:[{resetOption:4,dateTimeReset:{day:28,month:12,year:26,hour:8,minute:45,second:0},
            dateTimeTrip:{day:0,hour:0,minute:minutes,second:seconds%60},consumptionCombustionAverageDigit:80}]});
    fields.ConsumptionHistory2.unitDistance('KM');
    fields.ConsumptionHistory2.counterDistance(Math.round(km*10));
    timer();
}
send(0);
assert(!fs.existsSync(path.join(ctx.dataDir,file)));
for(let i=1;i<=18000;i++)send(i);
const old=fields.CDS2;
set('injectionLog',false);
eq(timer,null);
const d=read();
eq(d.segments.length,1); eq(d.segments[0].count,900000);
assert(Math.abs(d.segments[0].comparison.estimate-0.00384)<1e-10);
eq(d.segments[0].endReason,'disabled');
set('injectionLog',true); old.statusInjectionVolume({injectionVolumeFuelEngine:200});
panic.forEach(fn=>fn(true)); eq(timer,null);
panic.forEach(fn=>fn(false)); assert(timer);
set('demo','on'); eq(timer,null); set('demo','off'); assert(timer);
set('trips',false); eq(timer,null);
assert(!fs.existsSync(path.join(ctx.dataDir,'signals.json')));
eq(warnings.length,0);
const bad=Object.assign({},ctx,{dataDir:tmp()});
const corrupt=path.join(bad.dataDir,file);
fs.writeFileSync(corrupt,'{');
const log=I.open(bad);
assert(!log.active()); log.stop('exit');
eq(fs.readFileSync(corrupt,'utf8'),'{'); eq(warnings.length,1);
console.log('PASS 36001 counter samples, 27 wraps, 24 km, partial period, bad frames, headless recording and restart');
