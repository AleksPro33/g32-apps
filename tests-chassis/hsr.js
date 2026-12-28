'use strict';
const assert=require('assert'),path=require('path');
const src=path.resolve('dist/g32_chassis/source/javascript');
const {Run}=require(src+'/steering'),{Reader,profiles}=require(src+'/reader');
const {report}=require(src+'/review');
const h=(run,start,end,target,actual)=> {
    const r={unit:'HSR',start,end,ms:end,at:10000+end,run:10000,speed:30,target,actual};
    run.add(r);return r;
};
const eps=(run,start,end)=>run.add({unit:'EPS',start,end,pinion:20});
for(const sign of [-1,1]) {
    // Both angles cross in one reply. Includes one EPS read in between.
    const run=new Run(),first=h(run,0,380,0,0);
    eps(run,405,805);
    const same=h(run,830,1220,sign*0.32,sign*0.23);
    assert(!same.cut && same.lagSame && same.lagLow===0 && same.lagHigh===1220);
    assert.strictEqual(run.period.HSR,840);
    const report1=report('fast',[first,same]);
    assert(report1.last.lagSame && report1.events===1 && report1.gaps===0);
    // Sampling every 100 ms. Crossings at 95 and 345 ms give 250 ms.
    const r=new Run();
    for(let i=0;i<=400;i+=100)
        h(r,i,i+10,i>=95?sign*0.25:0,i>=345?sign*0.23:0);
    assert(r.lag && !r.same && r.lag.low===190 && r.lag.high===410);
    assert(r.lag.low<=250 && r.lag.high>=250);
    // Adjacent reads on a busy queue can take more than 600 ms together.
    const q=new Run();h(q,0,370,0,0);h(q,560,1010,sign*0.35,0);
    assert(q.pending); h(q,1040,1450,sign*0.36,sign*0.31);
    assert(!q.same && q.lag.high===1450 && q.lag.low===0);
}
for(const mode of ['idle','long','pause','error','overlap','epsGap','reverse','early','clock','timeout']) {
    const r=new Run();h(r,0,360,0,0);
    h(r,390,770,mode==='early'?0.12:0.3,mode==='early'?0.25:0);
    if(mode==='pause') r.interrupt();
    if(mode==='error') r.interrupt('HSR');
    if(mode==='epsGap') eps(r,1100,1150);
    if(mode==='clock') h(r,790,NaN,0.3,0);
    if(mode==='timeout') for(let i=0;i<3;i++) h(r,800+420*i,1190+420*i,0.3,0);
    const start=({overlap:765,idle:1120,epsGap:1180,timeout:2060})[mode]||800;
    h(r,start,start+(mode==='long'?601:390),mode==='reverse'?-0.4:0.4,0.3);
    assert(!r.lag && !r.pending,mode);
}
const old=report('fast',[1,2,3].map(i=>({at:10000+i*900,ms:i*900,unit:'HSR',cut:true,
    run:10000,target:i===1?0:0.4,actual:i===1?0:0.4})));
assert(old.isolated && old.gaps===2 && !old.events);
assert.strictEqual(old.intervals,null);
const paused=new Run();
for(const end of [100,200,300]) h(paused,end-15,end,0,0);
assert.strictEqual(paused.frequency(300),10);
paused.interrupt();
assert.strictEqual(paused.frequency(301),null);
for(const end of [4200,4300]) {
    h(paused,end-15,end,0,0);
    assert.strictEqual(paused.frequency(end),null);
}
h(paused,4385,4400,0,0);
assert.strictEqual(paused.frequency(4400),10);
assert.strictEqual(report('fast',paused.lines.HSR).intervals,100);
assert.strictEqual(paused.frequency(6000),null);
const reader=new Reader({},{available:true});
reader.page=3;
reader.ids={HSR:profiles.HSR[1],EPS:profiles.EPS[1]};
for(const pending of [true,false]){
    reader.setFast(true);
    reader.waitingHSR=()=>pending;
    const trace=Array.from({length:20},()=>reader.plan(10)[0]).join(' ');
    assert.strictEqual(trace,((pending?'HSR HSR HSR HSR EPS ':'HSR HSR HSR EPS ').repeat(pending?4:5)).trim());
}
reader.due.DB57=Infinity;
for(let i=0;i<6;i++) assert.strictEqual(reader.plan(0)[0],'HSR');
delete reader.due.DB57;assert.strictEqual(reader.plan(0)[0],'EPS');
reader.due.DB33=Infinity;assert.strictEqual(reader.plan(0)[0],'EPS');
console.log('PASS HSR priority, bounded EPS deferral, both directions, 250 ms in bounds, same reply, gaps, cancellation and old archives');
