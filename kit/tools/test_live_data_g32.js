'use strict';
const assert = require('assert');
const P = require('../../apps/live_data/g32');
const B57 = require('../../apps/live_data/b57');
const { Trips } = require('../../apps/live_data/trips');
const spec = require('../../apps/live_data/app.json');
const index = require('../../apps/live_data/builtin/sgbd_index.json');
const { decode } = require('../runtime/sgbd');
const std = require('../../apps/live_data/std');
const app = require('fs').readFileSync(require('path').join(__dirname, '../../apps/live_data/main.js'), 'utf8');

assert.strictEqual(spec.version, '1.2.23');
assert.strictEqual(spec.settings.find((s) => s.key === 'demo').default, 'off');
['auto', 'off', null, undefined].forEach((value) => assert.strictEqual(P.demoEnabled(value), false));
assert.strictEqual(P.demoEnabled('on'), true);
const diesel = index['12 0F1FE8'];
const car = { addr: 0x12, index: '0F1FE8', variant: diesel, demo: false };
assert(B57.matches(car));
for (const override of [{addr:0x13},{index:null},{index:'0F2678'},{variant:'DME8FF_R'},{demo:true}])
    assert(!B57.matches(Object.assign({}, car, override)));
const native = B57.summary([]).filter(r => r.kind === 'b57');
assert.deepStrictEqual(native.map(r => r.key), ['44BE','44BD','44BF','44EF']);
const profile = require('../../apps/dpf/dde-profiles').forDde(car.index);
for (const row of native) {
    const ref = profile.detail.concat(profile.overview).find(v => v[1] === row.e.id);
    assert.strictEqual(row.e.sid, 0x22);
    assert.strictEqual(row.bytes, ref[2]);
    assert.strictEqual(row.k, ref[3] * (row.key === '44BF' ? profile.distanceFactor : 1));
    assert.strictEqual(row.o, ref[4] || 0);
    const header = [0x62, 0x44, row.e.id & 255], data = Array(row.bytes).fill(0);
    const ok = B57.sample(row, header.concat(data), 10);
    assert.strictEqual(ok.n, row.o);
    assert(!B57.due(ok,5009) && B57.due(ok,5010));
    assert.strictEqual(B57.display(row,ok,15010,String).text,'Устарело');
    for (const bad of [null, [], [0x7F,0x22,null], [0x62,0x44,0x01].concat(data), header, header.concat(data,0),
        header.concat(data.fill(255)), header.concat(data.fill(256))])
        assert(!B57.sample(row,bad,10).ok);
    assert(!B57.due(B57.sample(row,[0x7F,0x22,0x31],0),100000));
    assert(B57.due(B57.sample(row,[0x7F,0x22,0x21],0),15000));
}
const gasolineOnly = (id) => id === 'DME8FF_R';
assert.strictEqual(P.engineCatalog('0F1FE8', diesel, false, gasolineOnly), null);
assert.strictEqual(P.engineCatalog('0F1FE8', diesel, false, () => true), 'D83BX7C0');
assert.strictEqual(P.engineCatalog('FFFFFF', 'DME8FF_R', false, gasolineOnly), null);
assert.strictEqual(P.engineCatalog(null, null, false, gasolineOnly), null);
assert.strictEqual(P.engineCatalog(null, null, true, gasolineOnly), 'DME8FF_R');
assert.strictEqual(P.fresh({ t: 1 }, 5000, P.signalAge('rpm')), true);
assert.strictEqual(P.fresh({ t: 1 }, 5001, P.signalAge('speed')), false);
assert.strictEqual(P.fresh({ t: 1 }, 60001, P.signalAge('odo')), false);
assert.strictEqual(P.fresh({ t: 20 }, 19, 15000), false);
assert.strictEqual(P.fresh(null, 100, 15000), false);
assert.strictEqual(decode(std.OBD['OBD 5E'], [0x41, 0x5E, 0, 100])[0].value, 5);
assert.ok(!/readJson\((?:scanFile|UNITS_FILE)/.test(app));
assert.ok(!/0\.745|CLOSEST/.test(app));

const old = { v: 1, price: 1.8, trips: [{ start: 1, end: 2, l: 4, km: 40, price: 1.8 }], all: { n: 1, l: 4, km: 40, cost: 7.2 } };
const tc = new Trips(old, 'RUB');
assert.strictEqual(tc.price, 0);
assert.strictEqual(tc.cost(tc.trips[0]), null);
assert.strictEqual(tc.total('all', Date.now()).cost, null);
assert.strictEqual(new Trips(old, 'EUR').price, 1.8);
assert.strictEqual(new Trips({ price: 74 }, 'RUB').price, 74);
assert.strictEqual(new Trips(null, 'RUB').price, 0);
assert.strictEqual(tc.cost({ l: 0, src: {} }), null);
tc.setPrice(75);
assert.strictEqual(tc.cost({ l: 0, src: {} }), null);
assert.strictEqual(tc.cost({ l: 0, src: { signal: 1 } }), 0);
assert.strictEqual(tc.cost({ l: 2 }), 150);
assert.strictEqual(new Trips(JSON.parse(JSON.stringify(tc)), 'RUB').price, 75);
assert.strictEqual(new Trips(JSON.parse(JSON.stringify(tc)), 'RUB').total('all', 0).cost, null);
console.log('Live Data G32 1.2.23 OK');
