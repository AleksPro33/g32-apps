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
function checkProgrammes() {
    const secure = S.sourcesOf(gear)[2], alt = {i:'de.bmw.infotainment.misc.MDrive', f:'dataDisplayGearbox'};
    const store = {};
    let loads = 0;
    const reader = S.programmeReader(i => {
        assert.strictEqual(i,secure.i);
        loads++;
        // Arbitrary fixture codes, not a hardcoded wire mapping.
        return {fields:{dataDisplayGearboxSecure:{schema:{e:[{n:'dummy2',t:'Enum',e:{S_MINUS_PROGRAMM:201,M_MINUS_PROGRAMM:202}}]}}}};
    });
    const send = (s,v,t) => { store[s.i+' '+s.f]={v,t}; reader(store,s.i,s.f); };
    const display = (text,t) => S.gearLabel({text},store,t,5000).text;
    send(alt,{displayProgramGearbox:'S_MINUS_PROGRAMM'},1);
    assert.strictEqual(display('D8',2),'S8');
    send(secure,{dummy4:4,dummy2:202},3);
    assert.strictEqual(display('D7',4),'M7');
    assert.strictEqual(display('D8',5003),'D8');
    assert.strictEqual(display('D8',2),'S8');
    send(secure,{dummy4:'D',dummy2:201},5004);
    for (let n=1;n<=8;n++) assert.strictEqual(display('D'+n,5005),'S'+n);
    for (const pos of ['P','R','N','N or P','D9']) assert.strictEqual(display(pos,5005),pos);
    send(secure,{dummy4:'D',dummy2:255},5006);
    assert.strictEqual(display('D8',5007),'D8');
    assert.strictEqual(loads,1);
    send(secure,{dummy4:'D',dummy2:'S_MINUS_PROGRAMM'},5010);
    send(primary,{statusGearSelectionDrive:'R'},5011);
    send(primary,{statusGearSelectionDrive:'_1'},5012);
    assert.strictEqual(display('D1',5013),'D1');
    send(secure,{dummy4:'P',dummy2:'M_MINUS_PROGRAMM'},5014);
    assert.strictEqual(display('D1',5015),'D1');
    send(alt,{displayProgramGearbox:'S_MINUS_PROGRAMM'},5016);
    assert.strictEqual(display('D1',5017),'D1');
    send(secure,{dummy4:'D',dummy2:'M_MINUS_PROGRAMM'},5018);
    assert.strictEqual(display('D1',5019),'M1');
    send(secure,{dummy4:'D',dummy2:'DUNKELSCHALTUNG'},5020);
    assert.strictEqual(display('D1',5021),'D1');
    send(alt,{displayProgramGearbox:'M_MINUS_PROGRAMM'},9000);
    assert.strictEqual(display('D2',10020),'M2');
    assert.strictEqual(display('D2',14000),'D2');
    const unavailable = S.programmeReader(() => { throw Error('missing schema'); });
    const k = secure.i+' '+secure.f;
    store[k]={t:15000,v:{dummy2:201,dummy4:4}};
    unavailable(store,secure.i,secure.f);
    assert.strictEqual(display('D8',15001),'D8');
    send(alt,{displayProgramGearbox:'S_MINUS_PROGRAMM'},15002);
    assert.strictEqual(display('D3',15003),'S3','unavailable wire mapping must not suppress the backup');
    for (const raw of [7,255,'SIGNAL_UNGUELTIG','UNKNOWN']) {
        send(secure,{dummy4:4,dummy2:raw},15004);
        assert.strictEqual(display('D3',15005),'S3');
        assert.strictEqual(display('P',15005),'P');
        assert.strictEqual(display('D3',20002),'D3','backup expires independently');
    }
    send(secure,{dummy4:4,dummy2:'DUNKELSCHALTUNG'},15006);
    send(secure,{dummy4:4,dummy2:7},15007);
    assert.strictEqual(display('D3',15008),'D3','no resurrection after an explicit return');
    send(alt,{displayProgramGearbox:'M_MINUS_PROGRAMM'},15009);
    assert.strictEqual(display('D3',15010),'M3');
    send(secure,{dummy4:'R',dummy2:7},15011);
    assert.strictEqual(display('D3',15012),'D3');
    assert.deepStrictEqual(S.gearLabel({bad:true},store,15001,5000),{bad:true});
}
checkProgrammes();
for (const raw of [null, -1, 255, 256, NaN, 'error']) {
    assert(S.value(S.ITEMS.oil,S.ITEMS.oil,{temperatureEngineOilDrive:raw}).bad);
}
assert(S.value(S.ITEMS.avgCons1,S.ITEMS.avgCons1,{consumptionAverage1BC1:103}).bad);
const dataDir = fs.mkdtempSync(path.join(stage,'sources-test-'));
const trip = {start:1798002246832, end:1798002729339, driveMs:389227, idleMs:93280, noFuelMs:482507,
    km:2.726, l:0, lIdle:0, vmax:58.73, odo0:null, odo1:null, tank0:34, tank1:34, src:{}};
