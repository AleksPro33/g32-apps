#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
echo "Vehicle source test harness: $("${HOST_NODE:-node}" --version)"
python3 --version
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
bash tests-light-maps/verify.sh "$@"
bash tests-vehicle/verify.sh
bash tests-tube/verify.sh
bash tests-tailscale/verify.sh
node <<'JS'
'use strict';
const fs=require('fs'),assert=require('assert');
const components=require('./mgu-repo.json').components;
const releases={g32_maps:'0.2.1',iteriodev_tailscale:'1.2.3',jap_ridetube:'0.7.7',
    ambient_config:'2.10.1',zf8hp:'1.5.23',brake_test:'1.5.36'};
const icons=new Set();
for (const id of Object.keys(releases)) {
    const matches=components.filter(c=>c.id===id);
    assert.strictEqual(matches.length,1,id);
    const c=matches[0];
    const spec=JSON.parse(fs.readFileSync(c.path+'/'+c.manifest,'utf8'));
    for (const key of ['id','title','version','description','requires']) assert.deepStrictEqual(c[key],spec[key],id+' '+key);
    assert.strictEqual(c.version,releases[id]);
    assert(c.mguHmi.includes('ID7'));
    const img=fs.readFileSync(c.path+'/'+c.icon);
    assert.strictEqual(img.slice(0,8).toString('hex'),'89504e470d0a1a0a');
    for (const offset of [16,20]) assert.strictEqual(img.readUInt32BE(offset),id==='iteriodev_tailscale'?114:140);
    icons.add(img.toString('base64'));
    for (const p of c.build.shared) if (p!=='oap-sdk') assert(fs.existsSync(p),p);
    if (!c.build.sdk) {
        assert.strictEqual(c.build.output,c.path+'/'+id+'@'+c.version+'.tgz');
        assert(fs.existsSync(c.build.output));
    } else if (id==='jap_ridetube') {
        assert.strictEqual(c.requires['jap-ridetube-d'],'0.5.15');
    } else {
        const rendered=require('./dist/'+id+'/source/javascript/kit/app-spec.json');
        for (const k of ['id','title','version']) assert.strictEqual(rendered[k],spec[k]);
    }
    console.log(id+' '+c.version+' OK');
}
assert.strictEqual(icons.size,6);
console.log('Catalog, manifests, shared files, ID7 and 6 distinct icons OK');
JS
