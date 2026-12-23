'use strict';
// Replay the selected G32 values through the actual subscription handlers and packed renderer.
const fs=require('fs'),path=require('path'),assert=require('assert');
const stage=path.resolve(__dirname,'../dist/live_data'), load=id=>require(path.join(stage,'source/javascript',id));
const hu=require('../kit/tools/hu-stub').headUnit(stage,{fresh:true,dataDir:fs.mkdtempSync(path.join(stage,'render-test-')),log:{info(){},debug(){},warn:console.warn,error:console.error}});
const {ctx,ui}=hu, handlers={}, timers=[];
let now=100000, count=0, frame, last;
Date.now=()=>now;
global.setInterval=(cb,ms)=>{timers.push([ms,cb]);return {unref(){}};};
load('kit/readonly-diag').ReadOnlyDiag=class {
    async init(){this.stats={};}
    wake(){} cancel(){} silent(){return false;}
    async discover(){return new Map();}
};
ctx.widget=null;
Object.assign(hu.settings.values,{trips:false,autoScan:false,demo:'off',language:'ru'});
ctx.signals.hasNative=()=>true;
ctx.signals.watch=async(i,n,h)=>{Object.assign(handlers,h);return {iface:i,available:true};};
ui.isVisible=()=>true;
ui.text=ui.selected=()=>{};
ui.image=async(n,c)=>{count++;frame=c;};
const screens=load('screens'),draw=screens.draw;
screens.draw=(cv,t,g,l,slots,...rest)=>{last=slots;return draw(cv,t,g,l,slots,...rest);};
async function tick(ms){
    now+=ms;
    for(const [d,cb] of timers)if(d===100)cb();
    await new Promise(r=>setImmediate(r));await hu.loopFn();
}
async function run(){
    hu.start(); await new Promise(r=>setImmediate(r));await tick(100);
    hu.display.onTab(0); await tick(100); // first editable screen after dashboard
    handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:6764});
    handlers.statusEngineTemperature({temperatureEngineOilDrive:142,temperatureEngineDrive:142});
    handlers.DataPowerTrain2({statusGearSelectionDrive:'_8'});
    await tick(300);await tick(300);await tick(300);
    assert.deepStrictEqual(last.slice(0,3).map(v=>v.n),[1691,94,94]);
    assert.strictEqual(last[3].text,'D8');
    if(process.env.G32_PREVIEW){
        const c=new (load('kit/canvas').Canvas)(1600,520);
        load('kit/record').play(frame.words(),c);
        c.text('СТЕНД',1500,28,18,'#ffb060',{literal:true});
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,'live-g32.png'),c.png());
    }
    await tick(200);
    const baseline=count;
    for(let i=0;i<5;i++){
        handlers.statusRangeTankStatus({range:527-i,fluidLevelFuelTank:43});
        await tick(100);
    }
    assert.strictEqual(count,baseline,'invisible fields generated frames');
    handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:4000});
    await tick(300);await tick(300);
    assert.strictEqual(last[0].n,1000);
    await tick(5000);
    assert.strictEqual(last[0].n,null);
    assert.strictEqual(last[0].text,'Устарело');
    assert.strictEqual(last[3].text,'Устарело');
    assert.strictEqual(last[1].n,94);
    await tick(60000);
    assert.strictEqual(last[1].text,'Устарело');
    assert.strictEqual(last[1].n,null);
    console.log('Packed G32: 1691 rpm, 94/94 C, D8. Five hidden updates produced zero frames. Visible update and expiry OK.');
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
