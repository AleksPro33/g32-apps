'use strict';
// A positive version check is necessary, but each transaction still needs a
// live grant. Never mistake an unreadable package for an uninstalled client.
const fs = require('fs'), suite = require('./suite'), rows = require('./suite-catalog').rows;
const minimum = {
    'iteriodev-comfort':'0.7.0', 'bimmervision-recorder':'0.2.132', 'bmrmodz-car-equipment':'0.1.7',
    ambient_config:'2.10.5', dtc_scanner:'2.15.14', dpf:'0.1.82',
    live_data:'1.2.25', warmup:'1.12.17', zf8hp:'1.5.24'
};
function check(io = fs) {
    // The local app must itself be visible. A hidden registry can otherwise
    // look like a car with no other diagnostic applications installed.
    const self = suite.read(io,{id:'g32_lab',kind:'app'});
    if (!self.version || suite.compare(self.version,'0.7.0') < 0) return 'Нет подтверждения версии Lab';
    for (const id of Object.keys(minimum)) {
        const row = rows.find(r => r.id === id);
        if (!row) return 'Нет в каталоге · ' + id;
        const result = suite.read(io,row);
        if (result.version) {
            if (suite.compare(result.version,minimum[id]) < 0) return 'Обновите ' + row.name + ' · ' + minimum[id];
            continue;
        }
        if (result.error === 'Нет файла' && id !== 'iteriodev-comfort') {
            // Only a missing registry record is optional. Missing package.json
            // under an existing record indicates an incomplete installation.
            const path = row.kind === 'app' ? '/var/opt/public/oap/oap_12201/data/apps/'+id+'.json' : '/var/opt/'+id;
            try { io.statSync(path); } catch (e) { if (e.code === 'ENOENT') continue; }
        }
        return row.name+' · '+result.error;
    }
    return '';
}
module.exports = {check, minimum};
