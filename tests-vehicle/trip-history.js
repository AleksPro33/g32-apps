'use strict';
const fs=require('fs'), path=require('path'), assert=require('assert');
const {History,open,saneTime}=require('../apps/live_data/trip-history');
const stamp=h=>'23.12.2026  '+('0'+h).slice(-2)+':50:26';
const b={start:stamp(7),hasBoard:true,precise:true,km:158.7,speed:62.8,avg:11.4,
    duration:'02:36:35',sampleAt:1,travelAt:1};
const x={speed:91,tank:17,price:92,currency:'RUB'};
const changed=(base,delta)=>Object.assign({},base,delta);
const h=new History(null,[]);
assert(!saneTime(Date.UTC(2179,5,5)));
assert(saneTime(Date.UTC(2026,11,23)));
for(const sample of [null,{hasBoard:false},{conflict:true},{km:null},
    {start:'05.06.2179  01:39:20'},{start:'23.12.2026  07:50'}]) {
    h.feed(sample && changed(b,sample),x);
    assert.strictEqual(h.current,null);
}
assert(h.feed(b,x));
assert.strictEqual(h.current.litres.toFixed(2),'18.09');
assert.strictEqual(h.current.cost.toFixed(0),'1664');
assert.strictEqual(h.current.tank0,null);
h.feed(changed(b,{precise:false,km:159}),changed(x,{speed:100}));
assert.strictEqual(h.current.km,158.7);
assert(h.feed(changed(b,{avg:null,speed:null}),x));
assert.strictEqual(h.current.avg,null);
assert.strictEqual(h.current.speed,null);
assert.strictEqual(h.current.litres,null);
assert.strictEqual(h.current.cost,null);
assert(h.feed(b,x));
assert.strictEqual(h.current.avg,11.4);
const next=changed(b,{start:stamp(11),duration:'00:00:10',km:0,avg:null,speed:0});
h.feed(next,x);
h.feed(changed(next,{sampleAt:2}),x);
assert.strictEqual(h.trips.length,0);
h.feed(b,x); // delayed mismatched start does not split a recording
h.feed(next,x);
h.feed(changed(next,{travelAt:2}),x);
assert.strictEqual(h.trips.length,0);
assert(h.feed(changed(next,{sampleAt:2,travelAt:2}),x));
assert.strictEqual(h.trips.length,1);
assert.strictEqual(h.trips[0].vmax,100);
assert.strictEqual(h.current.tank0,17);
assert.strictEqual(h.current.litres,null);
h.feed(b,x); h.feed(changed(b,{sampleAt:100,travelAt:100}),x);
assert.strictEqual(h.current.start,stamp(11));
const more=changed(next,{duration:'00:01:00',km:1.2,avg:0});
h.feed(more,changed(x,{tank:16}));
assert.strictEqual(h.current.litres,0);
assert.strictEqual(h.current.cost,0);
assert.strictEqual(h.current.tank1,16);
h.feed(changed(more,{km:1.3,avg:null}),x);
assert.strictEqual(h.current.litres,null);
h.feed(changed(more,{km:1.4,avg:9.9}),changed(x,{price:0}));
assert.strictEqual(h.current.cost,null);
assert(h.current.litres>0);

// On-disk restart, same BMW start, clock discontinuity, rollover through 30.
const dir=fs.mkdtempSync(path.resolve(__dirname,'../dist/live_data/bmw-test-'));
const file=path.join(dir,'bmw-trips.json');
const legacy=[{start:Date.UTC(2026,11,22),km:61.632,l:0,noFuelMs:1000,src:null}];
let warnings=0;
const log={warn(){warnings++;}};
let store=open(dir,legacy,log);
store.data.feed(b,x);
store.save(true);
store=open(dir,[],log);
assert.deepStrictEqual(store.data.legacy,legacy);
store.data.feed(changed(b,{km:159.2,duration:'02:37:05'}),x);
assert.strictEqual(store.data.current.km,159.2);
assert.strictEqual(store.data.trips.length,0);
for(let i=1;i<=32;i++) {
    const start=('0'+Math.ceil(i/2)).slice(-2)+'.01.2027  '+(i%2?'07':'17')+':00:00';
    const sample=changed(b,{start,km:i});
    store.data.feed(sample,x);
    store.data.feed(changed(sample,{sampleAt:2,travelAt:2}),x);
    store.save(true);
    store=open(dir,[],log);
}
assert.strictEqual(warnings,0);
assert.strictEqual(store.data.current.km,32);
assert.strictEqual(store.data.trips.length,30);
assert.strictEqual(store.data.trips[0].km,2);
assert.strictEqual(store.data.trips[29].km,31);
assert.deepStrictEqual(store.data.legacy,legacy);
assert(fs.statSync(file).size<20000);
fs.writeFileSync(file,'{damaged');
const bad=open(dir,legacy,log);
bad.data.feed(b,x); bad.save(true);
assert.strictEqual(warnings,1);
assert.strictEqual(fs.readFileSync(file,'utf8'),'{damaged');
console.log('BMW history: valid periods, partial data, fuel, clock, 32 restarts, archive and damaged storage OK');
