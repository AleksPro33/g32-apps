'use strict';
// Run separately against each unpacked RU Store build to avoid module cache sharing.
const path = require('path'), fs = require('fs'), assert = require('assert'), Module = require('module');
const base = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const spec = require(path.join(base, 'kit/app-spec.json'));
assert.strictEqual(spec.id, process.argv[3] || 'dtc_scanner');
// Check the packaged manifest, not just the input. Declaring a sensor on a
// platform proxy replaces that proxy, including the fields used at SDK startup.
const proxies = require(path.join(base, '..', 'manifest.json')).proxies;
const env = proxies['de.bmw.infrastructure.EnvironmentalInformation'];
const vehicle = proxies['de.bmw.infotainment.vehicle.Vehicle'];
assert.strictEqual(env.instances, '1');
assert.strictEqual(env.attributes.UnitBN2020, 'rs', 'SDK needs UnitBN2020 getter and notifier');
assert.strictEqual(env.attributes.ExteriorTemperature, 's', 'keep the temperature subscription');
assert.strictEqual(vehicle.instances, '1');
assert.strictEqual(vehicle.attributes.statusNewCurrentUnitsStatusExt, 'rs', 'SDK needs vehicle units');
assert.strictEqual(spec.version, require('../../apps/dtc_scanner/app.json').version);
console.log(spec.id, 'CurrentVehicleUnits fields OK, outside temperature preserved');
for (const name of ['dtc_db.pack', 'diagnostic_i18n.pack']) assert(fs.statSync(path.join(base, name)).size > 0);
const load = Module._load;
Module._load = function (id, parent, main) {
    return id === './kit/mgu' ? {run(){}} : load.call(this, id, parent, main);
};
const app = require(path.join(base, 'app'));
Module._load = load;
app.setIds({'06':'0F2128','2C':'0F2170','5D':'0F2160','78':'0F21B0'});
for (const [addr, code, detail] of [
    [6, '800BFE', 'камеры не подходит к ЭБУ'],
    [44, '803240', 'сигнальный провод'],
    [44, '803242', 'Неисправность датчика'],
    [44, '803243', 'Датчик не отвечает'],
    [44, '803244', 'Ошибка датчика'],
    [93, '800A01', 'погодных условий'],
    [120, 'E71449', 'статус пуска двигателя']
]) {
    const text = app.explanation(addr, code);
    assert(text.includes(detail) && (addr !== 44 || text.includes('передний внешний правый')), code + ' ' + text);
}
console.log(spec.id, spec.version, 'RU diagnostic packs and 7 detailed texts OK');
