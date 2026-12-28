'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert');
const {headUnit}=require('../kit/tools/hu-stub');
process.env.MGU_RENDERER='software';
const stage=path.resolve(__dirname,'../dist/g32_lab'),js=path.join(stage,'source/javascript');
const lights=require(path.join(js,'button-light')),scanner=require(path.join(js,'button-catalog'));
const {channels,decode}=lights;
const proxies=require(path.join(stage,'source/manifest.json')).proxies;
const eq=assert.deepStrictEqual;
for(const [iface,key] of channels){
    const expected={[key]:'rs'};
    if(iface==='de.bmw.infotainment.vehicle.Vehicle')expected.statusNewCurrentUnitsStatusExt='rs';
    eq(proxies[iface].attributes,expected);
}
eq(proxies['de.bmw.infrastructure.EnvironmentalInformation'].attributes,{ExteriorTemperature:'s',UnitBN2020:'rs'});
const fixture={interfaces:{
    'demo.Switch':{fields:{status:{dataRef:'Base',notifier:true},buttonBacklight:{setter:{},dataRef:'Tint'}},
        methods:{setButtonColour:{},adjust:{inArgs:[{name:'keypadBrightness'}]}},
        events:{locatorLighting:{}}},
    'demo.IHKA':{fields:[{name:'displayDayNight',getter:1},{name:'cabinTemperature',notifier:1}]},
    'demo.BDC':{fields:{terminal58g:{getter:true},fogLightColour:{},VIN:{}}},
    'demo.Other':{fields:{list:{dataRef:'Cycle'},unrelated:{}}},
    'demo.HeadUnit':{fields:{status:{dataRef:'Wrapper'}}}
},datatypes:{
    Base:{type:'struct',extends:'Dim',members:[{name:'on',dataRef:'Bool'}]},
    Dim:{type:'struct',members:[{name:'backlightBrightness',dataRef:'UInt8'}]},
    Cycle:{type:'typedef',dataRef:'Cycle'},
    Tint:{type:'enum',items:{WHITE:1,ORANGE:2}},
    Wrapper:{type:'array',elementDataRef:'Panel'},
    Panel:{members:[{name:'switchIlluminationRGB',dataRef:'Tint'}]}
}};
const result=scanner.inspect(fixture);
eq(result.state,'ok');eq(result.limited,false);
eq(result.rows.find(r=>r.name==='buttonBacklight').access,'W');
eq(result.rows.find(r=>r.name==='terminal58g').bits,2);
assert(result.rows.find(r=>r.name==='displayDayNight').bits&8);
assert(result.rows.some(r=>r.hits.includes('switchIlluminationRGB')&&r.values.includes('ORANGE=2')));
assert(result.rows.some(r=>r.hits.includes('backlightBrightness')));
assert(result.rows.some(r=>r.name==='adjust'&&r.bits===3));
assert(!result.rows.some(r=>/VIN|fogLight|cabinTemp|unrelated|list/.test(r.name)));
eq(scanner.inspect({interfaces:[]}).state,'format');
eq(scanner.inspect({interfaces:[{name:'Foo',fields:{a:{notifier:true}}}]}).counts,[0,0,0,0]);
const many={};for(let i=0;i<500;i++)many['buttonLight'+i]={getter:1};
const large=scanner.inspect({interfaces:{Test:{fields:many}}});
assert(large.limited&&large.rows.length===256);
for(const v of ['TAG',{dayNightChangeOver:1}])eq(decode(0,v),1);
eq(decode(0,'NACHT'),2);eq(decode(0,'KEINE_AENDERUNG'),undefined);
eq(decode(0,3),null);eq(decode(1,0),0);eq(decode(1,NaN),null);
eq(decode(2,{statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_12'}),12);
eq(decode(2,255),null);eq(decode(2,'3'),3);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-lab-buttons-')),file=path.join(dir,'sample.json');
fs.writeFileSync(file,JSON.stringify(fixture));
let active=true,cv,labels,shot,focus,panic,job,fail=false,stops=0,opens=0;
const save=process.env.G32_PREVIEW;
const hu=headUnit(stage,{fresh:true,dataDir:dir,image(name,img){
    if(shot&&save)fs.writeFileSync(path.join(save,'buttons-'+shot+'.png'),img.png());
    shot=null;
}});
const catalog=require(path.join(js,'catalog')),load=catalog.load;
catalog.load=(signals,cb,io,parse)=>{
    job=new Promise(done=>load(signals,r=>{cb(r);done();},{
        stat:(p,f)=>fail?f({code:'EACCES'}):fs.stat(file,f),
        createReadStream:(p,opts)=>fs.createReadStream(file,opts)
    },parse));
};
const cv0=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    cv=cv0(w,h);
    const text=cv.text.bind(cv);
    cv.text=(v,...a)=>{labels.push(String(v));return text(v==='Подсветка кнопок'&&a[2]===36?v+'   /   СТЕНД':v,...a);};
    return cv;
};
const ui=hu.ui,reading=['TAG',18,4],connections=[];
ui.hasFocus=()=>active;ui.isVisible=()=>true;
ui.onFocus=fn=>{focus=fn;};
hu.ctx.onPanic=fn=>{panic=fn;};
const meta=[{notifier:1,getter:1},{getter:1},{notifier:1}];
hu.ctx.signals={
    loadConfig(iface){
        const i=channels.findIndex(c=>c[0]===iface);
        if(i<0)throw Error('no service');
        return {fields:{[channels[i][1]]:meta[i]}};
    },
    async watch(iface,inst,h,log,opts){
        opens++;
        const i=channels.findIndex(c=>c[0]===iface);
        assert(i>=0&&inst==='1'&&opts.manualRead&&!opts.pollMs);
        const key=channels[i][1];eq(Object.keys(h),i===1?[]:[key]);
        connections[i]={opts,send:h[key]};
        opts.onService('online');
        return {proxy:{getValue(k){eq(k,key);assert(i!==2);return reading[i];}},shutdown(){stops++;}};
    }
};
const qr=require(path.join(js,'kit/qr')),encode=qr.encode;
let codes=[];
qr.encode=(data,opts)=>{codes.push(data.toString());return encode(data,opts);};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const hit=k=>cv.targets.find(r=>r.key===k);
let time=0;
require(path.join(js,'experiment')).now=()=>time;
async function draw(capture){
    await job;await tick();time+=3000;shot=capture;labels=[];await hu.loopFn();await tick();
    assert(!shot&&labels.length);
    assert(!labels.some(t=>/undefined|NaN|private-id/.test(t)));
    for(const t of cv.targets)assert(t.x>=12&&t.y>=38&&t.x+t.w<=1588&&t.y+t.h<=520,t.key);
}
async function press(k,capture){
    if(hu.handlers[k])hu.handlers[k]();
    else {assert(hit(k),'Missing '+k+' in '+cv.targets.map(t=>t.key));hit(k).run();}
    await draw(capture);
}
async function run(){
    hu.ctx.background=require(path.join(js,'recorder')).create(hu.ctx,()=>time);
    await hu.ctx.background.ready;hu.start();await draw();eq(opens,0);
    const {header}=require(path.join(js,'kit/gauges'));
    const tabs=require(path.join(js,'screen')).menu;
    header(cv,hu.ctx.theme(),0,0,1256,76,'G32 Lab',tabs,6,[{text:'G32 Lab  0.8.13'},{text:'Запись включена'}],true,true);
    eq(cv.tabRects.map(r=>r.i),[0,1,2,3,4,5,6]);
    await press('BTN_LIGHTS');
    eq(opens,3);
    connections[2].send({statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_4',VIN:'private-id'});
    connections[0].send('NACHT');await draw('home');
    assert(labels.includes('Ночь')&&labels.includes('18')&&labels.includes('Схема 4'));
    for(let i=0;i<4;i++){
        await press('group'+i,'group'+i);
        if(hit('next')){await press('next');await press('prev');}
        await press('item0',i===0?'detail':null);
        await press('report');await press('back');await press('back');await press('back');
    }
    await press('visual');await press('mark00W');await press('mark01W');
    await press('mark10W');await press('mark11O','visual');
    assert(labels.some(l=>l.includes('цвет совпал')&&l.includes('цвет различается')));
    await press('report','qr');
    const summary=codes[codes.length-1];
    assert(summary.includes('night WO')&&summary.includes('2 x1')&&!summary.includes('private-id'));
    connections[0].send('TAG');await draw();eq(codes[codes.length-1],summary);
    await press('next','qr-detail');await press('prev');eq(codes[codes.length-1],summary);
    if(save)fs.writeFileSync(path.join(save,'codes.json'),JSON.stringify([summary,codes[codes.length-2]]));
    await press('back');await press('reset');await press('back');
    connections[0].opts.onService('offline');connections[0].send('NACHT');
    await draw();assert(labels.includes('Нет связи'));
    fail=true;await press('refresh','denied');assert(labels.includes('Нет доступа к каталогу')&&!hit('group0'));
    await press('report');assert(codes.pop().includes('denied'));await press('back');
    const late=connections[0].send;
    active=false;focus('MAIN',false);await tick();eq(stops,3);
    active=true;focus('MAIN',true);await draw();await draw();late('NACHT');await draw();
    assert(labels.includes('День'));panic(true);await tick();eq(stops,6);
    panic(false);await draw();await draw();await press('BTN_TRIPS');eq(stops,opens);
    assert(!hu.ctx.background.running());
    let closed=0, resolveLate=[];
    // All three watches may complete after the user leaves.
    const delayed=lights.create({loadConfig:hu.ctx.signals.loadConfig,
        watch:()=>new Promise(resolve=>resolveLate.push(resolve))},()=>true,()=>{},()=>{});
    delayed.start();await tick();delayed.stop();
    resolveLate.forEach(resolve=>resolve({shutdown(){closed++;}}));await tick();eq(closed,3);
    console.log('OK: Lighting catalog, nested metadata, access, seven ID7 tabs, r/s/rs, QR freeze, focus, panic, delayed shutdown, no trip recording.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
