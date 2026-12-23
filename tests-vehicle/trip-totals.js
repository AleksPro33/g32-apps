'use strict';
const assert=require('assert');
const {totals}=require('../apps/live_data/trip-history');
const now=new Date(2026,11,23,13,54).getTime();
function ride(day,km,avg,price,hour) {
    const litres=avg===null ? null : km*avg/100;
    return {start:day+'  '+(hour || '07:50:26'),duration:'03:12:27',km,avg,litres,price,
        currency:'RUB',cost:price && litres!==null ? price*litres : null};
}
const current=ride('23.12.2026',173.6,11.2,92);
const broken=ride('05.06.2179',10.804,10,92);
const data={current,trips:[],legacy:[broken,ride('23.12.2026',100,19,92)]};
const run=(d,when,cu)=>totals(d,when || now,cu || 'RUB');
const first=run(data);
assert.strictEqual(first.current.litres.toFixed(2),'19.44');
assert.strictEqual(first.current.cost.toFixed(0),'1789');
assert.strictEqual(first.last.n,0);
assert.strictEqual(first.last.km,null);
assert.deepStrictEqual(first.today,first.current);
assert.deepStrictEqual(first.all,first.current);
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
console.log('BMW totals: 173.6 km replay, archive isolation, dates, duplicates, partial data, fuel and currencies OK');
