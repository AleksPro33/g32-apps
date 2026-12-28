'use strict';
// Replay vehicle fields and separately recorded diagnostic replies in an offline HU.
const fs = require('fs'), path = require('path'), assert = require('assert');
const stage = path.resolve(__dirname, '../dist/live_data');
const load = name => require(path.join(stage, 'source/javascript', name));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const dataDir = fs.mkdtempSync(path.join(stage,'dashboard-test-'));
const warnings = [], handlers = {}, timers = [], reads = [], fuelRows = [];
const pids = [];
const hu = require('../kit/tools/hu-stub').headUnit(stage, {fresh:true, dataDir,
    log:{info(s){if(/^fuel check /.test(s)) fuelRows.push(JSON.parse(s.slice(11)));},
        debug(){},warn:s=>warnings.push(String(s)),error:console.error}});
let now = 1798002729339, frame, last, visible = true, modeByte=1, requestCode=0;
Date.now = () => now;
global.setInterval = (cb,ms) => { timers.push([ms,cb]); return {unref(){}}; };
load('kit/readonly-diag').ReadOnlyDiag = class {
    async init(){this.stats={};}
    wake(){} cancel(){} silent(){return false;}
    async discover(){return new Map([[0x12,'0F1FE8'],[0x18,'0F21D0']]);}
    async read(addr,did){
        reads.push([addr,did]);
        if (did===0x4456) return [0x62,0x44,0x56,0,13];
        if (did===0x467e) return [0x62,0x46,0x7e,0,0x21,0,modeByte];
        if (did===0x44bb) return [0x62,0x44,0xbb,requestCode];
        return did === 0x6000 ? [0x62,0x60,0,126] : [0x62,0x44,0xbe,2,48];
    }
    async physical(addr,sid,args) {
        const pid=args[0], mask=({0:[0,0,0,1],32:[0,0,32,1],64:[64,0,0,1],96:[0,1,0,0],
            51:[99],112:[2,0,0,0x0c,0xe9,0,0,0,0,0],66:[52,8]})[pid];
        pids.push(pid);
        assert(mask,'Unexpected PID '+pid);
        return [0x41,pid].concat(mask);
    }
};
hu.ctx.widget = null;
Object.assign(hu.settings.values,{trips:true,autoScan:false,demo:'off',language:'ru',details:false,hunter:true,advanced:true,theme:'m_tricolour'});
hu.ctx.signals.hasNative = () => true;
const bcWatch = {};
hu.ctx.signals.watch = async (i,n,h,log,opts) => {
    if (h.bcDataAll) bcWatch[i]={receive:h.bcDataAll,opts,n};
    Object.assign(handlers,h);
    return {iface:i,available:true,shutdown(){delete bcWatch[i];}};
};
hu.ui.isVisible = () => visible;
hu.ui.text = hu.ui.selected = () => {};
hu.ui.image = async (n,c) => { frame=c; };
const dash = load('dashboard'), draw = dash.draw;
dash.draw = (cv,t,g,d) => { last=d; return draw(cv,t,g,d); };
const views = load('cockpit-views'), signals = views.drawSignalsHero, engine = views.drawEngineHero;
let signalData, engineData;
views.drawSignalsHero = (cv,t,g,d,more) => { signalData=d; return signals(cv,t,g,d,more); };
views.drawEngineHero = (cv,t,g,d,more,energy) => { engineData=d; return engine(cv,t,g,d,more,energy); };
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
function checkTyres() {
    const values = {avgCons1:{n:11.2,u:'l/100km'},pFL:{n:2.44},ptFL:{n:2.41},
        pFR:{n:2.4},ptFR:{n:2.5},pRL:{n:2.6},ptRL:{n:2.5},pRR:{n:2.0},ptRR:{n:2.7}};
    const snapshot = unit => dash.snapshot(id=>values[id],{},unit,'');
    assert(snapshot('UNKNOWN').tyres.every(v=>v.p===null && v.pt===null));
    const rows = [], noop = () => {};
    const cv = {roundRect:noop,strokeRoundRect:noop,quad:noop,polyline:noop,fillRect:noop,
        textWidth:()=>10,text:(s,x,y,size,c,opts)=>rows.push({s,x,c,opts})};
    const G = load('kit/gauges');
    const views = load('cockpit-views');
    views.drawSignalsHero(cv,{text:'#ffffff'},Object.assign({},G,{panel:noop}),snapshot('PSI'),noop);
    assert(!rows.some(r=>r.s==='Сверить с БК 1'));
    assert(rows.some(r=>r.s.includes('БК 1') && r.s.includes('ОЦЕНКА')));
    const actual = rows.filter(r=>r.x<1000 && r.opts.font==='num');
    assert.deepStrictEqual(actual.map(r=>r.s),['2,4','2,4','2,6','2,0']);
    assert.deepStrictEqual(rows.filter(r=>r.s.includes('ЦЕЛЬ ')).map(r=>r.s.slice(r.s.indexOf('ЦЕЛЬ '))),
        ['ЦЕЛЬ 2,4','ЦЕЛЬ 2,5','ЦЕЛЬ 2,5','ЦЕЛЬ 2,7']);
    assert.strictEqual(actual[0].c,'#ffffff');
    assert.notStrictEqual(actual[1].c,actual[0].c);
    assert.deepStrictEqual(actual[1].c,actual[2].c);
    assert.notDeepStrictEqual(actual[1].c,actual[3].c);
    for (const value of [undefined,{n:0},{n:-1},{n:10},{n:2.5,bad:true},{n:2.5,stale:true},{n:2.5,raw:true}]) {
        values.ptFL=value;
        const tyre=snapshot('BAR').tyres[0];
        assert.strictEqual(tyre.p,2.4);
        assert.strictEqual(tyre.pt,null);
    }
}
function checkTemperatures() {
    const engine = load('cockpit-views').drawEngineHero;
    const noop = () => {};
    for (const extra of [0,49]) {
        const rows = [];
        const cv = {extra,roundRect:noop,strokeRoundRect:noop,quad:noop,fillRect:noop,
            textWidth:()=>10,text:(s,x,y,size)=>rows.push({s,x,y,size})};
        for (const [atf,expected] of [[-18,'-18 °C'],[0,'0 °C'],[86,'86 °C'],[null,'—'],[NaN,'—']]) {
            const d = {atf,oil:116,rpm:950,rpmSource:'CDS',coolant:88,coolantSource:'OBD',regen:'idle'};
            for (const render of [draw,engine]) {
                rows.length=0;
                render(cv,{}, {},d,noop,noop);
                const label=rows.findIndex(r=>r.s==='МАСЛО АКПП · EGS');
                assert(label>=0);
                const value=rows[label+1];
                assert.strictEqual(value.s,expected);
                assert(value.size>=30 && value.y<504+extra);
                assert(!rows.some(r=>/ПЕРЕГРЕВ|ХОЛОСТОЙ ХОД|Прожиг не требуется/.test(r.s)));
                if (render===draw) {
                    assert(rows.some(r=>r.s==='ОЖ · OBD-II'));
                    assert.strictEqual(rows.filter(r=>r.y===value.y && r.size===value.size).length,4);
                } else {
                    assert(rows.some(r=>r.s==='ОБОРОТЫ · BMW CDS'));
                    assert(rows.some(r=>r.s==='ОХЛ. ЖИДКОСТЬ · OBD-II'));
                    assert(rows.some(r=>r.s==='Нет запроса на прожиг'));
                }
            }
        }
    }
}
function checkBoost() {
    const text=[],noop=()=>{};
    const cv={roundRect:noop,strokeRoundRect:noop,quad:noop,fillRect:noop,
        textWidth:()=>10,text:s=>text.push(s)};
    for (const [unit,n,expected] of [
        ['bar',4.28125,'0,04 бар'],['kpa',4.28125,'4,3 кПа'],['psi',4.28125,'0,6 psi'],
        ['bar',-2,'-0,02 бар'],['bar',-0.125,'0,00 бар'],['bar',0,'0,00 бар'],
        ['bar',null,'Атм. · Устарело']
    ]) {
        text.length=0;
        const displayUnits=load('units').units(k=>k==='pressureUnit'?unit:null);
        const relativeBoost=n===null?{why:expected}:{n};
        engine(cv,{}, {},{matched:true,displayUnits,relativeBoost,fuelRate:{n:0.65},regen:'idle'},noop,noop);
        const fuelIndex=text.indexOf('РАСХОД · DDE 4456');
        assert(fuelIndex>=0);
        assert.strictEqual(text[fuelIndex+1],'0,65 л/ч');
        const i=text.indexOf('НАДДУВ ОТН. АТМОСФЕРЫ');
        assert(i>=0);
        assert.strictEqual(text[i+1],expected);
    }
}
async function run(){
    checkBoost();
    checkTyres();
    checkTemperatures();
    const values={flow:{n:2},speed:{n:0},torque:{n:-10},rpm:{n:1200},pFL:{n:2.5},tank:{n:0}};
    const snapshot=()=>dash.snapshot(id=>values[id],{},null,'');
    assert.strictEqual(snapshot().instant,2);
    assert(snapshot().perHour);
    assert.strictEqual(snapshot().power,0);
    assert.strictEqual(snapshot().tyres[0].p,null);
    assert.strictEqual(snapshot().tank,0);
    values.speed.n=50; values.rpm.stale=true;
    assert.strictEqual(snapshot().instant,4);
    assert.strictEqual(snapshot().power,null);
    values.flow.n=0;
    assert.strictEqual(snapshot().instant,0);
    hu.start(); await new Promise(r=>setImmediate(r)); await tick(100);
    assert.strictEqual(last.torque,null);
    assert.strictEqual(last.atf,null);
    handlers.statusNewCurrentUnitsStatusExt({unitOfMeasurementAirPressure:1});
    handlers.statusEngineStatus({statusEngineRunDrive:'MOTOR_LAEUFT'});
    handlers.statusActualValueTorque2({actualValueTorqueCrankshaft:2470});
    handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:6764});
    handlers.statusEngineTemperature({temperatureEngineOilDrive:142,temperatureEngineDrive:142});
    handlers.DataPowerTrain2({statusGearSelectionDrive:'_8'});
    handlers.statusRangeTankStatus({fluidLevelFuelTank:43,range:527});
    handlers.statusBattery2({conditionBatteryChargingCondition:95});
    handlers.statusBordcomputerAverage({consumptionAverage1BC1:104,statusUnitOfMeasurementConsumptionBC:'VERBRAUCH_IN_L_S_100KM'});
    handlers.statusTyrePressure({actualValuePressureTyreFLH:25,actualValuePressureTyreFRH:25,actualValuePressureTyreRLH:27,actualValuePressureTyreRRH:27});
    handlers.statusTyreTemperature({actualValueTemperatureTyreFLH:54,actualValueTemperatureTyreFRH:56,actualValueTemperatureTyreRLH:52,actualValueTemperatureTyreRRH:53});
    await tick(200);
    assert.deepStrictEqual(reads,[]);
    hu.display.onTab(4); hu.handlers.BTN_ACTION(); await wait(50); hu.display.onTab(0);
    await wait(250); await tick(300);
    assert.deepStrictEqual(warnings,[]);
    assert.deepStrictEqual(reads,[[0x12,0x4456],[0x18,0x6000],[0x12,0x44be],[0x12,0x467e],[0x12,0x44bb]]);
    assert.strictEqual(last.flow,0.65);
    assert.strictEqual(last.dde,true);
    assert.strictEqual(last.regen,'idle');
    assert.deepStrictEqual([last.torque,Math.round(last.power),last.gear,last.oil,last.coolant,last.atf],[211.5,51,'D8',94,94,86]);
    assert.deepStrictEqual([last.battery,last.tank,last.range,last.avg,last.instant],[95,43,527,10.4,null]);
    assert.strictEqual(last.soot.toFixed(2),'8.55');
    assert.deepStrictEqual(last.tyres.map(v=>[v.p,v.t]),[[2.5,14],[2.5,16],[2.7,12],[2.7,13]]);
    assert(last.tyres.every(v=>v.pt===null));
    save('dashboard');
    // Same gear number throughout, only the transmission programme changes.
    handlers.statusFESVehicleDynamicSwitchHMI({actualValueModeDrivingExperience:'SPORT_DYNAMIC'});
    await tick(200);
    assert.strictEqual(last.gear,'D8');
    handlers.dataDisplayGearbox({displayPositionGearbox:'D',displayProgramGearbox:'S_MINUS_PROGRAMM'});
    await tick(200);
    assert.strictEqual(last.gear,'S8');
    handlers.dataDisplayGearbox({displayPositionGearbox:'D',displayProgramGearbox:'DUNKELSCHALTUNG'});
    await tick(200);
    assert.strictEqual(last.gear,'D8');
    for (const [program, expected] of [['S_MINUS_PROGRAMM','S8'],['M_MINUS_PROGRAMM','M8'],['DUNKELSCHALTUNG','D8']]) {
        handlers.dataDisplayGearboxSecure({dummy1:'_8_P_GANG',dummy4:'D',dummy2:program});
        await tick(200);
        assert.strictEqual(last.gear,expected);
        save('dashboard-'+expected);
        handlers.DataPowerTrain2({statusGearSelectionDrive:'_8'});
        await tick(200);
        assert.strictEqual(last.gear,expected,'gear-only notifications must not reset the programme');
    }
    const sameDashboard = frame;
    handlers.statusTyrePressure({actualValuePressureTyreFLH:24,actualValuePressureTyreFRH:24,actualValuePressureTyreRLH:20,actualValuePressureTyreRRH:26});
    handlers.statusTargetTyrePressure({targetPressureTyreFLH:25,targetPressureTyreFRH:25,targetPressureTyreRLH:27,targetPressureTyreRRH:27});
    handlers.statusTyreTemperature({actualValueTemperatureTyreFLH:45,actualValueTemperatureTyreFRH:45,actualValueTemperatureTyreRLH:44,actualValueTemperatureTyreRRH:44});
    await tick(200);
    assert.strictEqual(frame,sameDashboard,'invisible wheel data must not repaint the gauges');
    hu.display.onTab(2); await tick(100);
    assert.deepStrictEqual(signalData.tyres.map(v=>[v.p,v.pt,v.t]),[[2.4,2.5,5],[2.4,2.5,5],[2,2.7,4],[2.6,2.7,4]]);
    save('tyres');
    const sameWheels = frame;
    handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:4000});
    await tick(100);
    assert.strictEqual(frame,sameWheels,'invisible rpm must not repaint wheel data');
    assert(!pids.includes(0x70),'the main dashboard does not request boost');
    assert(!pids.includes(0x33));
    const fuelCount=()=>reads.filter(r=>r[1]===0x4456).length;
    assert(fuelCount()>=1);
    hu.display.onTab(3);
    for(let i=0;i<150&&(!pids.includes(0x70)||!pids.includes(0x33)||!fuelCount());i++) await wait(10);
    await tick(100);
    assert.strictEqual(engineData.relativeBoost.n,4.28125);
    assert.strictEqual(pids.filter(p=>p===0x33).length,1);
    assert.strictEqual(pids.filter(p=>p===0x70).length,1);
    assert(fuelCount()>=1 && fuelCount()<=3,'one shared rate across dashboard, trip and engine');
    assert.strictEqual(engineData.fuelRate.n,0.65);
    assert(!pids.includes(0x5e));
    assert.deepStrictEqual([engineData.atf,engineData.rpm,engineData.rpmSource,engineData.coolantSource],[86,1000,'CDS','CDS']);
    save('engine');
    // At 2 s boost and fuel are due. At 5 s renew atmospheric pressure too.
    async function renew(ms, pid, count) {
        await tick(ms);
        for(let i=0;i<150&&pids.filter(p=>p===pid).length<count;i++) await wait(10);
        await tick(1);
        assert.strictEqual(pids.filter(p=>p===pid).length,count);
    }
    await renew(2000,0x70,2);
    assert.strictEqual(pids.filter(p=>p===0x33).length,1);
    await renew(3000,0x33,2);
    // The extra 5 s on the overview also makes a new DPF mode/request cycle due.
    const requestCount=()=>reads.filter(r=>r[1]===0x44bb).length;
    for(let i=0;i<80&&requestCount()<2;i++) await wait(10);
    assert.strictEqual(requestCount(),2);
    const boostReads=pids.filter(p=>p===0x70).length;
    const fuelReads=fuelCount();
    assert(fuelReads>=2 && reads.every(r=>r[1]!==0x4456||r[0]===0x12));
    hu.display.onTab(0); await tick(100);
    async function refresh() {
        now+=10000;
        handlers.statusEngineStatus({statusEngineRunDrive:'MOTOR_LAEUFT'});
        handlers.statusActualValueTorque2({actualValueTorqueCrankshaft:2470});
        handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:6764});
        handlers.DataPowerTrain2({statusGearSelectionDrive:'_8'});
        const expected=modeByte & 2 ? 0x467e : 0x44bb;
        const start=reads.length;
        for(let i=0;i<80&&!reads.slice(start).some(r=>r[1]===expected);i++) await wait(10);
        await tick(200);
    }
    requestCode=4;
    await refresh();
    assert.strictEqual(last.regen,'requested');
    assert.strictEqual(requestCount(),3);
    save('requested');
    modeByte=3;
    await refresh();
    assert.strictEqual(last.regen,'active');
    assert.strictEqual(pids.filter(p=>p===0x70).length,boostReads,'no boost polling after leaving the engine overview');
    assert.strictEqual(fuelCount(),fuelReads+2,'dashboard shares the trip read and keeps polling');
    assert.strictEqual(last.flow,0.65);
    assert.strictEqual(pids.filter(p=>p===0x33).length,2,'no ambient polling after leaving the engine overview');
    assert.strictEqual(requestCount(),3,'active mode skips the request flag');
    save('active');
    hu.display.onTab(2); await tick(100);
    handlers.statusNewCurrentUnitsStatusExt({unitOfMeasurementAirPressure:2});
    await tick(200);
    assert(signalData.tyres.every(v=>v.p===null && v.pt===null));
    handlers.statusTyrePressure({actualValuePressureTyreFLH:2500,actualValuePressureTyreFRH:65535});
    handlers.statusTargetTyrePressure({targetPressureTyreFLH:2600,targetPressureTyreFRH:2500,targetPressureTyreRLH:65535,targetPressureTyreRRH:0});
    handlers.statusActualValueTorque2({actualValueTorqueCrankshaft:-1});
    await tick(200);
    assert.strictEqual(signalData.tyres[0].p,2.5);
    assert.strictEqual(signalData.tyres[1].p,null);
    assert.deepStrictEqual(signalData.tyres.map(v=>v.pt),[2.6,2.5,null,null]);
    hu.display.onTab(0); await tick(100);
    assert.strictEqual(last.torque,null);
    assert.strictEqual(last.power,null);
    const count=reads.length;
    visible=false; await tick(61000); await wait(120);
    assert.strictEqual(reads.length,count);
    // The existing trip feed is enough with RHMI hidden, without another scan.
    const tripTimer=timers.find(pair=>pair[0]===500)[1];
    handlers.statusCarSpeed2({speedVehicleCentreOfGravity:3200});
    handlers.statusInjectionVolume({injectionVolumeFuelEngine:65486});
    now+=100;
    handlers.statusInjectionVolume({injectionVolumeFuelEngine:0});
    tripTimer();
    const injectionFile=path.join(dataDir,'injection-check.json');
    const stored=JSON.parse(fs.readFileSync(injectionFile,'utf8'));
    assert.strictEqual(stored.current.count,50);
    assert.strictEqual(stored.current.wraps,1);
    assert.strictEqual(stored.current.comparison,null);
    assert.strictEqual(reads.length,count);
    visible=true; await tick(100);
    assert.deepStrictEqual([last.atf,last.soot,last.power,last.gear,last.battery],[null,null,null,null,null]);
    assert(last.tyres.every(v=>v.p===null && v.pt===null));
    save('dashboard-expired');
    assert.strictEqual(last.regen,null);
    assert.strictEqual(fuelRows.length,0);
    const recorder = ['de.bmw.infotainment.resetlogic.ResetLogic2'];
    assert.deepStrictEqual(Object.keys(bcWatch),recorder);
    hu.display.onTab(1); await tick(100);
    save('injection-trip');
    hu.display.onTab(5);
    await tick(100);
    const manifest = require(path.join(stage,'source/manifest.json'));
    const names = ['ResetLogic','ResetLogic2','ResetLogic3'];
    assert.strictEqual(Object.keys(bcWatch).length,3);
    names.forEach((name,index)=>{
        const iface='de.bmw.infotainment.resetlogic.'+name;
        const w=bcWatch[iface];
        assert.strictEqual(w.n,'1');
        assert.strictEqual(manifest.proxies[iface].attributes.bcDataAll,'rs');
        assert.strictEqual(w.opts.pollMs,5000);
        w.opts.onService('online');
        w.opts.onSubscription('bcDataAll','ok');
        const row = {resetOption:'STARTOFDRIVING',currentConsumption:42,consumptionCombustionCurrentDigit:50+index,
            dateTimeTrip:{day:0,hour:0,minute:5,second:1},speedAverage:240};
        w.receive(index===2 ? {bcData3:[row]} : {bcData:[row]});
    });
    assert.strictEqual(manifest.proxies['de.bmw.infotainment.resetlogic.ResetLogic2'].attributes.gwsz,'rs');
    assert.strictEqual(manifest.proxies['de.bmw.infotainment.KombiIF'].attributes.statusBordcomputerTravelStart,'rs');
    handlers.statusBordcomputerTravelStart({hourDepartureBC:9,minuteDepartureBC:15});
    handlers.statusBordcomputerTravelData({rideDurationMinutes:5,wayPassed:2});
    handlers.statusRangeTankStatus({mileageKilometre:100002});
    handlers.gwsz({drivenDistance:100002,unit:'KM'});
    handlers.currentConsumption({consumptionCombustionCurrentDigit:81,consumptionCombustionCurrentScale:80,combustionUnit:1});
    handlers.statusCarSpeed2({speedVehicleCentreOfGravity:3200});
    const timer=timers.filter(pair=>pair[0]===250).pop()[1];
    timer();
    assert.strictEqual(fuelRows.length,1);
    assert.strictEqual(fuelRows[0].current.digit,81);
    assert.deepStrictEqual(names.map(k=>fuelRows[0].bc[k].data.rows[0][1]),[42,51,52]);
    assert(names.every(k=>fuelRows[0].bc[k].sub==='ok' && fuelRows[0].bc[k].service==='online'));
    assert.strictEqual(fuelRows[0].speed64.raw,3200);
    assert.strictEqual(fuelRows[0].bc.ResetLogic2.data.trip.dateTimeTrip.minute,5);
    assert.strictEqual(fuelRows[0].travel.statusBordcomputerTravelStart.data.hour,9);
    assert.strictEqual(fuelRows[0].travel.statusBordcomputerTravelData.data.wayPassed,2);
    assert.strictEqual(fuelRows[0].travel.statusRangeTankStatus.data.mileageKilometre,100002);
    assert.strictEqual(fuelRows[0].travel.gwsz.data.drivenDistance,100002);
    hu.display.onTab(0); await tick(1100); timer();
    handlers.gwsz({drivenDistance:123456,unit:0}); timer();
    assert.deepStrictEqual(Object.keys(bcWatch),recorder);
    hu.settings.set('trips',false);
    const stopped=JSON.parse(fs.readFileSync(injectionFile,'utf8'));
    assert.strictEqual(stopped.current,null);
    assert.strictEqual(stopped.partial[0].endReason,'disabled');
    assert.deepStrictEqual(Object.keys(bcWatch),[]);
    assert.strictEqual(fuelRows.length,1);
    assert.strictEqual(last.instant,null);
    console.log('Dashboard: G32 replay, metric power, consumption, four tyres, hidden page and expiry OK');
}
run().then(()=>process.exit(0),e=>{ console.error(e);process.exit(1); });