const legacy=Array.from({length:5},(_,i)=>Object.assign({},trip,{start:trip.start-(5-i)*3600000,src:null}));
legacy[4].start=Date.UTC(2179,5,5);
legacy[4].km=10.804;
const damaged=Object.assign({},trip,{start:Date.UTC(2179,5,5),end:Date.UTC(2179,5,5)});
fs.writeFileSync(path.join(dataDir,'trips.json'),JSON.stringify({v:2,price:92,cur:damaged,trips:legacy}));
const hu = require('../kit/tools/hu-stub').headUnit(stage, {fresh:true, dataDir,
    log:{info(){},debug(){},warn:console.warn,error:console.error}});
const handlers = {}, timers = [], watches = [];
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
hu.ctx.canvas=(w,h)=>Object.assign(new (load('kit/record').Recorder)(w,h),{own:true});
Object.assign(hu.settings.values,{trips:true,autoScan:false,demo:'off',language:'ru',details:false,hunter:true,advanced:true});
hu.ctx.signals.hasNative = () => true;
hu.ctx.signals.watch = async (i,n,h,log,opts) => {
    const w={iface:i,available:true,opts,h,shutdown(){w.closed=true;}};
    watches.push(w); Object.assign(handlers,h); return w;
};
let visible=true;
hu.ui.isVisible = () => visible;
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
    assert(handlers.bcDataAll, 'BMW history already active behind the dashboard');
    const G=load('kit/gauges'), original=G.readout, shown={};
    G.readout=(cv,t,x,y,c)=>{shown[c.label]=c.text;return original(cv,t,x,y,c);};
    hu.display.onTab(1); await tick(300);save('trip-wait');
    assert.strictEqual(shown['Путь'],null);
    const bcWatch=watches.find(w=>w.iface.endsWith('.ResetLogic2'));
    assert.strictEqual(bcWatch.opts.pollMs,5000);
    assert.strictEqual(watches.filter(w=>w.iface.endsWith('.KombiIF')).length,1);
    const before=fs.readFileSync(path.join(dataDir,'trips.json'),'utf8');
    const sendStart=minute=>handlers.statusBordcomputerTravelStart({yearDepartureBC:2026,monthDepartureBC:12,
        dayDepartureBC:23,hourDepartureBC:7,minuteDepartureBC:minute});
    const sendPath=()=>handlers.statusBordcomputerTravelData({rideDurationHours:1,rideDurationMinutes:49,wayPassed:90});
    sendStart(50); sendPath();
    handlers.bcDataAll({activeResetLogic:4,bcUnits:{consumption:'CONSUMPTION_KM',tachoDigital:'KILOMETERS'},
        bcData:[{resetOption:'REFUEL',consumptionCombustionAverageDigit:92},
            {resetOption:'STARTOFDRIVING',dateTimeReset:{year:26,month:12,day:23,hour:7,minute:50,second:26},
             dateTimeTrip:{day:0,hour:1,minute:49,second:16},speedAverage:512,consumptionCombustionAverageDigit:99}]});
    await tick(1100);save('whole');
    assert.deepStrictEqual([shown['Путь'],shown['Длительность'],shown['Средняя скорость'],shown['Средний расход БК'],
        shown['Топливо · расчёт'],shown['Стоимость · расчёт']],['90','01:49:16','51,2','9,9','8,91','820']);
    const history=watches.filter(w=>w.iface.includes('ConsumptionHistory'));
    assert.strictEqual(history.length,2);
    const manifest=require(path.join(stage,'source/manifest.json'));
    for (const w of history) {
        assert.deepStrictEqual(manifest.proxies[w.iface].attributes,{counterDistance:'rs',resetOption:'rs',unitDistance:'rs'});
        assert.strictEqual(w.opts.pollMs,5000);
    }
    let h=history[0].h;
    h.unitDistance('KM');h.counterDistance(904);
    await tick(1100);save('trip');
    assert.deepStrictEqual([shown['Путь'],shown['Топливо · расчёт'],shown['Стоимость · расчёт']],['90,4','8,95','823']);
    sendStart(51);sendPath(); await tick(1100);save('trip-conflict');
    assert.strictEqual(shown['Путь'],null);
    assert.strictEqual(shown['Стоимость · расчёт'],null);
    sendStart(50);await tick(1100);
    assert.strictEqual(shown['Путь'],null);
    sendPath();await tick(5100);save('trip-cluster');
    assert.strictEqual(shown['Путь'],'90');
    assert.strictEqual(shown['Длительность'],'01:49');
    assert.strictEqual(shown['Топливо · расчёт'],null);
    assert.strictEqual(fs.readFileSync(path.join(dataDir,'trips.json'),'utf8'),before);
    G.readout=original;
    hu.display.onTab(1); await tick(300);save('totals-empty');
    assert(!bcWatch.closed);
    assert(history.every(w=>!w.closed));
    assert.strictEqual(watches.filter(w=>w.iface.endsWith('.ResetLogic2')).length,1);
    hu.display.onTab(2); await tick(100); hu.display.onTab(2); await tick(300);
    assert(panel.rows.some(row=>row.sourceWarn && row.source.includes('Масштаб?')));
    assert(panel.rows.some(row=>row.source==='BMW CDS' && row.text==='62 °C'));
    save('signals');
    hu.display.onTab(0); await tick(100); hu.display.onTab(0); await tick(6000);
    assert.strictEqual(last[0].text,'Устарело');
    save('expired');
    // No rendering, just the real background timer and SOME/IP callbacks.
    const file=path.join(dataDir,'bmw-trips.json');
    const stored=()=>JSON.parse(fs.readFileSync(file,'utf8'));
    const record=()=>timers.filter(t=>t[0]===500).forEach(t=>t[1]());
    const packet=(hour,raw)=>{
        handlers.statusBordcomputerTravelStart({yearDepartureBC:2026,monthDepartureBC:12,
            dayDepartureBC:23,hourDepartureBC:hour,minuteDepartureBC:0});
        handlers.statusBordcomputerTravelData({rideDurationHours:0,rideDurationMinutes:41,wayPassed:Math.round(raw/10)});
        handlers.bcDataAll({activeResetLogic:4,bcUnits:{consumption:'CONSUMPTION_KM',tachoDigital:'KILOMETERS'},
            bcData:[{resetOption:4,dateTimeReset:{year:26,month:12,day:23,hour,minute:0,second:12},
                dateTimeTrip:{day:0,hour:0,minute:41,second:16},speedAverage:512,consumptionCombustionAverageDigit:99}]});
        h.unitDistance('KM'); h.resetOption('DEFAULT'); h.counterDistance(raw);
        handlers.statusCarSpeed2({speedVehicleCentreOfGravity:6400});
        handlers.statusRangeTankStatus({fluidLevelFuelTank:34});
        record();
    };
    visible=false;
    const prev=now;
    now=Date.UTC(2179,5,5); record();
    assert.strictEqual(fs.readFileSync(path.join(dataDir,'trips.json'),'utf8'),before);
    now=prev;
    packet(1,354);
    assert.deepStrictEqual(stored().legacy,legacy);
    assert.strictEqual(stored().current.km,35.4);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dataDir,'trips.json'),'utf8')).clockError.start,damaged.start);
    for(let i=2;i<=8;i++) {
        now+=3600000; packet(i,353+i);
        assert.strictEqual(stored().trips.length,i-2);
        now+=10000; packet(i,353+i);
        assert.strictEqual(stored().trips.length,i-1);
    }
    const row=stored().trips[0];
    assert.strictEqual(row.vmax,100);
    assert.strictEqual(row.litres.toFixed(2),'3.50');
    assert.strictEqual(row.cost.toFixed(0),'322');
    assert.strictEqual(row.tank1,34);
    assert.strictEqual(row.tank0,null);
    assert.deepStrictEqual(stored().legacy,legacy);
    const table=G.table;let rows,totals;
    const tap=key=>frame.targets.find(t=>t.key===key).run();
    G.table=(c,t,x,y,w,cols,data,opts)=>{
        if(cols.length===9) rows=data;
        if(cols.length===6) totals=data;
        return table(c,t,x,y,w,cols,data,opts);
    };
    visible=true;
    hu.display.onTab(1); await tick(1100);save('history');
    assert.strictEqual(rows.length,5);
    assert.strictEqual(rows[0][2],'36,0');
    tap('trip-older');await tick(1100);save('older');
    assert.strictEqual(rows.length,2);
    assert.deepStrictEqual(rows[1].slice(2,7),['35,4','51,2','9,9','3,50','322']);
    tap('trip-newer');await tick(1100);
    tap('trip-archive');await tick(1100);save('archive');
    assert.strictEqual(rows.length,5);
    assert.strictEqual(rows[0][0],'Дата неизвестна');
    assert.strictEqual(rows[0][2],'10,8');
    assert(rows[1][0].includes('2026'));
    assert.deepStrictEqual(rows[0].slice(4,7),['—','—','—']);
    tap('trip-bmw');await tick(1100);
    assert.strictEqual(rows[0][2],'36,0');
    tap('totals');await tick(1100);save('totals');
    assert.deepStrictEqual(totals.map(r=>r[1]),['1','5','8','8','8','8']);
    assert.deepStrictEqual(totals[0].slice(2),['36,1','3,57','9,9','329']);
    assert.deepStrictEqual(totals[2].slice(2),['286,0','28,31','9,9','2605']);
    assert(frame.targets.some(t=>t.key==='price'));
    tap('trips');await tick(1100);
    assert.deepStrictEqual(stored().legacy,legacy);
    hu.display.onTab(5);await tick(1100);
    const active=name=>watches.filter(w=>w.iface.endsWith('.'+name) && !w.closed);
    assert.strictEqual(active('ResetLogic2').length,1);
    assert.strictEqual(active('ConsumptionHistory2').length,1);
    handlers.bcDataAll=active('ResetLogic2')[0].h.bcDataAll;
    h=active('ConsumptionHistory2')[0].h;
    // The recorder keeps its own cluster receiver while Hunter observes it too.
    const cluster=watches.find(w=>w.iface.endsWith('.KombiIF')).h;
    handlers.statusBordcomputerTravelStart=cluster.statusBordcomputerTravelStart;
    handlers.statusBordcomputerTravelData=cluster.statusBordcomputerTravelData;
    now+=3600000;packet(9,371);
    now+=10000;packet(9,372);
    assert.strictEqual(stored().current.km,37.2);
    assert.strictEqual(stored().trips.length,8);
    hu.display.onTab(1);await tick(1100);
    assert.strictEqual(active('ResetLogic2').length,1);
    hu.settings.set('demo','on');await tick(300);
    assert(bcWatch.closed && history.every(w=>w.closed));
    assert.strictEqual(active('ResetLogic2').length,0);
    assert.deepStrictEqual(stored().legacy,legacy);
    console.log('G32 replay OK: both screens, gear selection, elapsed data, signal sources, trip pages');
}
run().then(()=>process.exit(0),e=>{ console.error(e);process.exit(1); });
