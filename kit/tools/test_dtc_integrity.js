'use strict';
// Actual staged code and labels, virtual disk, synthetic UDS only. No native MGU bindings.
const assert = require('assert'), path = require('path'), Module = require('module');
const base = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const kit = name => require(path.join(base, 'kit', name));
const {Recorder,play} = kit('record'), {Canvas} = kit('canvas'), spec = kit('app-spec.json');
const cov = require(path.join(base,'coverage')), link = kit('diag');
const addresses = '01 06 08 0D 10 12 18 19 20 21 22 28 29 2A 2B 2C 30 37 40 43 44 53 59 5D 5E 60 61 63 67 6D 6E 76 78'.split(' ').map(s=>parseInt(s,16));
const disk = {'/fake/ecu_ids.json': JSON.stringify({'30':'0F2020','12':'0F1FE8','40':'0F2050','63':'0F25B0'})}, events = [], sent = [], buttons = {}, settings = [], watches = {};
let ui, visible, draw, tab, frame, callCount = 0, info = false, faultReply, infoReply, initializations = 0;
const noop = ()=>{}, pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
const fakeFS = {readFileSync(f){if(!(f in disk))throw Error('missing');return disk[f];},writeFileSync(f,v){disk[f]=v;}};
const reply = (last=239,mask=255) => new Map(addresses.map(a=>[a,a===48?[89,2,mask,72,34,last,47]:[89,2,255]]));
const last = () => JSON.parse(disk['/fake/last_scan.json']);
class Simulated {
    async init(){initializations++;this.error=initializations===1?'proxy unavailable':null;
        if(!this.error){this.p={};this.available=false;setTimeout(()=>{this.available=true;},25);}
        return this;}
    async physical(a,s,data){sent.push([a,s,data]); if(s===25 && data[0]===3) return [127,25,49];
        if(s===25 && data[0]===6) return [127,25,49];
        if(s!==34) throw Error('unexpected physical request');return null;}
    async functional(s,data){
        assert(!this.error && this.available);
        if(s===20){callCount++;return new Map([[48,[84]]]);}
        assert.strictEqual(s,25);
        const result=data[0]===23?infoReply:faultReply;
        if(result instanceof Error)throw result;
        return result;
    }
}
const load=Module._load;
Module._load=function(name,parent,main){
    if(name==='./kit/mgu')return {run(app){ui=app;}};
    if(name==='./kit/diag')return Object.assign({},link,{Diag:Simulated});
    if(name==='fs' && parent.filename===path.join(base,'app.js'))return fakeFS;
    return load.call(this,name,parent,main);
};
require(path.join(base,'app'));
Module._load=load;
const ctx={
    spec, dataDir:'/fake', log:{info:x=>events.push(x),warn:x=>events.push(x),error:noop},
    signals:{watch:async(i,n,h,log,opts)=>{Object.assign(watches,h);if(h.statusBattery2)watches.cds=opts;return {shutdown:noop};}},
    settings:{get:k=>k==='demo'?'off':k==='info'?info:false,onChange:noop},
    ui:{isVisible:()=>true,onVisible:f=>{visible=f;},onClick:(k,f)=>{buttons[k]=f;},text:noop,image:async(k,c)=>{frame=c;}},
    settingsRow:r=>settings.push(r),theme:kit('themes').theme,hideButton:noop,onLayout:noop,onScroll:noop,
    onTab:f=>{tab=f;},loop:(k,fps,f)=>{draw=f;return {kick:noop};},
    canvas(w,h){
        const c=new Recorder(w,h+56), text=c.text.bind(c);
        c.labels=[];c.own=true;c.extra=56;
        c.text=(s,...args)=>{c.labels.push(String(s));return text(s,...args);};
        return c;
    }
};
async function display(name) {
    await draw();
    if(name && process.env.DTC_PREVIEW){
        const c=new Canvas(1600,frame.h);play(frame.words(),c);
        c.text('СТЕНД',1495,26,18,'#ffc078',{literal:true});
        require('fs').writeFileSync(path.join(process.env.DTC_PREVIEW,name+'.png'),c.png());
    }
    return frame.labels.join('\n');
}
async function scan(result) {faultReply=result;buttons.BTN_SCAN();await pause(15);return display();}
async function clear(result,name){
    const n=callCount;
    faultReply=result; buttons.BTN_CLEAR(); buttons.BTN_CLEAR();
    await pause(40);buttons.BTN_CLEAR(); buttons.BTN_SCAN();
    await pause(1550);
    assert.strictEqual(callCount,n+1);
    return display(name);
}
const qr=i=>settings[i].open().contents().map(x=>x.toString()).join('\n');
(async()=>{
    const extra = cov.known({ecus:[{addr:0x71,faultOK:true,dtcs:[]}]},{});
    const rejected = cov.known({expected:extra,ecus:[{addr:0x71,nrc:34,dtcs:[]}]},{});
    assert(rejected.includes(0x71) && cov.known({expected:rejected,ecus:[]},{}).includes(0x71));
    await ui.start(ctx);await pause(10);
    await scan(reply());await pause(130);
    assert.strictEqual(initializations,2);
    assert.strictEqual(cov.summary(last()).read,33);
    assert.strictEqual(cov.summary(last()).unknown,0);
    const before=disk['/fake/last_scan.json'];
    const failed=await clear(new Error('APP_REQUEST_TEMPORARILY_NOT_ACCEPTED'),'after-refusal');
    assert(failed.includes('повторное чтение не удалось') && !failed.includes('вернулись'),failed);
    assert.strictEqual(disk['/fake/last_scan.json'],before);
    assert(qr(1).includes('состоянию при поставке'));
    assert(!events.some(x=>x.includes('faults back')));
    assert(qr(1).includes('повторное чтение не удалось'));
    buttons.BTN_CLEAR();buttons.BTN_CLEAR();await pause(10);assert.strictEqual(callCount,1);
    await scan(reply());const partial=reply();partial.delete(48);
    const missing=await clear(partial,'missing-eps');
    assert(missing.includes('нет проверки') && !missing.includes('вернулись'),missing);
    assert.strictEqual(cov.summary(last()).unknown,1);
    assert(qr(1).includes('30') && qr(1).includes('Нет ответа'));
    tab(2);await display('blocks');tab(0);
    await scan(reply());const different=await clear(reply(238));
    assert(!different.includes('вернулись') && different.includes('другие коды'),different);
    await scan(reply());const back=await clear(reply(),'confirmed');
    assert(back.includes('4822EF') && back.includes('повтор'),back);
    await scan(reply(239,1));assert.strictEqual(cov.summary(last()).unknown,1);
    info=true;infoReply=new Map();await scan(reply());assert(last().infoFailed);
    infoReply=new Map([[48,[127,25,49]]]);await scan(reply());assert(last().infoFailed);
    infoReply=new Map(addresses.map(a=>[a,[89,23,1,255]]));
    infoReply.set(48,[89,23,1,255,72,34,239,47]);
    await scan(reply());assert(!last().infoFailed);assert.strictEqual(cov.summary(last()).info,1);
    const physicalBefore = sent.length;
    buttons.BTN_DETAIL();await pause(10);
    buttons.BTN_DETAIL();await pause(10);
    assert((await display()).includes('Для инфопамяти подробности недоступны'));
    assert.strictEqual(sent.length,physicalBefore+2); // only main memory tried to get details
    const old=watches.statusEngineTemperature;
    watches.statusBattery2({conditionBatteryChargingCondition:83});
    old({temperatureEngineOilDrive:144,temperatureEngineDrive:139});
    assert(qr(0).includes('96 °C') && qr(0).includes('83 %'));
    watches.statusEngineTemperature({temperatureEngineOilDrive:255,temperatureEngineDrive:255});
    assert(!qr(0).includes('96 °C'));
    visible('MAIN',false);visible('MAIN',true);await pause(5);
    old({temperatureEngineOilDrive:144,temperatureEngineDrive:139});
    assert(!qr(0).includes('96 °C')&&!qr(0).includes('83 %'));
    watches.statusBattery2({conditionBatteryChargingCondition:75});
    assert(qr(0).includes('75 %'));watches.cds.onService('offline');
    assert(!qr(0).includes('75 %'));
    assert(sent.every(x=>x[1]===34||x[1]===25));
    watches.cds.onService('online');watches.statusBattery2({conditionBatteryChargingCondition:75});
    const clock=Date.now, stamp=clock();
    try { Date.now=()=>stamp+31000;assert(!qr(0).includes('75 %')); }
    finally { Date.now=clock; }
    console.log('PASS reconnect, 33 ECU, old scan protection, failed/partial/different/same DTC, busy lock, mask, info, QR invalidation and late events');
})().catch(err=>{console.error(err);process.exitCode=1;});
