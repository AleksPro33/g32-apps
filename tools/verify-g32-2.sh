#!/bin/bash
# Offline only. No deployment, network or real vehicle transport.
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
python3 --version
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
python3 tests-seats/build.py
node tests-seats/check.js
python3 tests-recorder/build.py "$(command -v node)"
for app in sys_monitor getproger_eq_config; do
    python3 kit/tools/build.py "$app" --language ru --preview-only
done
node tests-monitor/check.js
node tests-sound/check.js
node tests-sound/sources.js
node tests-sound/bmw.js
node tests-sound/transaction.js
node tests-sound/memory.js
node tests-sound/feedback.js
node tests-sound/pictures.js
node <<'JS'
const fs = require('fs'), assert = require('assert');
const catalog = require('./mgu-repo.json').components;
const expected = {
    iteriodev_seats:['1.6.10','Сиденья',114],
    bimmervision:['0.2.153','Регистратор',512],
    sys_monitor:['1.0.15','Сила ГУ',140],
    getproger_eq_config:['1.0.2','Звук',140]
};
Object.keys(expected).forEach(id => {
    const matches = catalog.filter(c => c.id === id);
    assert.strictEqual(matches.length,1);
    const c = matches[0], app = require('./'+c.path+'/'+c.manifest);
    const [version,title,size] = expected[id];
    for (const meta of [app,c]) {
        assert.strictEqual(meta.id,id);
        assert.strictEqual(meta.version,version);
        assert.strictEqual(meta.title,title);
        assert.strictEqual(meta.description,c.description);
    }
    assert(c.mguHmi.includes('ID7'));
    assert.strictEqual(c.icon,'icon.png');
    const icon = fs.readFileSync(c.path+'/'+c.icon);
    assert.strictEqual(icon.readUInt32BE(0),0x89504e47);
    for (const start of [16,20]) assert.strictEqual(icon.readUInt32BE(start),size);
    if (c.build.sdk) {
        const stage = require('./dist/'+id+'/source/javascript/kit/app-spec.json');
        assert.strictEqual(stage.title,title);
        assert.strictEqual(stage.version,version);
    } else {
        assert.deepStrictEqual(c.requires,app.requires);
        assert.strictEqual(c.build.output,c.path+'/'+id+'@'+version+'.tgz');
        assert(fs.statSync(c.build.output).size > 0);
    }
    console.log(title,version,'ID7 OK');
});
JS
