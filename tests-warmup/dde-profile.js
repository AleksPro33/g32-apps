'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const Profile = require('../dist/warmup/source/javascript/profile');
const eq = assert.strictEqual;
const schema = require('../dist/warmup/source/javascript/kit/app-spec.json').settings;
eq(schema.find(x=>x.key==='engine').default,'auto');
function fixture(mode) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(),'wu-dde-'));
    const s = {engine:mode, egsProfile:'0F21D0'};
    const settings = {get:k=>s[k],set:(k,v)=>{s[k]=v;}};
    Profile.migrate(settings);
    const opts = {dataDir,settings,log:{info(){},warn(){}}};
    return {s,settings,engine:new Profile(opts),opts};
}
const good = [98,241,80,15,31,232];
const f = fixture('diesel'), e = f.engine;
eq(f.s.engine,'auto');
eq(e.source(),'G32');
eq(e.needsDde(),true);
eq(e.profile(),'diesel');
for (const raw of [0,15,8,9,'SIGNAL_UNGUELTIG','KEINE_ANGABE_UEBER_DEN_MOTOR',null,undefined]) {
    e.feed({typeEngine:raw}); eq(e.needsDde(),true);
}
for(const bad of [null,undefined,[],[127,34,49],good.slice(0,5),good.concat(0),[98,241,81,15,31,232],
    [98,241,80,255,255,255],[98,241,80,0,0,0],[98,241,80,15,31,488]]) {
    eq(e.acceptDde(bad),false);eq(e.needsDde(),true);eq(e.detected(),null);
}
eq(fs.existsSync(e.file),false);
eq(e.acceptDde(Buffer.from(good)),true);
eq(e.label(),'Дизель · DDE');eq(e.needsDde(),false);
eq(e.acceptDde(good),false);
const restart=new Profile(f.opts);
eq(restart.source(),'last known');eq(restart.profile(),'diesel');eq(restart.needsDde(),true);
restart.feed({typeEngine:4});eq(restart.source(),'Vehicle2');eq(restart.profile(),'petrol');
eq(restart.acceptDde(good),false);
restart.feed({typeEngine:15});eq(restart.source(),'last known');eq(restart.profile(),'petrol');
let changes=0;restart.onChange(()=>{changes++;});
eq(restart.acceptDde(good),true);eq(changes,1);eq(restart.redline(),5000);
restart.feed({typeEngine:'DIESEL_DIREKTEINSPRITZUNG'});eq(restart.source(),'Vehicle2');
restart.feed({typeEngine:15});eq(restart.source(),'DDE');
f.s.engine='diesel'; Profile.migrate(f.settings);eq(f.s.engine,'diesel');eq(restart.source(),'settings');
const manual=fixture('petrol').engine;
eq(manual.profile(),'petrol');eq(manual.needsDde(),false);eq(manual.acceptDde(good),false);
const other=fixture('auto').engine;
eq(other.acceptDde([98,241,80,15,33,208]),false);eq(other.needsDde(),false);
eq(other.detected(),null);eq(other.source(),'G32');eq(fs.existsSync(other.file),false);
console.log('DDE: profile migration, exact B57, invalid/unknown replies, Vehicle2 priority, manual and cache OK');
