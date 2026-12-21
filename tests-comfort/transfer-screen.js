'use strict';
// Use the staged app and the kit's native touch and rotary dispatch with synthetic transfer data.
const assert=require('assert'), fs=require('fs'), path=require('path');
const {headUnit}=require('../kit/tools/hu-stub');
process.env.MGU_RENDERER='software';
const stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const out=process.env.TRANSFER_PREVIEW;
assert(out&&path.isAbsolute(out)&&fs.statSync(out).isDirectory(),'Set TRANSFER_PREVIEW to an existing absolute output directory');
const transfer=require(path.join(stage,'source/javascript/transfer'));
const backup={when:'21.12.2026 10:38',driver:3,passenger:2,exits:1,missing:1,auto:true,copy:'Приложение + USB'};
let copy=null,busy=false,parked=false,opened=false;
let saves=0,restores=0,checks=0,closes=0,focus=true,seen=true;
transfer.create=(_ctx,changed,isActive)=>({
    open(){assert(!opened&&isActive());opened=true;changed();},
    close(){assert(opened&&!isActive());opened=busy=false;closes++;changed();},
    check(){assert(opened&&isActive()&&!busy);checks++;changed();},
    save(){assert(opened&&isActive()&&parked&&!busy);saves++;busy=true;changed();},
    restore(){assert(opened&&isActive()&&parked&&copy&&!busy);restores++;busy=true;changed();},
    view(){return {busy,parked,canSave:parked&&!busy,canRestore:parked&&!busy&&!!copy,backup:copy,message:'',tone:'info'};}
});
let visible,pause,focusChanged,frameName,canvas;
const hu=headUnit(stage,{fresh:true,dataDir:out,image(_name,cv){
    if(frameName)fs.writeFileSync(path.join(out,frameName+'.png'),cv.png());
}});
const record=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>canvas=record(w,h);
hu.ui.isVisible=()=>seen;
hu.ui.hasFocus=()=>focus;
hu.ui.onVisible=fn=>{visible=fn;};
hu.ui.onFocus=fn=>{focusChanged=fn;};
hu.ctx.onPanic=fn=>{pause=fn;};
hu.ctx.signals={
    loadConfig:()=>null,
    async watch(){return {available:true,shutdown(){}};},
    set(){throw new Error('transfer must not send vehicle commands');}
};
const display=hu.display;
display.place={scale:1,ox:0,oy:0,w:1600,h:520,full:true};
display.own=()=>true;
display._repaint=()=>{};
display._press=()=>{};
const target=id=>canvas.targets.find(t=>t.key===id);
function tap(t){
    assert(t);
    const x=t.x+t.w/2,y=t.y+t.h/2;
    display._touch(1,x,y);
    display._touch(3,x,y);
}
let knob=0;
const rotate=(delta,press)=>display._ccu({
    frontRotaryEncoderOperation:knob+=delta,
    frontRotaryEncoderPushButton:press?1:0,frontRotaryEncoderDeflection:0
});
function press(id){
    const ring=display._ring();
    const i=ring.findIndex(p=>p.k===display.focusKey),j=ring.findIndex(p=>p.k==='tgt:'+id);
    assert(j>=0,id);
    if(i<0){rotate(1);return press(id);}
    rotate(j-i);
    assert.strictEqual(display.focusKey,'tgt:'+id);
    rotate(0,true);
    rotate(0,false);
}
let now=Date.now();
Date.now=()=>now;
async function render(name){
    frameName=name;
    now+=1000;
    await hu.loopFn();
    frameName='';
    canvas.targets.forEach((a,i)=>{
        assert(a.x>=0&&a.y>=38&&a.x+a.w<=1600&&a.y+a.h<=520,a.key);
        for(const b of canvas.targets.slice(i+1)){
            assert(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,a.key+' × '+b.key);
        }
    });
}
async function run(){
    hu.start();await Promise.resolve();
    hu.handlers.BTN_ADJUST();await render('01-adjust');
    const launch=target('transfer-open');
    tap(launch);await render('02-not-parked');
    assert(opened&&!target('transfer-save')&&!target('transfer-restore'));
    press('transfer-check');await render();assert.strictEqual(checks,1);
    parked=true;await render('03-no-copy');
    const save=target('transfer-save');tap(save);tap(save);
    await render('04-busy');
    assert.strictEqual(saves,1);
    assert.deepStrictEqual(canvas.targets.map(t=>t.key),['transfer-back']);
    busy=false;copy=backup;await render('05-copy');
    press('transfer-save');await render('06-confirm-replace');
    assert(target('transfer-confirm-save')&&!target('transfer-confirm-restore'));
    tap(target('transfer-cancel'));await render();assert.strictEqual(saves,1);
    press('transfer-restore');await render('07-confirm-restore');
    const confirm=target('transfer-confirm-restore');
    assert.strictEqual(restores,0);
    parked=false;tap(confirm);await render();assert.strictEqual(restores,0);
    assert(!target('transfer-confirm-restore'));
    parked=true;await render();
    press('transfer-restore');await render();press('transfer-confirm-restore');
    tap(confirm);await render();assert.strictEqual(restores,1);
    focus=false;focusChanged('MAIN',false);
    await render();assert(!opened&&!busy);
    focus=true;tap(target('transfer-open'));await render();
    tap(target('transfer-restore'));await render();
    const stale=target('transfer-confirm-restore');pause(true);
    tap(stale);await render();assert(!opened&&restores===1);
    pause(false);tap(target('transfer-open'));await render();
    seen=false;visible('MAIN',false);
    assert(!opened&&closes===3);
    seen=true;visible('MAIN',true);hu.handlers.BTN_ADJUST();await render();
    tap(target('demo'));await render();
    assert(!target('transfer-open')&&!opened);
    launch.run();assert(!opened);
    hu.handlers.BTN_MODE();await render();
    tap(target('transfer-open'));await render();
    hu.handlers.BTN_MASSAGE();await render();
    assert(!opened&&closes===4);
    hu.handlers.BTN_ADJUST();await render();
    display.own=()=>false;
    for(let i=0;i<4;i++)hu.handlers.BTN_CYCLE();
    hu.handlers.BTN_APPLY();await render();
    assert(opened&&target('transfer-back'));
    hu.handlers.BTN_CYCLE();hu.handlers.BTN_APPLY();
    await render();assert(!opened&&closes===5);
    console.log('Transfer preview: touch, rotary, confirmation, busy, parking, stale input and lifecycle passed');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
