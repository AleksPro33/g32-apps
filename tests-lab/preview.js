'use strict';
// Exercise the built application with the kit's local head unit. No hardware.
const assert=require('assert'),fs=require('fs'),path=require('path'),os=require('os');
const {headUnit}=require('../kit/tools/hu-stub');
process.env.MGU_RENDERER='software';
const stage=path.resolve(__dirname,'../dist/g32_lab');
const js=path.join(stage,'source/javascript');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-lab-'));
const model=require(path.join(js,'experiment'));
const {iface,keys}=require(path.join(js,'receiver'));
const spec=require('../apps/g32_lab/app.json');
const entries=require('../mgu-repo.json').components.filter(c=>c.id===spec.id);
assert.strictEqual(entries.length,1);
for(const name of ['title','version','description','requires','mguHmi'])
    assert.deepStrictEqual(entries[0][name],spec[name]);
assert.deepStrictEqual(entries[0].build.args,['{id}','--language','ru']);
assert.deepStrictEqual(spec.mguHmi,['ID7']);
assert(spec.autostart && spec.signals[iface]._optional);
assert.strictEqual(require(path.join(stage,'source/package.json')).mguAppStartType,'autostart');
assert.deepStrictEqual(model.fields,keys);
const proxies=require(path.join(stage,'source/manifest.json')).proxies;
const {channels}=require(path.join(js,'passive'));
for(const q of channels){
    const mode=proxies[q.iface].attributes[q.field];
    assert(mode==='rs'||mode==='s');
    assert.strictEqual(mode,spec.signals[q.iface][q.field]);
}
const catalog=require(path.join(js,'catalog'));
let t=1000,active=true,visible,panic,cv,save=null,handlers,subscriptions=0,stops=0,frames=0;
model.now=()=>t;
const values=[0,0,0,0];
const both={getter:true,notifier:true},sample={interfaces:{}};
function fields(name,items){
    const row=sample.interfaces[name]={fields:{}};
    items.forEach((v,i)=>{row.fields[v]=name===iface||i%2===0?both:{notifier:true};});
}
fields(iface,keys.concat(['statusSeatClimateDR','statusSeatClimatePS','statusACFront','statusAirConditionDRStatus']));
fields('de.bmw.infotainment.misc.ComfortFunction2',['statusSeatMassageFL','statusSeatMassageFR']);
fields('de.bmw.body.Light',['StatusFunctionsIndicators','StatusFunctionsIndicators2','IndicatorSteeringColumn','IndicatorSteeringColumnComplete']);
fields('de.bmw.infotainment.vehicle.Vehicle2',['statusCarSpeed2','statusLightStatus']);
fields('de.bmw.body.DoorsWindowsRoofMirrors',['CentralLockingSystemAndPanelStatus']);
fields('de.bmw.infotainment.KombiIF',['statusRangeTankStatus']);
const file=path.join(dir,'sample.json');
fs.writeFileSync(file,JSON.stringify(sample));
const load=catalog.load;
let loaded;
catalog.load=(signals,fn)=>{
    loaded=new Promise(resolve=>load(signals,r=>{fn(r);resolve();},{
        stat:(_,cb)=>fs.stat(file,cb),
        createReadStream:(_,opts)=>fs.createReadStream(file,opts)
    }));
};
// Synthetic registry and status files exist only in this test process.
const files={},suite=require(path.join(js,'suite')),createSuite=suite.create;
const older={'iteriodev-comfort':'0.6.13','bmrmodz-notification':'0.1.1',dpf:'0.1.78',iteriodev_seats:'1.6.9','g32_comfort':'0.9.0'};
require(path.join(js,'suite-catalog')).rows.forEach((r,i)=>{
    const version=older[r.id]||r.version;
    if(r.kind==='app'){
        files['/var/opt/public/oap/oap_12201/data/apps/'+r.id+'.json']={userId:14000+i};
        files['/var/opt/public/oap/oap_'+(14000+i)+'/source/package.json']={name:r.id,version};
    }else files['/var/opt/'+r.id+'/current/component.json']={id:r.id,version};
});
files['/run/mgu-uplink/status.json']={state:'online'};
files['/run/iteriodev-tailscale/tailscaled.sock']={};
suite.create=redraw=>createSuite(redraw,{
    statSync(p){
        if(!files[p])throw Object.assign(Error(),{code:'ENOENT'});
        return {size:123,isFile:()=>true,isSocket:()=>true};
    },
    readFileSync(p){return JSON.stringify(files[p]);}
});
const hu=headUnit(stage,{fresh:true,dataDir:dir,image(name,img){
    assert.strictEqual(name,'MAIN_GFX');frames++;
    if(save&&/^(suite|health)-/.test(save)&&process.env.G32_PREVIEW){
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,save+'.png'),img.png());
    }
    save=null;
}});
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    cv=canvas(w,h);
    if(!cv.fixtureLabel){
        cv.fixtureLabel=true;
        const drawText=cv.text.bind(cv);
        cv.text=(label,...args)=>drawText(/^(Моя G32   \/   630d|Состояние   \/)/.test(label)?label+'   /   СТЕНД':label,...args);
    }
    return cv;
};
hu.ui.isVisible=()=>active;
hu.ui.hasFocus=()=>active;
hu.ui.onVisible=f=>{visible=f;};
const panicFns=[];
hu.ctx.onPanic=f=>{panicFns.push(f);};
panic=on=>panicFns.forEach(f=>f(on));
let feed,off=0;
const source={create(s,fn){feed=fn;return {start(){},stop(){off++;}};}};
hu.ctx.background=require(path.join(js,'recorder')).create(hu.ctx,()=>t,()=>1797836400000+t,source);
hu.ctx.signals={
    loadConfig(name){return sample.interfaces[name];},
    async watch(name,id,h,log,opts){
        assert.strictEqual(name,iface);assert.strictEqual(id,'1');assert(opts.manualRead);
        assert.deepStrictEqual(Object.keys(h),keys);
        subscriptions++;handlers=h;
        opts.onService('online');keys.forEach(k=>opts.onSubscription(k,'ok'));
        return {available:true,shutdown(){stops++;},proxy:{
            getValue(key){assert(keys.includes(key));return Promise.resolve(values[keys.indexOf(key)]);}
        }};
    }
};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const hit=id=>cv.targets.find(r=>r.key===id);
async function draw(dt,shot) {
    t+=dt||0;save=shot;await settle();await hu.loopFn();await settle();
    assert(!save,'no frame for '+shot);
    const used=new Set();
    cv.targets.forEach(r=>{
        assert(r.x>=12&&r.x+r.w<=1588&&r.y>=38&&r.y+r.h<=520,r.key);
        assert(!used.has(r.key));used.add(r.key);
    });
}
async function press(id,shot){
    if(hu.handlers[id])hu.handlers[id]();
    else {assert(hit(id),'missing '+id+' among '+cv.targets.map(x=>x.key));hit(id).run();}
    if(loaded)await loaded;
    await draw(10,shot);
}
function report(i,value){
    values[i]=value;
    handlers[keys[i]]({[keys[i].replace('Heating','Heater')]:'STUFE_'+value});
}
const saved=()=>JSON.parse(fs.readFileSync(path.join(dir,'g32-lab-v1.json'),'utf8'));
async function main(){
    await hu.ctx.background.ready;
    hu.start();await draw(1,'trips');await press('BTN_FIND','home');
    await press('BTN_CATALOG','catalog');
    await press('row2','field');await press('back');
    for(let i=0;i<5;i++){
        await press('row'+i);
        if(hit('observe'))break;
        await press('back');
    }
    await press('observe');assert(hit('heat')||hit('record'));
    for(let i=0;i<channels.length&&hit('before');i++)await press('before');
    await press('sub0');await press('BTN_CATALOG');
    await press('move5');await press('move-5');
    for(let i=1;i<=5;i++)await press('group'+i);
    await press('refresh');assert.strictEqual(subscriptions,0);
    await press('BTN_RECORDS','empty');await press('new');
    await press('front');await press('start');await draw(500);
    const old=handlers;
    await press('mark');report(0,3);await draw(1500);
    active=false;visible('MAIN',false);await settle();assert.strictEqual(stops,1);
    assert.strictEqual(saved()[0].state,'hidden');values[0]=0;
    active=true;visible('MAIN',true);await draw(10);await press('reset');
    await press('rear');await press('start');await draw(700,'connected');
    await press('channel2');await press('read');assert(!hit('read'));await press('back');
    old[keys[0]](3);
    for(let i=0;i<model.order.length;i++){
        const side=model.order[i],index=side==='L'?2:3;
        const oldMark=hit('mark');await press('mark');
        oldMark.run();
        if(side==='-'){
            await draw(3100);await draw(2500,'pause');
        }else{
            for(const v of [3,2,1,0]){
                t+=1050;report(index,v);await draw(15);
                if(i===4&&v===1){
                    await draw(510,'search');
                    await press('channel2','link');await press('back');
                }
            }
        }
        await press('review');
        assert(!hit('choose3'));
        await draw(3100);
        if(i===4)await draw(300,'check');
        await press(side==='-'?'choosex':'choose3',i===6?'result':null);
        assert.strictEqual(saved()[0].steps.length,i+1);
    }
    const rec=saved()[0],result=model.results(rec);
    assert.strictEqual(rec.state,'done');
    assert.deepStrictEqual(result.map(r=>r.side),[null,null,'L','R']);
    assert.strictEqual(stops,2);
    await press('summary','journal');await press('trace','trace');await press('details','step');
    await press('next');await press('prev');await press('totals');await press('item1');
    await press('item0');await press('new');await press('start');await draw(510);
    panic(true);await settle();assert.strictEqual(stops,3);assert.strictEqual(saved()[0].state,'panic');
    panic(false);await draw(400);await press('reset');
    assert.strictEqual(subscriptions,3);
    await press('BTN_TRIPS');await press('mode24');await press('mode-1');await press('mode48');
    await press('enable');await press('BTN_FIND');assert(!hit('start'));await press('trips');
    active=false;visible('MAIN',false);
    for(const q of channels)feed(q.key,0);
    for(let i=0;i<2700;i++){
        t+=1000;
        const a=i%300;
        const speed=a<25?0:Math.min((a-25)*(i<600?10:4),72,(300-a)*(i<1200?12:5));
        feed('speed',speed);
        if(a===120){
            feed('stalk',1);t+=126;feed('lamps',1);t+=412;feed('stalk',0);t+=144;feed('lamps',0);
        }
        if(a===5)feed('heatDR',i<300?3:1);
        if(a===270)feed('knob',1);
        if(a===271)feed('knob',0);
        hu.ctx.background.tick();
    }
    active=true;visible('MAIN',true);await draw(10,'running');
    await press('BTN_SUITE');for(let i=0;i<16;i++)await settle();
    await draw(2600,'suite-running');await press('updates','suite-updates');
    await press('overview');await press('health');
    for(let i=0;i<12;i++){
        t+=310000;
        const n=[65,71,79,80,74,82,88,92,94,83,89,91][i];
        feed('oil',n-12);feed('oil',n+4);feed('oil',n);
        feed('rpm',790);feed('coolant',87);feed('odo',280000+i);
        feed('atf',75);feed('selector',1);feed('soc12',74-i);
        feed('outside',-3.5);feed('modeDR',1);feed('modePS',0);
        feed('heatDR',2);feed('heatPS',0);feed('heatDRR',0);feed('heatPSR',1);
        feed('ventDR',0);feed('ventPS',0);feed('massageDR',1);feed('strengthDR',2);
        assert(hu.ctx.background.diagnostic({dde:'ok',egs:'ok',values:{
            soot:3.74+i*.8,ash:21.33,since:160+i*6,average:368.49,regen:0,atf:74}}));
    }
    await draw(1500,'health-engine');await press('metric-oil','health-trend');
    await press('older10');await press('earlier');assert(!hit('earlier'));
    await press('later');await press('newest');await press('all');
    feed('brakeFront',3);feed('brakeFrontKm',24500);feed('brakeRear',2);feed('brakeRearKm',1800);
    await press('section-brakes','health-brakes');
    await press('inspect');await press('newLog');
    for(const [input,n] of [[1,6],[2,8],[3,7],[4,7],[5,11],[6,2]]){
        await press('input'+input);
        for(const digit of String(n))await press('num'+digit);
    }
    await press('input1','health-lining-entry');await press('saveLog','health-lining');await press('leaveLog');
    assert(hu.ctx.background.diagnostic({battery:'ok',values:{voltage:13.955}}));
    await press('section-battery','health-battery');await press('hints','health-hints');await press('backBattery');
    await press('testBattery');await press('newLog','health-battery-entry');
    await press('discardLog');await press('leaveLog');
    await press('section-climate','health-climate');await press('calibrate','health-calibrate-missing');await press('targetsBack');
    const zones=['DR','PS','DRR','PSR'];
    const climate=require(path.join(js,'targets')).createFields(dir,{loadConfig:()=>({fields:{
        statusAirConditionDRStatus:{notifier:true},statusAirConditionPSStatus:{notifier:true},statusACRear:{notifier:true}}})});
    await press('calibrate','health-calibrate');
    for(let i=0;i<4;i++){
        await press('zone'+zones[i]);await press('targetStart');
        const signal='temperatureTarget'+zones[i]+'IHKA';
        for(const n of [40,41,42,40]){
            assert.strictEqual(climate[i].decode({[signal]:n}),null);
            await draw(900);
            await press('targetPoint',i===0&&n===41?'health-calibrate-step':null);
        }
        await press('targetSave');
        feed('target'+zones[i],climate[i].decode({[signal]:42+i}));
    }
    await press('targetsBack','health-climate-set');await press('more','health-rear');await press('less');
    for(const id of ['gear','seats','dpf'])await press('section-'+id,'health-'+id);
    await press('metric-soot','health-soot');await press('all');
    await press('measure','health-no-link');
    await press('auto','health-auto-offline');assert(hit('measure'));
    await press('section-seats');await press('more','health-seats2');await press('less');
    await press('record');
    await press('BTN_TRIPS');
    await press('sub1','style');await press('sub2');
    for(let i=1;i<channels.length;i++)await press('after',i===9?'map':i===3?'seatmap':null);
    await press('sub3','events');await press('past');await press('recent');await press('sub0');await press('disable');
    assert.strictEqual(off,1);assert(!hu.ctx.background.snapshot().running);
    console.log('OK: '+frames+' frames, 7 steps, 3 subscriptions closed, catalog, history, hidden, panic.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
