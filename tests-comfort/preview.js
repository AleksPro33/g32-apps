'use strict';
// Synthetic data only in the desktop fixture. The BMW screen receives data from the test double.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { headUnit } = require('../kit/tools/hu-stub');
process.env.MGU_RENDERER = 'software';
const out = path.resolve(__dirname, '../preview/mgu-090');
if(!fs.existsSync(out))fs.mkdirSync(out);
const inputs = {};
let visible, file, writes = 0;
const stage=process.env.TEST_APP || path.resolve(__dirname, '../dist/g32_comfort');
const probe=require(path.join(stage,'source/javascript/comfort-probe'));
const {sample,Fake}=require('./comfort');
const original=probe.create;
let socket,attempts=0,tick=1000;
probe.create=changed=>original(changed,()=>{attempts++;return socket=new Fake();},()=>tick);
const hu = headUnit(stage, {
    fresh: true, dataDir: out,
    image(name, cv) {
        assert.strictEqual(name, 'MAIN_GFX');
        cv.roundRect(787, 2, 292, 32, 10, '#412c17');
        cv.text('Тестовые данные', 933, 26, 22, '#ffc078', { align: 'center', font: 'label' });
        fs.writeFileSync(path.join(out, file + '.png'), cv.png());
        writes++;
    }
});
hu.ctx.signals = {
    loadConfig:iface=>iface.endsWith('.VehicleInformation')?{fields:{statusGearboxDrive:{}}}:null,
    async watch(iface, id, fields) {
        Object.assign(inputs, fields);
        return {available: true, shutdown() {}};
    }
};
hu.ui.isVisible = () => true;
hu.ui.hasFocus = () => true;
hu.ui.onFocus = fn => {hu.focus=fn;};
hu.ctx.onPanic = fn => {hu.panicHandler=fn;};
hu.ui.onVisible = f => { visible = f; };
let recorder;
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>recorder=canvas(w,h);
const target=id=>recorder.targets.find(t=>t.key===id);
async function frame(btn, id) {
    file = id;
    const before = writes;
    if(hu.handlers[btn])await hu.handlers[btn]();
    else {assert(target(btn),btn);target(btn).run();}
    await hu.loopFn();
    assert.strictEqual(writes, before + 1);
}
async function run() {
    hu.start();
    await Promise.resolve();
    assert.strictEqual(Object.keys(inputs).length, 8);
    inputs.statusSeatHeatingDR({statusSeatHeaterDR: 'STUFE_0'});
    inputs.statusSeatHeatingPS(0);
    inputs.statusSeatClimateDR({statusSeatClimateDR: 'STUFE_0'});
    inputs.statusSeatClimatePS(0);
    inputs.statusSeatMassageFL({statusMassageFLH: 'MASSAGE_INACTIVE'});
    inputs.statusSeatMassageFR({statusMassageFRH: 'MASSAGE_INACTIVE'});
    await frame('BTN_SEATS', 'off');
    inputs.statusSeatHeatingDR({statusSeatHeaterDR: 'STUFE_2'});
    inputs.statusSeatClimatePS(3);
    inputs.statusSeatMassageFL({statusMassageFLH: 'MASSAGE_ACTIVE', statusIntensityPneumaticSeatFLH: 2, statusProgramPneumaticSeatFLH: 1});
    await frame('BTN_SEATS', 'seats');
    inputs.statusSeatHeatingDRR({statusSeatHeaterDRR:0});
    inputs.statusSeatHeatingDRR({statusSeatHeaterDRR:3});
    inputs.statusSeatHeatingPSR({statusSeatHeaterPSR:1});
    await frame('all-seats','all-seats');
    assert.deepStrictEqual(recorder.targets.map(v=>v.key),['rear-arm','all-back']);
    await frame('all-back','home');
    await frame('climate-0','climate-bmw');
    assert(target('compare')&&!target('temp-0-0'));
    await frame('compare','climate-check');
    inputs.statusSeatHeatingDR(3);inputs.statusSeatHeatingDR(1);inputs.statusSeatHeatingDR(0);
    inputs.statusSeatClimatePS(2);
    await frame('BTN_CYCLE','climate-observed');
    await frame('compare','climate-summary');
    await frame('BTN_MODE','climate-demo');
    assert(!target('compare')&&target('temp-0-0'));
    const old=target('temp-0-0');
    await frame('temp-1-2','climate-mixed');
    await frame('temp-0-0','climate-vent');
    await frame('temp-4-0','climate-single');
    await frame('temp-3-3','climate-reverse');
    await frame('BTN_MODE','climate-return');
    old.run();
    assert(!target('temp-0-0'));
    await frame('climate-back','seats-return');
    inputs.statusSeatHeatingDR(2);inputs.statusSeatClimatePS(3);
    // Reproduce the displayed G32 enums. The exact program was clipped in the photo.
    const shot=(pos,strength)=>({
        ['statusMassage'+pos]:'SIGNAL_UNBEFUELLT',
        ['statusIntensityPneumaticSeat'+pos]:strength,
        ['statusProgramPneumaticSeat'+pos]:'PROGRAM_TEST'
    });
    inputs.statusSeatHeatingDR(3);inputs.statusSeatClimatePS('STUFE_0');
    inputs.statusSeatMassageFR(shot('FRH','RESERVIERT'));
    for(const value of ['STUFE_3','RESERVIERT','STUFE_2'])inputs.statusSeatMassageFL(shot('FLH',value));
    await frame('BTN_SEATS','massage-g32-home');
    await frame('BTN_MASSAGE','massage-g32');
    await frame('BTN_DIAG','massage-g32-signals');
    await frame('details','massage-g32-codes');
    await frame('tab-1','massage-g32-changes');
    await frame('tab-0','massage-g32-signals');
    inputs.statusSeatMassageFL({statusMassageFLH:'MASSAGE_ACTIVE',statusIntensityPneumaticSeatFLH:2});
    inputs.statusSeatMassageFR({statusMassageFRH:'MASSAGE_INACTIVE'});
    inputs.statusSeatHeatingDR(2);inputs.statusSeatClimatePS(3);
    await frame('BTN_DIAG', 'signals');
    await frame('tab-1', 'changes');
    await frame('BTN_MASSAGE', 'massage');
    inputs.statusSeatHeatingDR(0);
    inputs.statusSeatClimateDR(2);
    inputs.statusSeatClimatePS(0);
    inputs.statusSeatHeatingPS(3);
    inputs.statusSeatMassageFL({statusMassageFLH: true, statusIntensityPneumaticSeatFLH: 3});
    await frame('BTN_SEATS', 'alternate');
    visible('MAIN', false);
    visible('MAIN', true);
    inputs.statusSeatHeatingDR(15);
    inputs.statusSeatHeatingPS(1);
    inputs.statusSeatMassageFL({unknown: 9});
    await frame('BTN_SEATS', 'partial');
    await frame('climate','climate-partial');
    await frame('climate-back','partial');
    await frame('BTN_RECHECK', 'restart');
    assert(!target('level-0'));
    await frame('BTN_ADJUST','drives-start');
    assert.strictEqual(attempts,0);
    assert(target('probe'));assert(!target('step-0'));
    await frame('probe','drives-reading');
    assert.strictEqual(attempts,1);
    assert(!target('probe'));
    const send=v=>socket.emit('data',JSON.stringify(v)+'\n');
    send(sample());
    assert(socket.gone);
    await frame('BTN_ADJUST','drives');
    assert(!target('probe'));
    await frame('manual','control');
    await Promise.resolve();
    assert(inputs.statusCarSpeed2 && inputs.statusGearboxDrive);
    inputs.statusGearboxDrive({statusActualStageDrive:'P'});
    inputs.statusCarSpeed2({speedVehicleCentreOfGravity:0});
    for(let i=0;i<2;i++){
        await frame('owner-'+i,'control-owner-'+i);
        for(let a=0;a<5;a++){
            await frame('axis-'+a,'control-'+i+'-'+a);
            assert(!target('hold-plus')&&!target('hold-minus'));
            assert(!target('step-0')&&!target('easy'));
        }
    }
    await frame('manual-back','drives');
    assert.strictEqual(attempts,1);
    await frame('drive-codes','drive-codes');
    assert(target('tab-2'));assert(!target('read'));
    tick+=21000;
    await frame('page-1','drives-ready');
    await frame('probe','drives-reading');
    const partial=sample();
    partial.state.seats.found.passenger='no answer';
    send(partial);
    await frame('BTN_ADJUST','drives-partial');
    assert(target('drive-codes'));
    tick+=21000;
    await frame('BTN_ADJUST','drives-retry');
    await frame('probe','drives-reading');
    socket.emit('error',{code:'EACCES'});
    await frame('BTN_ADJUST','drives-denied');
    assert(!target('drive-codes'));
    tick+=21000;
    await frame('BTN_ADJUST','drives-after-error');
    await frame('probe','drives-reading');
    visible('MAIN',false);
    assert(socket.gone);
    send(sample());
    tick+=21000;
    visible('MAIN',true);
    await frame('BTN_ADJUST','drives-start');
    assert(!target('drive-codes'));assert(target('probe'));
    assert.strictEqual(attempts,4);
    assert(!target('door'));
    await frame('BTN_CYCLE','focus');
    await frame('BTN_APPLY','adjust');
    assert(target('door'));
    await frame('zone-1','shoulder');
    await frame('BTN_SEATS','demo-seats');
    await frame('BTN_MASSAGE','demo-massage');
    await frame('program-1','programs');
    await frame('choose-5','chosen');
    await frame('power-7','both');
    await frame('BTN_MODE','bmw-return');
    assert(!target('power-7'));
    // Full layout with the kit's own header and touch targets.
    hu.ctx.canvas=(w,h)=>{
        recorder=canvas(w,h);
        recorder.chrome={tabs:null};
        recorder.own=true;
        return recorder;
    };
    hu.ui.image=()=>{};
    let count=0;
    async function runAction(id){
        const hit=target(id);
        if(hu.handlers[id])hu.handlers[id]();
        else {assert(hit,id);hit.run();}
        await hu.loopFn();
        assert(!recorder.images.size);
        for(const t of recorder.targets)assert(t.y>=38&&t.y+t.h<=520&&t.x>=0&&t.x+t.w<=1600,t.key);
        count++;
    }
    for(const [i,id] of ['BTN_SEATS','BTN_ADJUST','BTN_MASSAGE','BTN_DIAG'].entries()){
        await runAction(id);
        assert.strictEqual(recorder.chrome.tabs.sel,i);
        assert(!recorder.targets.some(t=>/^(power|step|level|program|easy|save|door)/.test(t.key)));
    }
    await runAction('details'); await runAction('tab-1');await runAction('read');
    await runAction('toggle');
    await runAction('BTN_ADJUST');
    const clock=Date.now;
    let now=clock();
    Date.now=()=>now;
    const words=()=>Buffer.from(new Uint8Array(recorder.words().buffer,0,recorder.words().byteLength));
    await runAction('zone-1');
    const control=target('step-1'),x=control.x+30,y=control.y+30;
    assert(hu.display.onTouch(1,x,y));
    await hu.loopFn();
    const before=words();
    now+=230;await hu.loopFn();assert(!before.equals(words()));
    now+=340;await hu.loopFn();
    hu.display.onTouch(3,x,y);
    now+=950;await hu.loopFn();
    const end=words();
    now+=900;await hu.loopFn();assert(end.equals(words()));
    await runAction('center');
    now+=1000;await hu.loopFn();
    await runAction('door');const startDoor=words();
    now+=500;await hu.loopFn();assert(!startDoor.equals(words()));
    await runAction('door');now+=950;await hu.loopFn();
    Date.now=clock;
    for(let s=0;s<2;s++){
        await runAction('seat-'+s);
        for(let i=0;i<9;i++){
            await runAction('zone-'+i);
            for(let j=0;j<(i===7?4:2);j++)await runAction('step-'+j);
            await runAction('center');
        }
        await runAction('step-0');await runAction('save');await runAction('accept');
        await runAction('step-1');await runAction('recall');
        await runAction('easy');await runAction('easy');
        await runAction('door');await runAction('door');
    }
    assert.strictEqual(JSON.parse(hu.ctx.settings.get('localDemoM1')).length,2);
    await runAction('BTN_MASSAGE');
    for(let s=0;s<2;s++)for(let i=0;i<8;i++){
        await runAction('program-'+s);await runAction('choose-'+i);
        for(let n=0;n<4;n++)await runAction('power-'+(s*4+n));
    }
    await runAction('BTN_SEATS');
    for(let i=0;i<6;i++)for(let n=0;n<4;n++)await runAction('level-'+i);
    await runAction('climate');
    for(const i of [0,1,3,4])for(let n=0;n<4;n++)await runAction('temp-'+i+'-'+n);
    await runAction('toggle');
    assert(!target('temp-0-0'));
    await runAction('compare');
    await runAction('compare');
    await runAction('climate-back');
    assert(target('climate'));
    visible('MAIN',false);visible('MAIN',true);await hu.loopFn();
    assert(!target('level-0'));assert.strictEqual(recorder.chrome.tabs.sel,0);
    visible('MAIN',false);
    assert.strictEqual(attempts,4);
    console.log(writes+' rendered frames, '+count+' native actions, 4 explicit probes');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
