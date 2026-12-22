'use strict';
// Compiled RU build. Fixture fields from the G32 session, no connection to an ECU.
const assert=require('assert'), fs=require('fs'), path=require('path');
const eq=assert.strictEqual;
const stage=path.resolve(__dirname,'../dist/warmup');
const load=id=>require(path.join(stage,'source/javascript',id));
const S=require('../dist/live_data/source/javascript/signals');
const Screens=require('../dist/live_data/source/javascript/screens');
const {Gearbox}=load('gearbox');
const {headUnit}=require('../kit/tools/hu-stub');
const value=(id,v)=>S.value(S.ITEMS[id],S.ITEMS[id],v);
for(const n of [0,95,100,101,150,255,-1,null]) {
    const v=value('battery',{conditionBatteryChargingCondition:n});
    if(n===0||n===95||n===100)eq(v.n,n);else eq(v.bad,true);
}
eq(value('gear',{statusGearSelectionDrive:'_8'}).text,'D8');
for(const [id,n] of [['oil2',100],['tankL',49],['tankR',38],['steer',7040],['pitch',2046]]){
    const it=S.ITEMS[id],v=value(id,{[it.m]:n});
    assert(it.raw&&v.raw);eq(v.n,n);eq(v.u,undefined);
}
eq(value('boost',{displayBoostPressure:255}).bad,true);
for(const layout of Screens.DEFAULTS)for(const id of layout[1])assert(S.ITEMS[id]&&!S.ITEMS[id].raw);
let ms=100000;
Date.now=()=>ms;
const quiet={info(){},warn(){},error:console.error,debug(){}};
async function check(){
    let profile='0F21D0', data=[0x62,0xDA,0x12,0,134], requested=[];
    const gb=new Gearbox({settings:{get:()=>profile}},quiet);
    gb._next=()=>{};
    gb.link={read:async(a,did)=>{eq(a,24);requested.push(did);return did===0x6000?[127,34,49]:data;}};
    await gb._poll(); await gb._poll(); eq(gb.temp(),null);
    data[4]=133; await gb._poll(); eq(gb.temp(),85);eq(gb.label(),'EGS DA12');
    profile='off';eq(gb.temp(),null);await gb._poll();eq(requested.length,3);
    profile='0F21D0';data=[0x62,0xDA,0x12,133];await gb._poll();eq(gb.temp(),null);
    const handlers={},dir=fs.mkdtempSync(path.join(stage,'warm-screen-'));
    const hu=headUnit(stage,{fresh:true,dataDir:dir,log:quiet});
    const {ctx}=hu;
    ctx.widget=null;
    ctx.signals={watch:async(i,id,h)=>{Object.assign(handlers,h);return {available:true};}};
    hu.ui.isVisible=()=>true;
    let box,frame,count=0;
    Gearbox.prototype.start=function(){box=this; return this;};
    const G=load('kit/gauges'),panel=G.panel;
    let locations=[];
    G.panel=function(c,t,x,y,w,h,title){
        if(x===24&&w===880)locations.push([x,y,w,h,title]);
        return panel.apply(this,arguments);
    };
    hu.ui.image=async(name,c)=>{frame=c;count++;};
    hu.start(); await new Promise(resolve=>setImmediate(resolve));
    eq(ctx.settings.get('egsProfile'),'0F21D0');
    const temps=()=>handlers.statusEngineTemperature({temperatureEngineOilDrive:142,temperatureEngineDrive:142});
    const draw=async(name)=>{
        locations=[];
        await hu.display.onTab(0);
        eq(locations.length,3);
        if(process.env.G32_PREVIEW){
            const cv=new (load('kit/canvas').Canvas)(1600,520);
            load('kit/record').play(frame.words(),cv);
            cv.text('СТЕНД',1500,28,18,'#ffb060',{literal:true});
            fs.writeFileSync(path.join(process.env.G32_PREVIEW,'warmup-'+name+'.png'),cv.png());
        }
        return locations.map(a=>a.slice(0,4));
    };
    temps();box.egs[0].val.put(86,ms);
    const initial=await draw('fresh');
    assert(locations[2][4].includes('6000'));
    for(const delta of [21000,31000]){
        ms+=delta;temps();
        assert.deepStrictEqual(await draw('expired'),initial);
        assert(locations[2][4].includes('нет данных'));
        box.egs[0].val.put(85,ms);
        assert.deepStrictEqual(await draw('back'),initial);
    }
    const before=count;
    await hu.loopFn();await hu.loopFn();
    assert(count-before<=1);
    let list;
    const Ready=load('ready'),old=Ready.draw;
    Ready.draw=function(c,t,s){list=s.list;return old(c,t,s);};
    handlers.statusTyrePressure({actualValuePressureTyreFLH:25,actualValuePressureTyreFRH:25,actualValuePressureTyreRLH:27,actualValuePressureTyreRRH:27});
    handlers.statusTargetTyrePressure({targetPressureTyreFLH:27,targetPressureTyreFRH:27,targetPressureTyreRLH:29,targetPressureTyreRRH:29});
    await hu.display.onTab(1);
    eq(list.find(c=>c.key==='tyres').value,93);
    ms+=30000;await hu.display.onTab(1);
    eq(list.find(c=>c.key==='tyres').value,null);
    console.log('G32 RU: three fixed panels',JSON.stringify(initial),'21/31s gaps, recovery, DA12 profile, SOC, TPMS 93% and age OK');
}
check().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
