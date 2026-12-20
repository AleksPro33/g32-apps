'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {fields,createFields,screen}=require('../apps/g32_lab/targets');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-targets-'));
const file=path.join(dir,'lab-climate-zones.json');
const eq=assert.strictEqual;
const cfg={'statusACFront':{notifier:1}};
for(const f of fields)cfg[f.field]={notifier:1};
const signals={loadConfig(iface){eq(iface,'de.bmw.infotainment.climate.Climate2');return {fields:cfg};}};
let channels=createFields(dir,signals),recording=true,visible=true;
const state={};
const ui=screen(dir,{recording:()=>recording,health:()=>({state})},()=>visible);
const click=k=>ui.act(k);
const zones=['DR','PS','DRR','PSR'];
const send=(j,x)=>channels[j].decode({wrap:{['temperatureTarget'+zones[j]+'IHKA']:x},extra:'PRIVATE'});
function page(){
    const out=[];
    const visible=ui.draw({txt(t){out.push(t);},box(){},button(k,t,x,y,w,h){
        assert(x>=360&&x+w<=1560&&y>=119&&y+h<=507,k);
        out.push(t);
    }});
    return visible?out.join(' '):'';
}
function start(j){
    click('calibrate');click('zone'+zones[j]);click('targetStart');
    assert(page().includes('Шаг 1'));
}
function calibrate(j,scale){
    start(j);
    for(const n of [20,20.5,21,20]){
        eq(send(j,n*scale),null);
        click('targetPoint');
    }
    assert(page().includes('Подтвердить'));
    assert(ui.unverified(fields[j].key));
    click('targetSave');
    assert(page().includes('Сохранено'));
    eq(send(j,22.5*scale),22.5);
}
eq(fields.length,4);
for(let j=0;j<4;j++){
    eq(send(j,40),null);
    assert(ui.unverified(fields[j].key));
}
start(0);
click('targetPoint');
assert(page().includes('регулятор'));
send(0,40);click('targetPoint');click('targetPoint');
assert(page().includes('Шаг 2'));
send(0,42);click('targetPoint');assert(page().includes('Совпадений нет'));
ui.cancel();eq(page(),'');eq(send(0,40),null);
start(0);
send(0,40);send(1,40);click('targetPoint');
send(0,41);send(1,41);click('targetPoint');
assert(page().includes('Изменилась другая зона'));
start(1);visible=false;eq(page(),'');visible=true;
start(1);recording=false;eq(page(),'');recording=true;
start(2);channels=createFields(dir,signals);
assert(page().includes('Связь обновилась'));
start(1);state.targetPS='offline';assert(page().includes('Связь обновилась'));state.targetPS='listening';
const now=Date.now;
try{
    let ms=1700000000000;
    Date.now=()=>ms;
    start(0);send(0,40);ms+=16000;click('targetPoint');assert(page().includes('Шаг 1'));
    ms+=121000;assert(page().includes('Время истекло'));
}finally{Date.now=now;}
start(0);
for(const n of [40,41,42,40]){
    channels[0].decode({temperatureTargetDRIHKA:n,targetTemperatureDR:n});
    click('targetPoint');
}
assert(page().includes('несколько полей'));
assert(!fs.existsSync(file));
for(let j=0;j<4;j++)calibrate(j,j%2?1:2);
ui.cancel();
assert(!fs.readFileSync(file,'utf8').includes('PRIVATE'));
channels=createFields(dir,signals);
for(let j=0;j<4;j++){
    eq(send(j,j%2?21.5:43),21.5);
    for(const v of ['LO','HI',null,255,false,0,'44',NaN,Infinity,70,21.2])eq(send(j,v),null);
    eq(channels[j].decode({temperatureActual:42}),null);
}
eq(channels[0].decode({temperatureTargetPSIHKA:44}),null);
eq(channels[0].decode({temperatureTargetDRIHKA:44,z:{temperatureTargetDRIHKA:44}}),null);
const circular={temperatureTargetDRIHKA:44};circular.extra=circular;
eq(channels[0].decode(circular),null);
eq(channels[2].decode({temperatureTarget:44}),null);
click('calibrate');click('zoneDR');click('targetForget');
assert(page().includes('Забыть сверку этой зоны'));
click('targetClear');
eq(send(0,44),null);eq(send(1,22.5),22.5);
delete cfg.statusAirConditionDRStatus;
delete cfg.statusACRear;
channels=createFields(dir,signals);
eq(channels[0].field,'statusACFront');
calibrate(0,2);
click('zoneDRR');
assert(page().includes('Нет подписки'));
cfg.statusAirConditionDRStatus={notifier:1};
channels=createFields(dir,signals);
assert(ui.unverified('targetDR'));
eq(send(0,44),null);
for(const data of ['bad','x'.repeat(2049),JSON.stringify({version:1,zones:[{field:fields[0].field,key:'temperatureActual',scale:2}]})]){
    fs.writeFileSync(file,data);
    channels=createFields(dir,signals);
    assert(ui.unverified('targetDR'));
}
// Exercise the real recorder and multiplexed subscription, including
// independent rear targets travelling in the same notification.
async function flow(){
    const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-targets-flow-'));
    const iface=fields[0].iface;
    let handler;
    const sig={
        loadConfig(name){return {fields:name===iface?{statusACRear:{notifier:1}}:{}};},
        async watch(name,instance,map,log,opts){
            eq(name,iface);assert(opts.manualRead);assert(!handler);
            handler=map.statusACRear;
            return {shutdown(){handler=null;}};
        }
    };
    const recorder=require('../apps/g32_lab/recorder').create({signals:sig,dataDir});
    await recorder.ready;
    try{
        assert(recorder.enable(24));await new Promise(resolve=>setImmediate(resolve));
        const view=screen(dataDir,recorder,()=>true);
        const event=(l,r)=>handler({temperatureTargetDRRIHKA:l,temperatureTargetPSRIHKA:r});
        event(44,40);
        assert(!recorder.health().recent.targetDRR);
        for(const z of ['DRR','PSR']){
            view.act('calibrate');view.act('zone'+z);view.act('targetStart');
            for(const n of [40,41,42,40]){
                if(z==='DRR')event(n,44);else event(44,n);
                view.act('targetPoint');
            }
            view.act('targetSave');
            assert(!view.unverified('target'+z));
        }
        event(41,49);
        const v=recorder.health().rows[0].values;
        eq(v.targetDRR[0],20.5);eq(v.targetPSR[0],24.5);
        assert(!v.targetDR&&!v.targetPS);
    }finally{await recorder.off();}
}
flow().then(()=>console.log('Lab climate: four independent targets, shared recorder, user confirmation, freshness, ambiguity, SYNC, restart, fallback, missing rear and invalid data OK'))
    .catch(e=>{console.error(e);process.exitCode=1;});
