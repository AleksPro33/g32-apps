'use strict';
const assert = require('assert');
const create = require('../apps/live_data/dash-diag').create;
const B57 = require('../apps/live_data/b57');
const b1 = require('../kit/runtime/gszfb1');
const box = {addr: 0x18, index: '0F21D0', variant: 'GSZFB1'};
const engine = {addr: 0x12, index: '0F1FE8', variant: 'D83BX7C0'};
const units = [box, engine];
const d = create(b1), job = t => d.next(units, t);
const empty = {atf: null, soot: null, regen:null};
const ok = [0x62, 0x60, 0, 126], absent = [0x7f, 0x22, 0x31];
for (const patch of [{demo:true}, {silent:true}, {addr:0}, {index:'123456'}, {variant:'other'}])
    assert.strictEqual(d.next(units.map(u => Object.assign({}, u, patch)), 0), null);
assert.strictEqual(d.next([], 0), null);
let a = job(0);
assert.deepStrictEqual(a, {addr:0x18, did:0x6000});
assert.strictEqual(job(1), null);
d.accept(a, ok, 2);
const b = job(3);
assert.deepStrictEqual(b, {addr:0x12, did:0x44BE});
d.accept(b,[0x62,0x44,0xbe,1,78],4);
assert.strictEqual(d.values(units, 4).atf, 86);
assert.strictEqual(d.values(units, 4).soot.toFixed(2), '5.10');
assert.strictEqual(engine.b57['44BE'].ok, 1);
const mode = [0x62,0x46,0x7e,0,0x21,0,1], request = [0x62,0x44,0xbb];
const m=job(5);
assert.strictEqual(m.did,0x467e);
d.accept(m,mode,7);
assert.strictEqual(d.values(units,7).regen,null);
const req=job(8);
assert.strictEqual(req.did,0x44bb);
d.accept(req,request.concat(0),10);
assert.strictEqual(d.values(units,10).regen,'idle');
assert.strictEqual(job(5006), null);
assert.strictEqual(d.values(units, 15003).soot.toFixed(2), '5.10');
assert.strictEqual(d.values(units, 15004).soot, null);
assert.strictEqual(d.values(units, 15006).regen, 'idle');
assert.strictEqual(d.values(units, 15007).regen, null);
assert.strictEqual(d.values(units, 20001).atf, 86);
assert.strictEqual(d.values(units, 20002).atf, null);
assert.deepStrictEqual(d.values(units, 60004), empty);
assert.deepStrictEqual(d.values(units, 1), empty);
d.accept(job(60005), absent, 60006);
d.accept(job(60007), absent, 60008);
d.accept(job(60009), absent, 60010);
assert.strictEqual(job(70004), null);
a = job(70005);
assert.deepStrictEqual(a, {addr:0x18,did:0xDA12});
d.accept(a,[0x62,0xda,0x12,0,141],70006);
assert.strictEqual(d.values(units,70007).atf,null);
d.accept(job(80005),[0x62,0xda,0x12,0,142],80006);
assert.strictEqual(d.values(units,80007).atf,94);
d.accept(job(90005),absent,90006);
assert.strictEqual(job(150000),null);
assert.deepStrictEqual(d.values(units,150000),empty);
const replacement = units.map(u => ({addr:u.addr, index:u.index, variant:u.variant}));
a = d.next(replacement,150001);
assert.strictEqual(a.did,0x6000);
assert.deepStrictEqual(d.values([],150002),empty);
d.accept(a,ok,150003);
assert.deepStrictEqual(d.values(replacement,150004),empty);
for (const bad of [null,[0x62,0x60,0,255],[0x62,0x60,0,1,2],[0x62,0xda,0x12,0,140],[0x7f,0x22,0x21]]) {
    d.reset();
    d.accept(d.next([box],0),bad,1);
    assert.strictEqual(d.values([box],1).atf,null);
    assert.strictEqual(d.next([box],30000),null);
    assert.strictEqual(d.next([box],30001).did,0x6000);
}
d.reset();
d.accept(d.next([box],1),[0x7f,0x22,0x33],2);
assert.strictEqual(d.next([box],100000),null);
const diesel = [replacement[1]];
d.accept(d.next(diesel,0),[0x62,0x44,0xbe,0,0],1);
d.accept(d.next(diesel,1),absent,2);
assert.strictEqual(d.values(diesel,2).soot,0);
assert.strictEqual(d.next(diesel,10000),null);
const scheduled = d.next(diesel,10001);
assert.strictEqual(scheduled.did,0x44be);
d.accept(scheduled,[0x62,0x44,0xbd,1,1],10002);
assert.strictEqual(d.values(diesel,10003).soot,null);
assert.strictEqual(d.next(diesel,40001),null);
const cancelled = d.next(diesel,40002);
d.accept(cancelled,undefined,40003);
assert.strictEqual(d.next(diesel,40004).did,0x44be);
for (const value of [0,3,4,5,6,7,255,null]) {
    const list = [Object.assign({},engine,{b57:{}})];
    const send = (t,id,reply) => {
        const q=d.next(list,t);
        assert.strictEqual(q.did,id);
        d.accept(q,reply,t);
    };
    const state=t=>d.values(list,t).regen;
    send(0,0x44be,absent);
    send(1,0x467e,mode);
    send(2,0x44bb,value===null ? null : request.concat(value));
    assert.strictEqual(state(2),value===null || value>6 ? null : value>=4 ? 'requested':'idle');
    assert.strictEqual(d.next(list,5000),null);
    send(5001,0x467e,[0x62,0x46,0x7e,0,0x21,0,3]);
    assert.strictEqual(state(5001),'active');
    assert.strictEqual(d.next(list,5002),null);
    assert.strictEqual(state(20000),'active');
    assert.strictEqual(state(20001),null);
    send(30002,0x467e,mode);
    assert.strictEqual(state(30002),null);
    send(30003,0x44bb,request.concat(5));
    assert.strictEqual(state(30003),'requested');
    send(40002,0x467e,[0x62,0x46,0x7e,255,255,255,255]);
    assert.strictEqual(state(40002),null);
    assert.strictEqual(d.next(list,40003),null);
    send(55002,0x467e,[0x62,0x46,0x7e,2]);
    assert.strictEqual(state(55002),null);
    assert.strictEqual(d.values(list,55002).soot,null);
}
// All four B57 readings use the same expiry on overview and detailed pages.
for (const row of B57.summary([]).filter(r => r.kind === 'b57')) {
    const r = {t: 100, ok: 1, n: 0};
    assert.strictEqual(B57.due(r, 5099), false);
    assert.strictEqual(B57.due(r, 5100), true);
    assert.strictEqual(B57.value(r, 15099), 0);
    assert.strictEqual(B57.display(row, r, 15099, String).text, '0');
    for (const t of [99, 15100, NaN]) {
        assert.strictEqual(B57.value(r, t), null);
        assert.strictEqual(B57.display(row, r, t, String).text, 'Устарело');
    }
}

