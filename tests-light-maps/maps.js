'use strict';
// Exercise the staged ID7 app, including its confirmation and one-shot status reread.
// Fake endpoints never connect to the host. A delayed reply cannot authorize a new operation.
const fs=require('fs'), path=require('path'), assert=require('assert');
const net=require('net'), Emitter=require('events');
process.env.MGU_RENDERER='software';
const stage=path.resolve(__dirname,'../dist/g32_maps');
const {headUnit}=require('../kit/tools/hu-stub');
const eq=assert.strictEqual;
eq(require(path.join(stage,'source/javascript/kit/app-spec.json')).version,'0.2.4');
const installed=require(path.join(stage,'source/javascript/service')).installed;
for(const v of ['0.18.501','0.18.502','bogus',null]){
    const io={readFileSync:()=>JSON.stringify({id:'waze-on-cluster',version:v})};
    eq(installed(io),v==='bogus'?null:v);
}
eq(installed({readFileSync:()=>'{"id":"other","version":"0.18.502"}'}),null);
const sockets={}, frames=[], writes=[], timers=new Set();
let shown=true,oldStatus,service,motion,visible,recorder,paint;
class Socket extends Emitter{
    setEncoding(encoding){eq(encoding,'utf8');}
    write(str){
        writes.push(...str.trim().split('\n').map(l=>JSON.parse(l)));
        return true;
    }
    feed(data){this.emit('data',JSON.stringify(data)+'\n');}
    destroy(){this.emit('close');}
}
net.createConnection=file=>{
    const slot=/\/waze-on-cluster\/(ctl|patch)\.sock$/.exec(file);
    assert(slot);return sockets[slot[1]]=new Socket();
};
const load=id=>require(path.join(stage,'source/javascript',id));
const link=load('service'),create=link.create;
link.create=fn=>(service=create(fn));
const hu=headUnit(stage,{fresh:true,dataDir:stage,image:(name,cv)=>{paint=cv;}});
hu.ui.isVisible=()=>shown;hu.ui.hasFocus=()=>shown;hu.ui.onVisible=f=>{visible=f;};
let options,clock=10000;
const reads=[];
const sub={available:true,shutdown(){},proxy:{
    getValue(field,timeout){
        eq(field,'statusCarSpeed2');assert(timeout<=1000);
        return new Promise(resolve=>reads.push(v=>resolve({speedVehicleCentreOfGravity:v})));
    }
}};
hu.ctx.signals={watch:async(i,n,h,log,opts)=>{
    motion=h;options=opts;
    assert(opts.manualRead&&opts.fieldEvents&&opts.latestOnly);
    return sub;
}};
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    frames.length=0;
    recorder=canvas(w,h);
    const text=recorder.text.bind(recorder);
    recorder.text=(s,...args)=>{frames.push(String(s));return text(s,...args);};
    return recorder;
};
const timer=(delay)=>{
    const task=Array.from(timers).find(v=>v.delay===delay);assert(task,'timer '+delay);
    timers.delete(task);task.cb();
};
const target=k=>recorder.targets.find(t=>t.key===k);
async function frame(name){
    await hu.loopFn();
    if(name&&process.env.G32_PREVIEW){
        paint.text('СТЕНД',810,32,18,'#ffc177');
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,'maps-'+name+'.png'),paint.png());
    }
}
async function tap(k,name){assert(target(k),k);target(k).run();await frame(name);}
function ctl(values){
    const data=Object.assign({ev:'status',state:'showing',hud_state:'showing',cluster:1,hud:1,
        hud_width_pct:20,hud_x:450,hud_y:-600,turn_card:'top'},values);
    sockets.ctl.feed(data);
    return data;
}
const patch=()=>sockets.patch.feed({ev:'status',own_settings:false,busy:null,carplay_view:{supported:true,colours:'auto'}});
const saved=()=>frames.some(t=>t.includes('Сохранено для следующего'));
async function save(){
    await tap('save');await tap('confirm');
    sockets.patch.feed({ev:'hud-size-reply',ok:true,hud_width_pct:20,settings:{hud_width_pct:20}});
    sockets.patch.feed({ev:'hud-pos-reply',ok:true,hud_offset_x:450,hud_offset_y:-600,settings:{hud_offset_x:450,hud_offset_y:-600}});
    await frame();assert(saved());
}
async function run(){
    const real=[global.setTimeout,global.clearTimeout,process.hrtime];
    process.hrtime=()=>[Math.floor(clock/1000),(clock%1000)*1000000];
    global.setTimeout=(cb,delay)=>{const task={cb,delay};timers.add(task);return task;};
    global.clearTimeout=task=>timers.delete(task);
    try{
        hu.start();await Promise.resolve();await Promise.resolve();
        const speed=v=>motion.statusCarSpeed2({speedVehicleCentreOfGravity:v});
        ctl();patch();speed(0);await frame('overview');assert(!target('width-'));
        await tap('x+');assert(frames.includes('460 px'));
        await tap('y-');assert(frames.includes('-610 px'));
        await tap('apply');const stale=target('confirm');
        speed(1);reads.shift()(0);await Promise.resolve();await frame();
        assert(!target('confirm')&&!target('apply'));stale.run();eq(writes.length,0);
        clock+=1000;await frame();clock+=1000;reads.shift()(0);await Promise.resolve();await frame();
        assert(!target('apply')); // no event, but getter itself arrived too late
        sub.available=false;options.onService('offline');sub.available=true;options.onService('online');
        reads.shift()(0);await Promise.resolve();await frame();assert(!target('apply'));
        const early=reads.shift();clock+=1000;await frame();
        reads.shift()(12);early(0);await Promise.resolve();await frame();assert(!target('apply'));
        clock+=1000;await frame();clock+=800;reads.shift()(0);await Promise.resolve();await frame();
        await tap('apply');clock+=1700;await frame();assert(!target('confirm')&&!target('apply'));
        motion.statusCarSpeed2(0);await frame();assert(!target('apply'));eq(writes.length,0);
        speed(0);await frame();await tap('apply');
        sub.available=false;options.onService('offline');sub.available=true;options.onService('online');
        speed(0);await frame();assert(!target('confirm'));
        const ext={g32_hud:'off:50:70:90:90:40',g32_crop_x:0,g32_ready:1};
        const report=values=>ctl(Object.assign({},ext,values));
        report({state:'starting',reason:'target waiting: slot locked',hosted:1});
        await frame('locked');assert(target('apply'));assert(frames.some(s=>s.includes('область занята')));
        await tap('apply');report({hud_state:'idle'});report({});await frame();
        assert(!target('confirm'));eq(writes.length,0);
        for(const v of [{g32_ready:0},{hud_hosted:1},{hud_state:'frozen'},{hud_state:'starting'},
                        {hud_state:'disabled'},{hud_state:'error'},{hud:0},{g32_hud:'bad'}]){
            report(v);await frame();assert(!target('apply')&&!target('x+'));
            let denied;service.apply({width:45,x:10,y:0},e=>{denied=e;});assert(denied);
        }
        report({state:'idle',hud_state:'idle',page:'waiting for CarPlay (0 B)'});
        await frame('waiting');assert(frames.some(s=>s.includes('Ждём CarPlay')));
        await tap('g32_hud');assert(!target('import-profile'));
        report({hosted:1});await frame();await tap('import-profile');await tap('apply');
        report({hud_state:'frozen'});await frame();assert(!target('confirm'));
        report({g32_hud:'day:50:70:90:90:40',hud_state:'idle',g32_ready:0});
        await frame();assert(target('disable-profile')&&!target('crop-right'));
        await tap('disable-profile');await tap('apply');assert(target('confirm'));
        await tap('cancel');await tap('area');ctl();await frame();eq(writes.length,0);
        speed(0);await frame();await save();
        ctl({hud_y:1});await frame();assert(!saved());
        ctl();await frame();await save();
        sockets.patch.emit('close');await frame('patch-offline');
        assert(!saved());eq(service.read().patchReady,false);eq(service.read().ready,true);
        assert(!target('save'));eq(writes.length,4);
        await tap('x+');await tap('apply');await tap('confirm');
        eq(writes.length,5);eq(writes[4].hud_x,'460');oldStatus=sockets.ctl;
        timer(3000);await frame('reread');eq(service.read().checking,true);
        timer(150);assert.notStrictEqual(sockets.ctl,oldStatus);
        const fresh=ctl({hud_x:454});
        oldStatus.feed(Object.assign({},fresh,{hud_x:460}));await frame('limit');
        eq(service.read().x,454);eq(service.read().ready,true);eq(writes.length,5);
        assert(frames.some(s=>s.includes('Запрошено')&&s.includes('460')&&s.includes('454')));
        ctl({hud_x:800,hud_y:-800,hud_width_pct:85});await frame();
        for(const k of ['x+','y-','width+'])assert(!target(k));
        assert(!frames.some(s=>s.includes('Запрошено')));
        await tap('x-');await tap('apply');await tap('confirm');timer(3000);
        shown=false;visible('MAIN',false);
        assert(!Array.from(timers).some(t=>t.delay===150));eq(service.read().ready,false);eq(writes.length,6);
        console.log('Maps 0.2.4: HUD limits, readback without replay, focus, speed, patch loss, external changes and stale events OK');
    } finally {[global.setTimeout,global.clearTimeout,process.hrtime]=real;}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
