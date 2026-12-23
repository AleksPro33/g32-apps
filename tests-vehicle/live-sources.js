'use strict';
// Replay a single set of G32 fields via the packed app, offline. No car requests.
const fs = require('fs'), path = require('path'), assert = require('assert');
const stage = path.resolve(__dirname, '../dist/live_data');
const load = name => require(path.join(stage, 'source/javascript', name));
const S = load('signals'), gear = S.ITEMS.gear;
const [primary, other, , manual] = S.sourcesOf(gear);
const samples = {
    [primary.i + ' ' + primary.f]: { t: 10, v: { statusGearSelectionDrive: '_1' } },
    [other.i + ' ' + other.f]: { t: 20, v: { statusActualStageDrive: 0 } },
    [manual.i + ' ' + manual.f]: { t: 30, v: { currentGear: 103 } }
};
assert.strictEqual(S.carPick(gear, samples, 40, 5000).s.f, primary.f);
assert.strictEqual(S.carPick(gear, samples, 5025, 5000).s.f, other.f);
assert.strictEqual(S.carPick(gear, {[manual.i + ' ' + manual.f]:samples[manual.i + ' ' + manual.f]}, 40, 5000), null);
assert(S.value(gear, primary, {statusGearSelectionDrive:'_9'}).bad);
for (const raw of [null, -1, 255, 256, NaN, 'error']) {
    assert(S.value(S.ITEMS.oil,S.ITEMS.oil,{temperatureEngineOilDrive:raw}).bad);
}
assert(S.value(S.ITEMS.avgCons1,S.ITEMS.avgCons1,{consumptionAverage1BC1:103}).bad);
const dataDir = fs.mkdtempSync(path.join(stage,'sources-test-'));
const trip = {start:1798002246832, end:1798002729339, driveMs:389227, idleMs:93280, noFuelMs:482507,
    km:2.726, l:0, lIdle:0, vmax:58.73, odo0:null, odo1:null, tank0:34, tank1:34, src:{}};
fs.writeFileSync(path.join(dataDir,'trips.json'),JSON.stringify({v:2,price:92,cur:trip}));
const hu = require('../kit/tools/hu-stub').headUnit(stage, {fresh:true, dataDir,
    log:{info(){},debug(){},warn:console.warn,error:console.error}});
const handlers = {}, timers = [];
let now = trip.end, frame, last, panel;
Date.now = () => now;
global.setInterval = (cb,ms) => { timers.push([ms,cb]); return {unref(){}}; };
load('kit/readonly-diag').ReadOnlyDiag = class {
    async init(){this.stats={};}
    wake(){} cancel(){} silent(){return false;}
    async discover(){return new Map();}
    async physical(addr,sid,args) {
        const pid=args[0], mask=({0:[0,0,0,1],32:[0,0,0,1],64:[64,0,0,0]})[pid];
        assert(mask,'Unexpected PID '+pid);
        return [0x41,pid].concat(mask);
    }
};
hu.ctx.widget = null;
Object.assign(hu.settings.values,{trips:true,autoScan:false,demo:'off',language:'ru',details:false,hunter:true,advanced:true});
hu.ctx.signals.hasNative = () => true;
hu.ctx.signals.watch = async (i,n,h) => { Object.assign(handlers,h); return {iface:i,available:true}; };
hu.ui.isVisible = () => true;
hu.ui.text = hu.ui.selected = () => {};
hu.ui.image = async (n,c) => { frame=c; };
const screens=load('screens'), draw=screens.draw, pages=load('pages'), list=pages.listPanel;
screens.draw=(cv,t,g,l,slots,...rest)=>{last=slots;return draw(cv,t,g,l,slots,...rest);};
pages.listPanel=(cv,t,g,fit,o)=>{panel=o;return list(cv,t,g,fit,o);};
async function tick(ms) {
    now+=ms;
    for (const [d,cb] of timers) if(d===100) cb();
    await new Promise(r=>setImmediate(r));
    await hu.loopFn();
}
function save(name) {
    if (!process.env.G32_PREVIEW) return;
    const c=new (load('kit/canvas').Canvas)(1600,520);
    load('kit/record').play(frame.words(),c);
    c.text('СТЕНД',1500,28,18,'#ffb060',{literal:true});
    fs.writeFileSync(path.join(process.env.G32_PREVIEW,name+'.png'),c.png());
}
async function run(){
    hu.start(); await new Promise(r=>setImmediate(r)); await tick(100);
    hu.display.onTab(0); await tick(100);
    handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:2812});
    handlers.statusEngineTemperature({temperatureEngineOilDrive:110,temperatureEngineDrive:112});
    handlers.DataPowerTrain2({statusGearSelectionDrive:'_1'});
    handlers.statusRangeTankStatus({fluidLevelFuelTank:34,range:378});
    handlers.statusBattery2({conditionBatteryChargingCondition:95});
    handlers.statusEngineStatus({statusEngineRunDrive:'MOTOR_LAEUFT'});
    handlers.ExteriorTemperature({temperatureExterior:83});
    handlers.statusBordcomputerAverage({consumptionAverage1BC1:103,consumptionAverage2BC2:103,
        statusUnitOfMeasurementConsumptionBC:'VERBRAUCH_IN_L_S_100KM'});
    await tick(300);await tick(300);
    assert.deepStrictEqual(last.slice(0,3).map(v=>v.n),[703,62,64]);
    assert.strictEqual(last[3].text,'D1');
    assert(last[0].name.includes('BMW CDS'));
    save('instruments');
    hu.display.onTab(0); await tick(300);await tick(300);
    assert.deepStrictEqual(last.map(v=>v.n),[34,378,95,1.5]);
    assert(last[0].noFraction);
    save('range');
    await new Promise(resolve=>setTimeout(resolve,150));
    hu.display.onTab(1); await tick(300);save('trip');
    hu.display.onTab(1); await tick(300);save('totals');
    hu.display.onTab(2); await tick(300);
    assert(panel.rows.some(row=>row.sourceWarn && row.source.includes('Масштаб?')));
    assert(panel.rows.some(row=>row.source==='BMW CDS' && row.text==='62 °C'));
    save('signals');
    hu.display.onTab(0); await tick(100); hu.display.onTab(0); await tick(6000);
    assert.strictEqual(last[0].text,'Устарело');
    save('expired');
    console.log('G32 replay OK: both screens, gear selection, elapsed data, signal sources, trip pages');
}
run().then(()=>process.exit(0),e=>{ console.error(e);process.exit(1); });