// Independent expiry of the request, even with a newer mode. A malformed
// request must not be retried on the normal five-second schedule.
for (const bad of [null, request.concat(7), request.concat(255)]) {
    const data = {'44BE':{nrc:0x31}, '467E':{ok:1,t:14500,n:1}, '44BB':{ok:1,t:0,n:4}};
    const list = [Object.assign({},engine,{b57:data})], diag = create(b1);
    assert.strictEqual(diag.values(list,14999).regen,'requested');
    assert.strictEqual(diag.values(list,15000).regen,null);
    const q = diag.next(list,15000);
    assert.strictEqual(q.did,0x44bb);
    diag.accept(q,bad,15000);
    for (const t of [19500,24500,29500]) {
        const m = diag.next(list,t);
        assert.strictEqual(m.did,0x467e);
        diag.accept(m,mode,t);
        assert.strictEqual(diag.next(list,t+1),null);
    }
    assert.strictEqual(diag.next(list,30000).did,0x44bb);
}

// One serial request at a time. Exercise a clear link, normal response
// latency, and a congested link where several channels are already overdue.
function minute(latency, active) {
    const diag = create(b1), list = [box,Object.assign({},engine,{b57:{}})];
    const ids = [0x6000,0x44be,0x467e,0x44bb];
    const replies = [ok,[0x62,0x44,0xbe,1,78],active ? [0x62,0x46,0x7e,0,0,0,2] : mode, request.concat(0)];
    const last = [], counts = [0,0,0,0];
    for (let t = 0; t < 60000;) {
        const q = diag.next(list,t);
        if (!q) { t += 25; continue; }
        const i = ids.indexOf(q.did);
        assert(i >= 0);
        if (counts[i]++) assert(t-last[i] >= (i < 2 ? 10000 : 5000));
        last[i] = i === 0 ? t : t + latency;
        diag.accept(q,replies[i],t + latency);
        t += latency + 25;
    }
    return counts;
}
assert.deepStrictEqual(minute(0,false),[6,6,12,12]);
assert.deepStrictEqual(minute(0,true),[6,6,12,0]);
assert.deepStrictEqual(minute(300,false),[6,6,12,12]);
assert(minute(4000,false).every(n => n >= 3));
console.log('Dashboard EGS and DDE: serial polling, expiry, cooldowns, fallback, replacement and B57 regeneration states OK');
