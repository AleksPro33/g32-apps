'use strict';
// Exercise the staged ID7 UI without any network transport or vehicle services.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {headUnit}=require('../kit/tools/hu-stub');
process.env.MGU_RENDERER='software';
const stage=path.resolve(__dirname,'../dist/g32_lab'),js=path.join(stage,'source/javascript');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-sync-ui-'));
let capture,cv,labels,visible,focus,panic,t=1000;
const hu=headUnit(stage,{fresh:true,dataDir:dir,image(name,image){
    if(capture&&process.argv[2])fs.writeFileSync(path.join(process.argv[2],capture+'.png'),image.png());
    capture=null;
}});
hu.ui.isVisible=hu.ui.hasFocus=()=>true;
hu.ui.onVisible=f=>{visible=f;};
hu.ui.onFocus=f=>{focus=f;};
hu.ctx.onPanic=f=>{panic=f;};
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    cv=canvas(w,h);
    const output=cv.text.bind(cv);
    cv.text=(v,...rest)=>{labels.push(String(v));return output(v,...rest);};
    return cv;
};
require(path.join(js,'experiment')).now=()=>t;
hu.ctx.signals={loadConfig(){throw Error('unavailable');},watch(){throw Error('offline');}};
const trips=hu.ctx.background=require(path.join(js,'recorder')).create(hu.ctx,()=>t);
const d={paired:false,enabled:false,pending:0,lost:0,damaged:0,lastAt:0,note:''};
const sample='012345678901234567890123';
let pairs=0,forgot=0,ok=true;
const sync={
    status:()=>d,
    pair(code){
        assert.strictEqual(code,sample);
        pairs++;
        if(ok){d.paired=true;d.enabled=true;}
        return ok;
    },
    enable(on){if(ok)d.enabled=on;return ok;},
    forget(){forgot++;if(ok)d.enabled=d.paired=false;return ok;}
};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const hit=id=>cv.targets.find(r=>r.key===id);
const shows=str=>assert(labels.some(x=>x.includes(str)),str+' missing in '+labels.join(' | '));
async function draw(dt){
    t+=dt||20;labels=[];await settle();await hu.loopFn();await settle();
    assert(labels.length);
    assert.strictEqual(new Set(cv.targets.map(r=>r.key)).size,cv.targets.length);
    assert(!labels.some(x=>/undefined|NaN|\d{5,}/.test(x)));
}
async function press(id){
    if(hu.handlers[id])hu.handlers[id]();
    else {assert(hit(id),'Missing '+id+' among '+cv.targets.map(r=>r.key));hit(id).run();}
    await draw();
}
async function enter(digits){
    for(const n of digits)await press('digit'+n);
}
async function test(){
    const disabled=require(path.join(js,'sync-screen')).create();
    disabled.open();assert(!disabled.active());
    trips.sync=sync;
    await trips.ready;hu.start();capture='sync-entry';await draw();
    await press('sync');shows('только на стоянке');assert(!hit('pairMac'));
    await enter('0123');assert(!labels.includes('0123'));shows('****');
    await press('erase');shows('012-');await press('clear');shows('0 из 24');
    for(const hide of [visible,focus,panic]){
        await enter('64');const stale=hit('digit3');
        if(hide===panic){hide(true);hide(false);}
        else {hide('MAIN',false);hide('MAIN',true);}
        stale.run();await draw();await press('sync');shows('0 из 24');
    }
    await enter('901');await press('BTN_TRIPS');await press('sync');shows('0 из 24');
    await enter(sample.slice(0,6));capture='sync-code';await enter(sample[6]);shows('456-');
    await enter(sample.slice(7));assert(!hit('digit1'));assert.strictEqual(pairs,0);
    ok=false;await press('pairMac');shows('не сохранён');shows('0 из 24');assert(!d.enabled);
    ok=true;await enter(sample);await press('pairMac');assert.strictEqual(pairs,2);
    shows('Подтверждения ещё нет');assert(d.enabled&&!trips.running());
    await press('syncBack');await press('enable');assert(trips.recording());
    d.note='Архив принят';d.pending=12;d.lastAt=new Date(2026,11,21,17,45).getTime();
    capture='sync-accepted';await press('sync');shows('17:45');shows('12');
    ok=false;await press('pauseSync');shows('Не удалось');assert(d.enabled);
    ok=true;await press('pauseSync');assert(!d.enabled&&trips.recording());
    await press('resumeSync');assert(d.enabled&&trips.recording());
    capture='sync-forget';await press('forgetMac');shows('удалит очередь');shows('без подтверждения   12');
    await press('cancelForget');assert.strictEqual(forgot,0);
    await press('forgetMac');ok=false;await press('confirmForget');shows('Не удалось');
    await press('forgetMac');ok=true;await press('confirmForget');shows('0 из 24');
    assert(!d.paired&&!d.enabled&&trips.recording());
    await press('syncBack');await press('disable');await trips.settled();
    console.log('OK: ID7 pairing, masking, blur, panic, consent, failures, pause, independent recording, forget.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
