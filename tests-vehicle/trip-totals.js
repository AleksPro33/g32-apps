'use strict';
const assert=require('assert');
const {totals}=require('../apps/live_data/trip-history');
const {Trips}=require('../apps/live_data/trips');
const now=new Date(2026,11,23,13,54).getTime();
function ride(day,km,avg,price,hour) {
    const litres=avg===null ? null : km*avg/100;
    return {start:day+'  '+(hour || '07:50:26'),duration:'03:12:27',km,avg,litres,price,
        currency:'RUB',cost:price && litres!==null ? price*litres : null};
}
const current=ride('23.12.2026',173.6,11.2,92);
const broken=ride('05.06.2179',10.804,10,92);
const data={current,trips:[],legacy:[broken,ride('23.12.2026',100,19,92)]};
const run=(d,when,cu)=>totals(d,when || now,cu || 'RUB',Object.assign({hasBoard:true},d.current));
const first=run(data);
assert.strictEqual(first.current.litres.toFixed(2),'19.44');
assert.strictEqual(first.current.cost.toFixed(0),'1789');
assert.strictEqual(first.last.n,0);
assert.strictEqual(first.last.km,null);
assert.deepStrictEqual(first.today,first.current);
assert.deepStrictEqual(first.all,first.current);
assert.strictEqual(first.savedOnly,false);
// Restarts, a lost signal and a pending next start preserve history, but
// cannot make the most recent saved row a fresh BMW reading.
for (const live of [null, Object.assign({},current,{hasBoard:true,conflict:true}),
    Object.assign({},current,{hasBoard:true,start:'23.12.2026  13:15:12'}),
    Object.assign({},current,{hasBoard:true,duration:'00:00:20'})]) {
    const stale=totals(data,now,'RUB',live);
    assert.strictEqual(stale.savedOnly,true);
    assert.strictEqual(stale.current.n,0);
    assert.strictEqual(stale.current.km,null);
    assert.deepStrictEqual(stale.today,first.today);
    assert.deepStrictEqual(stale.all,first.all);
}
const dropped=totals(data,now,'RUB',Object.assign({},current,{hasBoard:true,avg:null}));
assert.strictEqual(dropped.current.km,173.6);
assert.strictEqual(dropped.current.litres,null);
assert.strictEqual(dropped.today.avg,null);
assert.strictEqual(dropped.all.cost,null);
assert.deepStrictEqual(run(data),first);
assert.strictEqual(run(data,Date.UTC(2179,5,5)).all.n,0);
data.trips=[broken,ride('24.12.2026',999,10,90),ride('31.11.2026',99,9,90),current,current];
assert.deepStrictEqual(run(data),first);
assert.strictEqual(run(data,now,'EUR').all.cost,null);

// Periods count by the local departure day, including the first day of each range.
const dates=['23.11.2026','24.11.2026','16.12.2026','17.12.2026','21.12.2026','22.12.2026','23.12.2026'];
const d={trips:dates.map(day=>ride(day,10,20,80,'00:00:00')),current:ride('23.12.2026',90,10,100)};
const before=JSON.stringify(d);
const t=run(d);
assert.deepStrictEqual([t.last.n,t.today.n,t.week.n,t.month.n,t.all.n],[5,2,5,7,8]);
assert.deepStrictEqual(t.today,{n:2,km:100,litres:11,avg:11,cost:1060});
assert.strictEqual(t.last.km,50);
assert.strictEqual(JSON.stringify(d),before);
d.current=ride('23.12.2026',90,null,92);
assert.deepStrictEqual(run(d).today,{n:2,km:100,litres:null,avg:null,cost:null});
d.current=ride('23.12.2026',90,0,null);
assert.deepStrictEqual(run(d).today,{n:2,km:100,litres:2,avg:2,cost:null});
d.current=ride('23.12.2026',90,10,100);
d.current.currency='EUR';
assert.strictEqual(run(d).today.cost,null);
assert.strictEqual(run(d).today.avg,11);
const leap={trips:[ride('29.02.2024',10,10,90)],current:ride('01.03.2024',20,8,90,'00:00:00')};
const midnight=run(leap,new Date(2024,2,1,0,0,5).getTime());
assert.strictEqual(midnight.today.km,20);
assert.strictEqual(midnight.week.km,30);

// Missing speed must not fabricate a stop or a full-distance integral.
const tc=new Trips({v:2,price:92},'RUB');
const moving={speed:90,running:'running',lph:9,src:'signal'};
tc.feed(now,moving);
tc.feed(now+5000,moving);
assert.strictEqual(tc.cur.speedGap,false);
tc.feed(now+5500,Object.assign({},moving,{speed:null}));
assert.strictEqual(tc.cur.speedGap,true);
assert.strictEqual(tc.cur.idleMs,0);
assert.strictEqual(tc.cur.lIdle,0);
assert.strictEqual(tc.cur.km,0.125);
const restart=new Trips(JSON.parse(JSON.stringify(tc)),'RUB');
assert.strictEqual(restart.cur.speedGap,true);
const ended=restart.finish();
assert.strictEqual(ended.speedGap,true);
assert.strictEqual(ended.currency,'RUB');
assert.strictEqual(restart.cost(ended),ended.l*92);
assert.strictEqual(new Trips(restart.toJSON(),'EUR').price,0);
restart.setCurrency('EUR');
assert.strictEqual(restart.price,0);
restart.setPrice(1.7);
assert.strictEqual(restart.cost(ended),null);
assert.strictEqual(restart.total('last',now).cost,null);
assert.strictEqual(restart.total('all',now).cost,null);
assert.strictEqual(new Trips(restart.toJSON(),'EUR').price,1.7);
restart.setCurrency('RUB');
assert.strictEqual(restart.cost(ended),ended.l*92);
const delayed=new Trips();
delayed.feed(now,moving);
delayed.feed(now+5001,moving);
assert.strictEqual(delayed.cur.speedGap,true);
assert.strictEqual(delayed.cur.km,0);
for (const restartDuringGap of [false,true]) {
    let trip=new Trips({v:2,price:92},'RUB');
    for(const t of [0,500,1000,1500,6500]) trip.feed(now+t,moving);
    assert(trip.cost(trip.cur)>0);
    if(restartDuringGap) trip=new Trips(JSON.parse(JSON.stringify(trip)),'RUB');
    trip.feed(now+14500,moving);
    trip.feed(now+15000,moving);
    assert.strictEqual(trip.cur.noFuelMs,8000);
    assert.strictEqual(trip.cost(trip.cur),null);
    assert.strictEqual(trip.total('today',now).l,null);
    const saved=trip.finish();
    assert.strictEqual(saved.noFuelMs,8000);
    assert.strictEqual(trip.cost(saved),null);
    assert.strictEqual(trip.total('last',now).l,null);
    assert.strictEqual(trip.total('all',now).cost,null);
}
console.log('BMW totals: live vs saved, archive isolation, dates, duplicates, gaps, fuel and currencies OK');
