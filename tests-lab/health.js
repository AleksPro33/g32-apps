'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {create,fields,good,valid,PAGES,SIZE,MAX}=require('../apps/g32_lab/health');
const {create:record}=require('../apps/g32_lab/recorder');
const eq=assert.deepStrictEqual,base=1700000000000;
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'g32-health-'));
const spec=require('../dist/g32_lab/source/manifest.json').proxies;
for(const f of fields)if(!f.manual)assert(['s','rs'].includes(spec[f.iface].attributes[f.field]),f.key);
async function archive(){
    const dir=tmp();let t=0,w=base;
    const init=()=>create(dir,()=>t,()=>w+t);
    const a=init();await a.ready;eq(a.snapshot().rows,[]);
    for(const k of ['__proto__','unlisted','constructor','latitude'])a.receive(k,1);
    a.receive('soc12',123);a.receive('rpm',NaN);a.receive('soot',10);
    a.diagnostic({values:{},dde:'offline',egs:'timeout'});
    a.close();eq(fs.readdirSync(dir),[]);
    for(const f of fields)assert(!good(f,null)&&!good(f,Infinity)&&!good(f,'1'));
    a.receive('oil',-10);t++;a.receive('oil',0);t++;a.receive('oil',-3);
    eq(a.snapshot().rows[0].values.oil,[-3,-10,0,2,3,2]);
    a.status('oil','offline');assert(a.snapshot().age.oil===undefined);
    a.receive('oil',1);eq(a.snapshot().rows[0].values.oil[5],2);
    a.receive('heatDR',0);t+=60000;a.tick(t);
    const restarted=init();await restarted.ready;
    eq(restarted.snapshot().rows,a.snapshot().rows);eq(restarted.snapshot().age,{});
    t+=300001;a.receive('soc12',0);eq(a.snapshot().rows.length,2);
    w+=700000;a.receive('rpm',0);eq(a.snapshot().rows.length,3);
    t-=500;a.receive('gearNo',4);eq(a.snapshot().rows.length,4);
    assert(a.diagnostic({values:{soot:3.74,ash:0,atf:74,regen:2},dde:'partial',egs:'ok'}));
    assert(a.diagnostic({values:{soot:4.15,regen:0},dde:'partial',egs:'unknown'}));
    const s=a.snapshot();eq(s.rows.length,5);eq(s.recent.atfEgs.values.atfEgs[0],74);
    assert(!s.recent.soot.values.atfEgs);eq(s.state.atfEgs,'unknown');
    eq(s.recent.regen.values.regen[0],0);eq(s.recent.soot.values.soot[0],4.15);
    assert(!valid(Object.assign({},s.rows[0],{values:{rpm:[0,-1,50,0,1,0]}}),0));
    const file=path.join(dir,'lab-health-0.json');
    const exportData=require('../tools/g32-health-export').report;
    const once=exportData([dir]);
    eq(once.intervals,5);eq(once.damaged,0);
    eq(exportData([dir,dir]),once);
    assert(once.tsv.includes('Масса сажи')&&once.tsv.includes('4,15')&&once.tsv.includes('Идёт'));
    fs.writeFileSync(file,'{oops');const bad=init();await bad.ready;eq(bad.snapshot().skipped,1);
    eq(exportData([dir]).damaged,1);
    eq(bad.snapshot().rows,[]);
    const broken=create(path.join(dir,'missing'),()=>t,()=>base);await broken.ready;
    broken.receive('rpm',720);assert(!broken.close()&&broken.snapshot().error);
    const roll=tmp(),many=create(roll,()=>t,()=>base+t);await many.ready;
    for(let i=0;i<PAGES*SIZE+1;i++){
        many.receive('odo',i);
        if(i===0)for(const f of fields)if(!f.manual)many.receive(f.key,f.min);
        t+=301000;
    }
    assert(many.close());
    const files=fs.readdirSync(roll);eq(files.length,PAGES);
    for(const file of files)assert(fs.statSync(path.join(roll,file)).size<=MAX);
    const after=create(roll,()=>t,()=>base+t);await after.ready;
    eq(after.snapshot().rows.length,(PAGES-1)*SIZE+1);eq(after.snapshot().recent.odo.values.odo[0],PAGES*SIZE);
    eq(after.snapshot().skipped,0);
}
async function flow(){
    const dir=tmp();let t=0,panic;
    const watches=new Map(),calls=[];
    const signals={
        loadConfig(name){return {fields:spec[name].attributes};},
        async watch(name,instance,h,log,opts){
            assert(!watches.has(name),name);assert(opts.manualRead&&!opts.pollMs);
            watches.set(name,h);calls.push(name);
            return {shutdown(){watches.delete(name);}};
        }
    };
    fs.writeFileSync(path.join(dir,'lab-mode.json'),JSON.stringify({mode:-1,since:base}));
    const r=record({signals,dataDir:dir,onPanic(f){panic=f;}},()=>t,()=>base+t);
    await r.ready;await new Promise(resolve=>setImmediate(resolve));
    eq(calls.length,6);assert(!r.recording());await r.off();
    assert(r.enable(24));await new Promise(resolve=>setImmediate(resolve));
    const send=(key,v)=>{
        const f=fields.find(x=>x.key===key);watches.get(f.iface)[f.field](v);
    };
    send('oil',{temperatureEngineOilDrive:140,temperatureEngineDrive:138,extra:'PRIVATE'});
    send('selector',{statusActualStageDrive:4,statusActualGearDrive:7});
    send('heatPSR',0);send('soc12',{conditionBatteryChargingCondition:68,batteryCurrent:-230,vinCurrent:456,extra:'PRIVATE'});
    eq(r.batteryHints(),[['conditionBatteryChargingCondition',68],['batteryCurrent',-230]]);
    send('modeDR',{statusModeAirConditioningDR:1,statusModeAirConditioningPS:0});
    send('massageDR',{statusMassageFLH:true,statusIntensityPneumaticSeatFLH:2});
    const v=r.health().rows[0].values;
    eq(['oil','coolant','selector','gearNo','heatPSR','soc12','modeDR','modePS','massageDR','strengthDR'].map(k=>v[k][0]),
        [92,90,4,5,0,68,1,0,1,2]);
    eq(r.snapshot().sessionCounts[4],1);
    const late=watches.get('de.bmw.infotainment.vehicle.CDS').statusEngineTemperature;
    assert(r.diagnostic({values:{soot:1,atf:70},egs:'ok',dde:'partial'}));
    assert(r.retry());await r.settled();late({temperatureEngineOilDrive:49});
    eq(r.health().recent.oil.values.oil[0],92);eq(r.health().age,{});
    panic(true);await r.settled();eq(watches.size,0);eq(r.batteryHints(),null);
    assert(!r.recording()&&!r.diagnostic({values:{soot:4}}));
    for(const f of fs.readdirSync(dir))assert(!fs.readFileSync(path.join(dir,f),'utf8').includes('PRIVATE'));
    const reboot=record({signals,dataDir:dir},()=>t,()=>base+t);
    await reboot.ready;assert(!reboot.running());eq(reboot.health().recent.soot.values.soot[0],1);
    assert(reboot.enable(24));t+=86400000;reboot.tick();await reboot.settled();assert(!reboot.recording());
}
archive().then(flow).then(()=>console.log('Lab health: seven groups, shared subscriptions, old consent, limits, restart, gap, faults, privacy, expiry OK'))
    .catch(e=>{console.error(e);process.exitCode=1;});
