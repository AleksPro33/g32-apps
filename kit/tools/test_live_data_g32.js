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

assert.strictEqual(spec.version, '1.3.10');
assert.strictEqual(spec.screens.find(s=>s.name==='MAIN').deferBarUntilVisible,true);
assert.strictEqual(spec.autostart, true);
assert.strictEqual(spec.settings.find(s=>s.key==='injectionLog').default, true);
const listing = require('../../mgu-repo.json').components.find(x => x.id === spec.id);
assert.strictEqual(listing.version, spec.version);
assert.deepStrictEqual(listing.requires, spec.requires);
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
const partial = new Trips({price: 92});
partial.feed(1000, {speed: 40});
partial.feed(2000, {speed: 40, lph: 3, src: 'engine unit'});
partial.feed(3000, {speed: 40});
assert.strictEqual(partial.cur.noFuelMs, 1000);
assert.strictEqual(partial.cost(partial.cur), null);
assert.strictEqual(partial.total('all', 3000).l, null);
assert.strictEqual(partial.total('today', 3000).cost, null);
partial.feed(4000, {speed: 0, running: 'off', lph: 4, src: 'engine unit'});
assert.strictEqual(partial.cur.lIdle, 0);

// 1.2.39: SOME/IP invalid sentinels verified on G32 MGU schemas (4095 / 63)
const SIG = require('../../apps/live_data/signals');
assert.ok(SIG.value(SIG.ITEMS.avgCons1, SIG.ITEMS.avgCons1, { consumptionAverage1BC1: 4095, statusUnitOfMeasurementConsumptionBC: 'VERBRAUCH_IN_L_S_100KM' }).bad);
assert.ok(SIG.value(SIG.ITEMS.avgSpeed1, SIG.ITEMS.avgSpeed1, { speedAverage1BC1: 4095, statusUnitOfMeasurementSpeedBC: 'KM_S_H__KM' }).bad);
assert.ok(SIG.value(SIG.ITEMS.avgCons2, SIG.ITEMS.avgCons2, { consumptionAverage2BC2: 4095, statusUnitOfMeasurementConsumptionBC: 'VERBRAUCH_IN_L_S_100KM' }).bad);
assert.ok(SIG.value(SIG.ITEMS.avgSpeed2, SIG.ITEMS.avgSpeed2, { speedAverage2BC2: 4095, statusUnitOfMeasurementSpeedBC: 'KM_S_H__KM' }).bad);
assert.ok(SIG.value(SIG.ITEMS.tripTime, SIG.ITEMS.tripTime, { rideDurationHours: 4095, rideDurationMinutes: 10 }).bad);
assert.ok(SIG.value(SIG.ITEMS.powerMax, SIG.ITEMS.powerMax, { displayMaximumValuePower: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.torqueMax, SIG.ITEMS.torqueMax, { displayMaximumValueTorque: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.pitch, SIG.ITEMS.pitch, { nickgeschwindigkeitSchwerpunkt: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.slope, SIG.ITEMS.slope, { actualValueLongitudinalGradientRoadway: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.slopeSide, SIG.ITEMS.slopeSide, { actualValueTransverseGradientRoadway: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.mass, SIG.ITEMS.mass, { massVehicle: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.abs, SIG.ITEMS.abs, { qualifierFunctionABS: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.asc, SIG.ITEMS.asc, { qualifierFunctionASC: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.dsc, SIG.ITEMS.dsc, { qualifierFunctionFDR: 4095 }).bad);
assert.ok(SIG.value(SIG.ITEMS.braking, SIG.ITEMS.braking, { statusBrakingDriver: 63 }).bad);
assert.strictEqual(SIG.value(SIG.ITEMS.avgCons1, SIG.ITEMS.avgCons1, { consumptionAverage1BC1: 105, statusUnitOfMeasurementConsumptionBC: 'VERBRAUCH_IN_L_S_100KM' }).n, 10.5);
assert.strictEqual(SIG.value(SIG.ITEMS.tripTime, SIG.ITEMS.tripTime, { rideDurationHours: 2, rideDurationMinutes: 12 }).text, '2:12 h');

// 1.2.39: future clock-jump day entries must not pollute today/week/month totals
const withFuture = new Trips({ v: 2, price: 92, days: { '2026-12-25': { n: 2, km: 51.1, l: 0, cost: 0, lNp: 0, missing: 2, unknownCost: 0 }, '2179-06-05': { n: 1, km: 10.8, l: 0, cost: 0, lNp: 0, missing: 1, unknownCost: 0 } } }, 'RUB');
const dec25 = new Date(2026, 11, 25, 16, 0, 0).getTime();
assert.strictEqual(withFuture.total('today', dec25).n, 2);
assert.strictEqual(withFuture.total('today', dec25).km, 51.1);
assert.strictEqual(withFuture.total('month', dec25).n, 2);
assert.ok(/\['pFL', 'ptFL', 'boost'\]/.test(app), 'boost cleared on pressure unit change');
assert.ok(/history\.save\(true\);\s*if \(tc\.ver !== tcSaved\) saveTrips\(\);/.test(app), 'trips saved on hide');
assert.ok(/const gn = Math\.max\(1, Math\.ceil\(units\.length \/ CARDS\)\);/.test(app), 'units grid paginated');
console.log('Live Data G32 ' + spec.version + ' OK');
