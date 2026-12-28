'use strict';
const assert = require('assert'), eq = assert.strictEqual;
const root = '../dist/warmup/source/';
const load = name => require(root + 'javascript/' + name);
const spec = load('kit/app-spec.json'), manifest = require(root + 'manifest.json');
const descriptor = require('../apps/warmup/app.json');
const store = require('../mgu-repo.json').components.find(c => c.id === 'warmup');
eq(store.requires['iteriodev-comfort'],'0.7.0');
const suite = require('../apps/g32_lab/suite-catalog').rows.find(c => c.id === 'warmup');
for (const item of [spec, descriptor, suite, require(root + 'package.json')]) eq(item.version, store.version);
for (const item of [descriptor, suite]) assert.deepStrictEqual(item.requires, store.requires);
assert.deepStrictEqual(manifest.proxies['de.bmw.infrastructure.EnvironmentalInformation'].attributes,
    {ExteriorTemperature: 's', UnitBN2020: 'rs'});
const { auxiliary, pressures } = load('auxiliary'), Ready = load('ready');
const set = {warmOil: 80, warmCoolant: 80, warmGearbox: 60};
const row = tyres => Ready.checks({tyres}, set).find(v => v.key === 'tyres');
const raw = (key, n) => ({[key+'FLH']:28, [key+'FRH']:28, [key+'RLH']:n, [key+'RRH']:28});
const actual = n => raw('actualValuePressureTyre', n), goal = n => raw('targetPressureTyre', n);
for (const [p, value, state] of [[28,100,'ok'], [25,89,'check'], [7,25,'check'], [0,0,'check'],
    [65535,null,'check'], [65532,null,'check'], [undefined,null,'check'], [70,null,'check']]) {
    const c = row(pressures(actual(p), goal(28), 5));
    eq(c.value,value); eq(c.state,state);
    if (state === 'check') assert(c.text.includes(value === null ? '3/4' : 'Заднее левое'));
}
eq(row(pressures(null, goal(28))).state,'none');
eq(row(pressures(actual(28), goal(0))).state,'check');
const partial = actual(22);
delete partial.actualValuePressureTyreFRH;
const warning = row(pressures(partial, goal(28)));
eq(warning.value,79); assert(warning.text.includes('3/4'));
for (const k of Object.keys(Ready.HOT)) {
    const [warn, hot] = Ready.HOT[k];
    for (const [n, level] of [[warn-1, 'none'], [warn,'check'], [hot,'hot']]) {
        const values = {[k]:n};
        eq(Ready.verdict(Ready.checks(values,set)).state, level);
        eq(!!Ready.alert(values), level !== 'none');
    }
}
const original = Date.now;
try {
    let ms = 100000;
    Date.now = () => ms;
    const h = {}, options = {};
    const aux = auxiliary({log:console, signals:{watch(i,id,handlers,log,opts) {
        assert(opts.latestOnly);
        Object.assign(h,handlers); options[i.split('.').pop()] = opts;
        return Promise.resolve({});
    }}});
    aux.visible(true);
    function feed() {
        h.statusBattery2({conditionBatteryChargingCondition:88});
        h.statusRangeTankStatus({range:412,fluidLevelFuelTank:38});
        h.ExteriorTemperature({temperatureExterior:86});
        h.statusTyrePressure(actual(28)); h.statusTargetTyrePressure(goal(28));
    }
    feed();
    eq(aux.snapshot().outside,3); eq(aux.snapshot().soc12,88); eq(aux.snapshot().fuel,38);
    h.statusRangeTankStatus({range:4095,fluidLevelFuelTank:255});
    h.ExteriorTemperature({temperatureExterior:255});
    h.statusBattery2({conditionBatteryChargingCondition:255});
    for (const k of ['range','fuel','soc12','outside']) eq(aux.snapshot()[k],null);
    feed(); ms += 30000;
    for (const k of ['range','fuel','soc12']) eq(aux.snapshot()[k],null);
    eq(aux.snapshot().tyres.lowest,null);
    ms += 90000; eq(aux.snapshot().outside,null);
    feed(); options.TPMS.onService('offline'); eq(aux.snapshot().tyres.lowest,null);
    const late = h.statusTyrePressure;
    aux.visible(false); aux.visible(true); feed(); late(actual(7));
    eq(aux.snapshot().tyres.lowest,1);
    ms--; eq(aux.snapshot().range,null);
} finally { Date.now = original; }
console.log('Catalog, SDK units, high temperature priority, TPMS, auxiliary expiry and re-entry OK');
