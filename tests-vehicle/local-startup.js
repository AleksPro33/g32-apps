'use strict';
// Check the actual staged ID7 manifests and startup options without starting services.
const path = require('path'), assert = require('assert');
for (const id of ['ambient_config','g32_lab','sys_monitor','g32_chassis','g32_comfort','zf8hp']) {
    const root = path.resolve(__dirname, '../dist', id, 'source');
    const proxies = require(path.join(root, 'manifest.json')).proxies;
    for (const [iface, key] of [
        ['de.bmw.infotainment.vehicle.Vehicle','statusNewCurrentUnitsStatusExt'],
        ['de.bmw.infrastructure.EnvironmentalInformation','UnitBN2020']
    ]) assert.strictEqual(proxies[iface].attributes[key], 'rs', id + ' ' + key);
    const kit = path.join(root, 'javascript/kit/mgu.js');
    let app;
    require.cache[kit] = {loaded:true, exports:{run(impl){ app = impl; }}};
    try { require(path.join(root,'javascript/app.js')); } finally { delete require.cache[kit]; }
    for (const flag of ['localStatusOnly','localSdkNotices','waitForActive'])
        assert.strictEqual(app[flag], true, id + ' ' + flag);
    if (id === 'ambient_config' || id === 'g32_lab') assert.strictEqual(typeof app.background, 'function');
    else assert.strictEqual(app.completeConfigState, true);
    console.log('PASS',id,'units and startup');
}
