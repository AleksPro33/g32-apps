'use strict';
const assert=require('assert'),path=require('path');
const {report}=require(path.resolve('dist/g32_chassis/source/javascript/review'));
const first={unit:'HSR',run:5000,at:5100,ms:100,speed:30,target:-0.57,actual:-0.53,lagLow:0,lagHigh:348};
const row=x=>Object.assign({},first,x);
const second=row({at:5500,ms:500,actual:0.11,target:0.1,lagLow:null,lagHigh:null});
for(const name of ['general','fast','wheels']) assert.strictEqual(report(name,[]).count,0);
const snap=report('general',[first,second,row({at:11000,actual:null})]);
assert(!snap.last && snap.peak===first && snap.pairs===2 && snap.moving===2);
assert.strictEqual(report('general',[first,row({at:67000,speed:0})]).count,1);
assert.strictEqual(report('general',[second,first]).count,1);
const direct=report('fast',[first,row({unit:'EPS',at:5300,ms:300,cut:true}),second]);
assert.strictEqual(direct.intervals,400);assert.strictEqual(direct.events,1);
assert.strictEqual(direct.last.lagLow,0);assert.strictEqual(direct.peak.actual,-0.53);
for(const x of [{run:5100},{at:4000},{ms:50},{ms:12000,at:17000},{at:45000}]) {
    const s=report('fast',[first,Object.assign({},second,x)]);
    assert(!s.last && s.count===1 && s.peak.actual===0.11);
}
for(const x of [{lagHigh:-1},{lagLow:600},{lagHigh:null},{cut:true},{actual:null},{lagHigh:0}])
    assert(!report('fast',[row(x)]).last);
const w={at:10000,DBE4At:9950,wheels:[10,11,12,10],wheelQuality:[80,80,80,80],modeAt:9850,modeCode:0};
const b=x=>Object.assign({},w,x);
const wheels=report('wheels',[w,b({at:10500}),b({at:11000,DBE4At:10900,wheels:[1,8,3,7],modeCode:1}),
    b({at:12300,DBE4At:12200,wheels:[100,null,0,100]}),b({at:12400,DBE4At:12400,wheelQuality:[80,50,80,80]})]);
assert.strictEqual(wheels.frames,2);assert.strictEqual(wheels.peak.spread,7);
assert.strictEqual(wheels.typical,4.5);assert.deepStrictEqual(wheels.peak.wheels,[1,8,3,7]);
assert.deepStrictEqual(wheels.modes,[0]);
console.log('PASS review: isolated segments, sleep, resets, separate sources, no stale lag, deduplicated and qualified wheels');
