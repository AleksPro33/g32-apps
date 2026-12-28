'use strict';
// Local fixture only, no transport, real display routing and drawing primitives.
const fs = require('fs'), path = require('path'), assert = require('assert');
const Module = require('module'), load = Module._load;
let storageFault=false;
const app = process.env.SOUND_STAGE || path.resolve(__dirname, '../dist/getproger_eq_config/source/javascript');
const runtime = path.join(app, 'kit');
const out = process.env.G32_PREVIEW;
assert.strictEqual(require(path.join(runtime, 'app-spec.json')).version,'1.0.7');
const files = {}, fake = {
    readFileSync(name) { if (files[name]) return files[name]; throw Object.assign(Error(), {code:'ENOENT'}); },
    openSync(name){return name;}, writeFileSync(name,data){files[name]=data;},
    renameSync(src,dst){if(storageFault)throw Error('storage');files[dst]=files[src];}, closeSync(){},fsyncSync(){}
};
let impl;
Module._load=function(req,parent,main){
    if(req==='./kit/mgu')return {run:(i)=>{impl=i;}};
    if(req==='fs'&&path.dirname(parent.filename)===app)return fake;
    return load.call(this,req,parent,main);
};
require(path.join(app,'app'));
const {Recorder,play}=require(path.join(runtime,'record'));
const {Canvas}=require(path.join(runtime,'canvas'));
const {Display}=require(path.join(runtime,'display'));
const {theme}=require(path.join(runtime,'themes'));
const display=Object.create(Display.prototype);
const flashes=[];
Object.assign(display,{own:()=>true,hasSettings:()=>false,buttons:()=>[],_press:k=>flashes.push(k),_focus(p){this.focusKey=p.k;},
    _repaint:()=>{},log:{error:(...a)=>{throw Error(a.join(' '));}},place:{scale:1,ox:0,oy:0,h:520},barH:()=>0,tabs:[]});
let level={2:1,3:-1,4:-2,5:4,6:-1,7:3,8:2,9:1,10:0,11:-1,12:1,14:1,15:1};
let offline=false,partial=false,badWrite=false,fail=false,delay=false,release,focus=true;
const writes=[];
let carConnects=0, carReads=0, carMode='absent';
const signals={
    async proxy(iface,instance){
        if(!iface.includes('CarSpecific'))return {};
        carConnects++;
        if(carMode==='absent'||instance==='2')throw Error('not supported');
        return {instance};
    },
    async on(){},
    async call(p,key,arg){
        if(delay){delay=false;await new Promise((resolve)=>{release=resolve;});}
        if(offline)throw Error('no data');
        if(key==='getAllEQData'){
            carReads++;
            if(carMode==='timeout')throw Error('timeout test-only-secret');
            if(carMode==='status')return {amError:7};
            return {amError:0,eqDataSetArray:[{key:9,data:2}]};
        }
        if(key==='getListMainSinks')return {amError:0,listMainSinks:[{sinkID:1}]};
        if(key==='getListSystemProperties'){if(fail)throw Error('unavailable');return {amError:0,listSystemProperties:[]};}
        if(key==='getListMainSinkSoundProperties')return {amError:0,listSoundProperties:Object.keys(level)
            .filter((name)=>!partial||Number(name)<6).map((name)=>({type:Number(name),value:level[name]}))};
        assert.strictEqual(key,'setMainSinkSoundProperty');
        const q=arg.soundProperty;writes.push(q);
        if(badWrite){badWrite=false;throw Error('failed');}
        level[q.type]=q.value;return {amError:0};
    }
};
let frame,render,onFocus,visible,onTab,change,onPanic,onLayout;
const noop=()=>{};
const ctx={dataDir:'/virtual',display,log:{warn:noop},settings:{get:()=> 'hk',set:noop,onChange:(fn)=>{change=fn;}},
    signals, theme, ui:{isVisible:()=>true,hasFocus:()=>focus,onVisible(fn){visible=fn;},onFocus(fn){onFocus=fn;},
        image(name,cv){frame=cv;display.pageTargets=cv.targets;display.pageScroll=cv.scroll;}},
    onTab(fn){onTab=fn;},onPanic(fn){onPanic=fn;},onLayout(fn){onLayout=fn;},onScroll(fn){display.onScroll=fn;},onTouch(fn){display.onTouch=fn;},
    loop(name,fps,fn){render=fn;return {kick:noop};},
    canvas(w,h){
        const r=new Recorder(w,h), text=r.text.bind(r);r.labels=[];r.own=true;
        r.text=(str,x,y,n,color,o)=>{
            const width=text(str,x,y,n,color,o), left=x-((o&&o.align)==='center'?width/2:(o&&o.align)==='right'?width:0);
            const row={str:String(str),left,right:left+width,y,color};
            assert(!/(?:sink|car|system|am):|Код аудиосистемы|\bE_[A-Z_]+|\b688\b/.test(row.str),row.str);
            assert(left>=0&&row.right<=1600,JSON.stringify(row));
            for(const other of r.labels)if(Math.abs(y-other.y)<10)
                assert(!(other.left<row.right&&row.left<other.right),JSON.stringify([row,other]));
            r.labels.push(row);return width;
        };
        return r;
    }};
let checks=0;
function eq(x,y){assert.strictEqual(x,y);checks++;}
function has(str){return frame.labels.some((x)=>x.str.includes(str));}
function target(key){return frame.targets.find((t)=>t.key===key);}
function run(key){assert(target(key),key);return target(key).run();}
async function draw(){await render();await new Promise((r)=>setImmediate(r));await render();}
function png(name){
    if(!out)return;
    const c=new Canvas(1600,520);
    play(frame.words(),c);
    c.text('СТЕНД',1560,26,19,'#ffb96a',{literal:true,align:'right'});
    fs.writeFileSync(path.join(out,'sound-'+name+'.png'),c.png());
}
function move(key,dest){
    const t=target(key);assert(t,key);
    display._touch(1,t.x+t.w/2,t.y+t.h/2);
    display._touch(2,dest[0],dest[1]);
}
function swipe(key,dest){move(key,dest);display._touch(3,dest[0],dest[1]);}
function knob(key){
    display.tabInfo={tabs:[],sel:-1};
    const ring=display._ring(), i=ring.findIndex((t)=>t.k==='tgt:'+key);
    assert(i>0,key);
    display.focusKey=ring[i-1].k;display.ccuLast={k:4,pb:0,df:0};
    display._ccu({frontRotaryEncoderOperation:5,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:0});
    display._ccu({frontRotaryEncoderOperation:5,frontRotaryEncoderPushButton:1,frontRotaryEncoderDeflection:0});
}
const S=require(path.join(app,'studio'));
// Existing regression scenarios are expressed in terms of the six original tools.
async function primary(i){onTab(i);await draw();}
async function tab(i){
    if(!target('tab2') || i===0)return primary(i);
    if(i===1){await primary(1);return tap('open-Profiles');}
    if(i===2||i===3){await primary(2);return tap(i===2?'open-Scene':'open-Surround');}
    return tap(i===4?'open-Memory':'open-Settings');
}
async function tap(id){await run(id);await draw();}
(async()=>{
    // The proxy exists before Audio Manager is available. Don't read early,
    // including across a focus loss during the first readiness wait.
    const rawProxy=signals.proxy, rawCall=signals.call;
    let available=false, reads=0, probes=0;
    signals.proxy=async()=>({isAvailable(){probes++;return available;}});
    signals.call=async(p,k,v)=>{reads++;return rawCall(p,k,v);};
    impl.start(ctx);await draw();eq(probes>0,true);eq(reads,0);
    focus=false;onFocus('MAIN',false);
    await new Promise(resolve=>setTimeout(resolve,20));eq(reads,0);eq(writes.length,0);
    focus=true;onFocus('MAIN',true);await draw();eq(reads,0);
    available=true;
    await new Promise(resolve=>setTimeout(resolve,25));await draw();
    eq(has('13 из 13'),true);eq(reads,3);eq(writes.length,0);
    const done=probes;await tap('refresh');eq(probes,done);
    signals.proxy=rawProxy;signals.call=rawCall;
    impl.start(ctx);await draw();eq(has('13 из 13'),true);eq(writes.length,0);png('start');
    eq(S.genres.length,12);eq(S.scenes.length,6);eq(S.seats.length,5);
    for(const g of S.genres)for(const p of S.scenes)for(const b of S.seats){
        const mix=Object.assign({surroundLevel:0},p.values,g.values,b.values);
        eq(S.full(mix),true);eq(S.matches(S.genres,mix),g);eq(S.matches(S.scenes,mix),p);eq(S.matches(S.seats,mix),b);
    }
    await tap('with-eq');
    for(let i=0;i<6;i++){
        await tap('scene-'+i);await tap('scene-'+i);eq(has(S.tones[i].name),true);
        await tab(4);await tap('save-3');if(i)await tap('save-3');
        const saved=JSON.parse(files['/virtual/studio-v1.json']).slots[3];
        eq(S.matches([S.tones[i]],saved),S.tones[i]);eq(S.matches(S.scenes,saved),S.scenes[i]);eq(saved.fader,-4);
        await tab(0);
    }
    await tap('space-only');assert(writes.length>0);
    eq(has('Применить'),false);eq(has('Отмена'),false);
    await tap('scene-5');await tab(1);await tap('profile-1');png('eq');
    await tab(2);await tap('seat-1');png('cabin');await tab(0);png('studio');
    eq(has('Хип-хоп'),true);eq(has('Водитель'),true);eq(has('Стадион'),true);
    const savedCount=writes.length;
    await tab(4);await tap('save-1');eq(writes.length,savedCount);eq(has('сохранён'),true);
    const memory=()=>JSON.parse(files['/virtual/studio-v1.json']).slots;
    eq(memory()[1].balance,-2);eq(memory()[1].fader,2);eq(memory()[1].eq100,3);
    eq(level[6],3);eq(level[5],-2);eq(level[4],-2);
    eq(level[15],2);eq(level[14],1);eq(memory().before.fader,-4);
    await tab(0);await tap('scene-2');await tab(1);await tap('next');await tap('profile-6');
    await tab(2);await tap('seat-0');await tab(4);await tap('save-2');png('memory');
    const oldSave=target('save-1');
    await tap('save-1');eq(has('Подтвердить'),true);eq(memory()[1].balance,-2);
    oldSave.run();await draw();eq(memory()[1].balance,-2);eq(has('Подтвердить'),true);
    const previous=JSON.stringify(level);
    await tap('load-1');eq(level[15],2);eq(level[6],3);
    eq(has('Подтвердить'),false);await tap('undo');eq(JSON.stringify(level),previous);
    eq(!!target('undo'),false);await tap('load-1');eq(level[6],3);
    // Independent raw expectations: bass, seven bands, treble, balance, inverse fader, surround, intensity.
    const raw=()=>[2,6,7,8,9,10,11,12,3,4,5,14,15].map(k=>level[k]).join(',');
    const userSlots=()=>JSON.stringify([memory()[1],memory()[2],memory()[3]]);
    const stored=userSlots(), original=raw();
    await tab(0);
    const quick=target('hk-0').run;
    await tab(1);move('slider-bass',[500,186]);
    let mark=writes.length;
    await quick();eq(!!target('hk-0'),false);eq(writes.length,mark);
    await tab(0);display._touch(3,500,186);await draw();eq(writes.length,mark);
    storageFault=true;await tap('hk-0');storageFault=false;eq(writes.length,mark);eq(raw(),original);
    eq(carConnects,0);eq(carReads,0);
    const intensity=level[15];delete level[15];
    await tap('hk-2');eq(writes.length,mark);eq(!!target('hk-2'),false);
    const missingAttempts=carConnects;eq(missingAttempts>=2,true);
    level[15]=intensity;await tap('refresh');
    delay=true;const first=run('hk-0');await run('hk-1');release();await first;await draw();
    eq(raw(),'2,3,1,-2,0,1,2,2,1,1,-2,1,0');eq(!!target('apply'),false);
    eq(has('BMW подтвердил'),true);png('premium');
    const backup=JSON.stringify(memory().before);
    mark=writes.length;await tap('hk-0');eq(writes.length,mark);eq(JSON.stringify(memory().before),backup);
    await tab(4);await tap('load-before');eq(raw(),original);
    await tab(0);await tap('hk-1');eq(raw(),'3,4,2,-2,-1,1,2,3,1,0,0,1,1');png('club');
    mark=writes.length;await tap('hk-2');eq(raw(),'1,2,0,-1,0,1,1,2,0,1,-2,0,1');png('hifi');
    eq(writes.slice(mark).some(p=>p.type===15),false);eq(userSlots(),stored);
    await tab(4);await tap('load-1');eq(raw(),original);
    eq(carConnects,missingAttempts);eq(carReads,0);
    // 21 December head-unit screenshots: all nine tone values, centred focus,
    // intensity zero, unknown switch, one unrelated read error.
    const previousLevels = Object.assign({}, level);
    level = {2:2,3:-2,4:0,5:0,6:4,7:3,8:0,9:0,10:-2,11:-4,12:-4,15:0};
    const photographed = JSON.stringify(level), fullMemory = files['/virtual/studio-v1.json'];
    fail = true;
    await tab(0); await tap('refresh');
    eq(carConnects>=missingAttempts+2,true);
    eq(has('12 из 13'),true);eq(has('Только тембр'),true);eq(has('ошибки чтения 1'),true);
    eq(!!target('scene-0'),false);png('g32-tone');
    await tab(3);eq(has('Переключатель недоступен'),true);
    eq(has('Сохранённый уровень'),true);eq(!!target('surround'),false);png('g32-surround');
    // Reproduce the four profile series with no switch 14, one failing scope and unrelated 44.
    const savedTone=files['/virtual/tone-before-v1.json'];
    const oldWrites=writes.length;
    level[37]=1;level[44]=34;
    const callsBeforeProfile=carConnects;
    await tab(0);await tap('refresh');png('bmw');
    // Count the current profile on every tab, without introducing a switch or
    // suppressing the unrelated read error. The view alone must never write.
    for (const i of [1,2,3,4,5,0]) {
        await tab(i);
        eq(has('13 из 13'),true);eq(has('ошибки чтения 1'),true);
        eq(has('Часть функций недоступна'),false);eq(has('Нет данных'),false);
        eq(!!target('surround'),false);
        if(i===3){
            eq(has('Профиль BMW · Концертный зал'),true);
            eq(has('Прочитаны 12 настроек и профиль BMW'),true);png('bmw-volume');
        }
        if(i===4)eq(has('12 настроек + профиль BMW'),true);
    }
    eq(writes.length,oldWrites);
    fail=false;await tap('refresh');eq(has('ошибки чтения'),false);eq(has('13 из 13'),true);
    eq(carConnects,callsBeforeProfile);
    assert.deepStrictEqual(frame.labels.filter(v=>v.left>1300&&v.y>130).map(v=>v.str),['АКТИВЕН']);
    png('bmw-complete');
    await tap('tab1');png('tone');await tap('tab2');png('focus');
    await tap('tab3');png('health');await tap('tab0');
    fail=true;await tap('refresh');
    for(const name of ['Студия','Концертный зал','Сцена','Кинотеатр','Лаундж'])eq(has(name),true);
    const hasActive=name=>frame.labels.some(v=>v.str===name&&frame.labels.some(w=>w.str==='АКТИВЕН'&&w.y===v.y+8));
    eq(hasActive('Концертный зал'),true);eq(!!target('bmw-1'),false);
    const undo=()=>frame.targets.find(t=>t.key.startsWith('bmw-undo-'));
    const artwork=Array.from(frame.images);
    eq(artwork.length,2);
    const flashCount=flashes.length;
    const toneRow=()=>frame.labels.filter(q=>['СЦЕНЫ','ТЕМБР','САЛОН','ДИАГНОСТИКА','ОБНОВИТЬ'].includes(q.str));
    const steady=toneRow();eq(steady.length,5);
    function stableCards(name){
        eq(has('13 из 13'),true);
        assert.deepStrictEqual(Array.from(frame.images),artwork,'BMW artwork changed during refresh');
        eq(has('Применить'),false);eq(has('Отмена'),false);
        eq(hasActive(name),true);
        assert.deepStrictEqual(toneRow(),steady,'Top row or refresh button blinked');
    }
    async function delayedRefresh(name){
        // Inspect every frame, including the first one before the full snapshot arrives.
        delay=true;release=null;
        await render();stableCards(name);
        await new Promise(resolve=>setImmediate(resolve));
        eq(typeof release,'function');
        for(let i=0;i<3;i++){
            await render();stableCards(name);
            eq(!!undo(),false);eq(!!target('hk-0'),false);
            eq(frame.targets.some(t=>t.key.startsWith('bmw-')),false);
        }
        release();await draw();stableCards(name);
    }
    // Use the display's touch path, retaining the promise only so the test can wait for it.
    function touchOnce(t,rotary){
        const run=t.run, x=t.x+t.w/2, y=t.y+t.h/2;
        let job;
        t.run=()=>{job=run();return job;};
        if(rotary)knob(t.key);
        else {
            display._touch(1,x,y);eq(!!job,false);
            display._touch(3,x,y);
        }
        eq(!!job,true);
        t.run=run;
        return job;
    }
    eq(!!undo(),false);eq(!!target('scene-0'),false);
    eq(has('Применить'),false);eq(has('Отмена'),false);
    const stale=target('bmw-2').run;
    await tab(2);await tab(0);await stale();eq(writes.length,oldWrites);
    await tab(1);move('slider-bass',[484,175]);await draw();
    eq(!!target('apply'),false);eq(!!target('cancel'),false);onLayout();display._touch(3,484,175);
    await tab(0);eq(!!target('bmw-2'),true);eq(writes.length,oldWrites);
    level[37]=4;await tap('bmw-3');eq(writes.length,oldWrites);eq(level[37],4);
    eq(has('Выбор отменён'),true);
    level[37]=1;await tap('refresh');storageFault=true;await tap('bmw-2');
    storageFault=false;eq(writes.length,oldWrites);eq(has('Нет копии'),true);
    delay=true;const cancelled=run('bmw-2');
    focus=false;onFocus('MAIN',false);release();await cancelled;focus=true;onFocus('MAIN',true);await draw();
    eq(writes.length,oldWrites);eq(!!target('apply'),false);
    for(const k of [2,3,4,0]){
        const start=writes.length;
        const select=target('bmw-'+k).run;
        delay=true;const switching=touchOnce(target('bmw-'+k),k===3);await select();await run('bmw-4');await draw();
        stableCards('Концертный зал');
        eq(writes.length,start);eq(level[37],1);eq(has('ОЖИДАНИЕ'),true);
        eq(!!target('hk-0'),false);eq(!!target('apply'),false);eq(!!undo(),false);
        if(k===2)png('bmw-switching');
        release();await switching;
        await delayedRefresh(['Студия','Концертный зал','Сцена','Кинотеатр','Лаундж'][k]);
        eq(level[37],k);eq(writes.length,start+1);
        eq(has('BMW подтвердил профиль'),true);eq(!!target('bmw-'+k),false);
        eq(undo().key,'bmw-undo-'+k+'-1');eq(!!target('apply'),false);
        if(k===2){
            png('bmw-changed');
            const now=Date.now;
            level[37]=4;Date.now=()=>now()+6000;await draw();Date.now=now;
            eq(has('BMW подтвердил профиль'),false);eq(hasActive('Лаундж'),true);
            level[37]=2;impl.start(ctx);await draw();
        }
        const restore=undo().run;
        const restoring=touchOnce(undo(),k===3);await restore();await restoring;await delayedRefresh('Концертный зал');
        eq(level[37],1);eq(writes.length,start+2);eq(!!undo(),false);
        await select();await restore();eq(writes.length,start+2);
        if(k===0){
            await new Promise(resolve=>setTimeout(resolve,550));await draw();
            eq(undo().key,'bmw-undo-1-0');await tap('bmw-undo-1-0');
            eq(level[37],0);await tap('bmw-1');eq(level[37],1);
        }
        eq(files['/virtual/studio-v1.json'],fullMemory);
        eq(files['/virtual/tone-before-v1.json'],savedTone);
    }
    eq(writes.slice(oldWrites).every(p=>p.type===37),true);
    eq(flashes.length,flashCount);
    offline=true;await tap('refresh');
    eq(has('из 13'),false);eq(has('Нет показаний BMW'),true);
    assert.deepStrictEqual(Array.from(frame.images),artwork);
    eq(has('АКТИВЕН'),false);eq(has('BMW подтвердил'),false);
    eq(frame.targets.some(t=>t.key.startsWith('bmw-')),false);
    offline=false;await tap('refresh');stableCards('Концертный зал');
    level[37]=5;await tap('refresh');eq(!!target('bmw-0'),false);
    eq(has('12 из 13'),true);eq(has('Нет свежих данных о профиле BMW'),true);
    level[37]=0;await tap('refresh');eq(has('13 из 13'),true);eq(hasActive('Студия'),true);
    level[37]=0;delete level[15];await tap('refresh');eq(!!target('bmw-1'),false);
    eq(has('12 из 13'),true);eq(has('Неполные данные'),true);
    await tab(2);eq(has('Часть функций недоступна'),true);await tab(0);
    level[15]=0;delete level[37];delete level[44];await tap('refresh');
    eq(has('12 из 13'),true);eq(has('АКТИВЕН'),false);
    // A real switch, including the off state, takes precedence over 37.
    // A malformed switch cannot be masked by a valid profile.
    level[37]=1;level[14]=0;await tap('refresh');await tab(3);
    eq(has('13 из 13'),true);eq(!!target('surround'),true);eq(has('Профиль BMW'),false);
    level[14]=7;await tap('refresh');eq(has('12 из 13'),true);
    eq(!!target('surround'),false);eq(has('Некорректное значение переключателя'),true);
    delete level[14];delete level[37];await tap('refresh');eq(has('12 из 13'),true);
    eq(!!target('surround'),false);eq(has('Переключатель недоступен'),true);
    eq(JSON.stringify(level),photographed);
    await tab(3);
    // Independent simulated property, not a binding for the real car.
    const series='/virtual/sound-profiles-v1.json', samples=()=>JSON.parse(files[series]);
    mark=writes.length;
    await tab(5);await tap('diagnostic');png('diagnostic');
    eq(!!target('apply'),false);eq(!!target('refresh'),false);
    await quick();eq(writes.length,mark);
    storageFault=true;await tap('diag-shot');storageFault=false;
    eq(has('не сохранён'),true);eq(files[series],undefined);
    offline=true;await tap('diag-shot');offline=false;
    eq(has('Нет свежих данных'),true);eq(files[series],undefined);
    delay=true;const interrupted=run('diag-shot');await new Promise(r=>setImmediate(r));
    focus=false;onFocus('MAIN',false);release();await interrupted;
    focus=true;onFocus('MAIN',true);await draw();eq(files[series],undefined);
    level[60000]=4;
    const oldCapture=target('diag-shot').run;
    await tap('diag-shot');eq(samples().length,1);eq(has('ошибка'),true);
    await tap('diag-errors');eq(has('Служба недоступна при подключении'),true);
    eq(has('Сбой при вызове службы'),true);await tap('diag-errors');
    await oldCapture();eq(samples().length,1);
    eq(files[series].includes('unavailable'),false);eq(files[series].includes('name'),false);
    impl.start(ctx);await draw();await tab(5);await tap('diagnostic');eq(has('Снимки  1 / 3'),true);
    level[60000]=7;level[60001]=5;
    await tap('diag-shot');eq(samples().length,2);eq(has('Изменилось'),true);
    onFocus('MAIN',false);level[60000]=4;delete level[60001];onFocus('MAIN',true);
    await draw();eq(samples().length,2);
    await tap('diag-shot');eq(has('Вернулось'),true);eq(has('Параметр 1'),true);
    eq(has('Неполные'),true);eq(has('исходному значению · 1'),true);
    eq(!!target('diag-shot'),false);png('comparison');
    await tap('diag-next');eq(has('Доп. EQ 2'),true);await tap('diag-prev');
    const preserved=files[series];
    await tap('diag-errors');eq(has('Ошибки чтения'),true);
    await tap('diag-next');await tap('diag-next');eq(has('Доп. EQ 2'),true);
    await tap('diag-errors');eq(has('Вернулось'),true);
    await tap('diag-probe');eq(has('Проверка источников EQ'),true);
    eq(files[series],preserved);await tap('diag-probe');
    await tap('diag-reset');eq(samples().length,3);
    onFocus('MAIN',false);onFocus('MAIN',true);await draw();await tap('diag-reset');
    eq(samples().length,3);await tap('diag-reset');eq(samples().length,0);
    delete level[60000];await tap('diag-back');eq(writes.length,mark);
    eq(JSON.stringify(level),photographed);eq(files['/virtual/studio-v1.json'],fullMemory);
    await tap('stereo');await tab(1);await tap('diagnostic');await tap('diag-back');await tap('extended');
    await tab(1);await tap('next');move('slider-bass',[484,175]);await tab(5);
    eq(!!target('diagnostic'),true);eq(writes.length,mark);
    impl.start(ctx);await draw();await tab(1);await tap('next');
    await tab(4);eq(!!target('save-1'),true);eq(!!target('load-1'),false);
    await tap('save-1');eq(writes.length,mark);
    const partialSlots=()=>JSON.parse(files['/virtual/studio-12-v1.json']).slots;
    eq(Object.keys(partialSlots()[1]).length,12);eq('surround' in partialSlots()[1],false);
    await tab(2);await tap('seat-1');eq(level[4],-2);eq(level[5],-2);
    await tap('undo');eq(JSON.stringify(level),photographed);
    await tab(1);await tap('profile-6');await tab(4);png('memory-12');
    await tap('save-1');eq(has('Подтвердить'),true);
    await tap('load-1');eq(JSON.stringify(level),photographed);
    eq(files['/virtual/studio-v1.json'],fullMemory);
    eq(writes.slice(mark).some(p=>p.type===14||p.type===37),false);
    await tab(0);
    mark=writes.length;
    storageFault=true;await tap('hk-0');storageFault=false;eq(writes.length,mark);
    for(let i=0;i<3;i++){
        mark=writes.length;
        await tap('hk-'+i);
        eq(has('Тембр подтверждён'),true);
        eq(writes.slice(mark).every(p=>[2,3,6,7,8,9,10,11,12].includes(p.type)),true);
        eq(raw().split(',').slice(0,9).join(','),['2,3,1,-2,0,1,2,2,1','3,4,2,-2,-1,1,2,3,1','1,2,0,-1,0,1,1,2,0'][i]);
        const before=files['/virtual/tone-before-v1.json'];
        eq(Object.keys(JSON.parse(before).slots.before).length,9);
        await tap('hk-'+i);eq(files['/virtual/tone-before-v1.json'],before);
        await tab(4);await tap('restore-tone');eq(JSON.stringify(level),photographed);
        eq(files['/virtual/studio-v1.json'],fullMemory);
        await tab(0);
    }
    const toneTap=target('hk-0').run;
    mark=writes.length;
    level[14]=1;await toneTap();await draw();eq(writes.length,mark);
    await toneTap();eq(writes.length,mark); // stale partial-mode target after a fresh 13/13 render
    level[14]=7;await tap('refresh');await tab(3);eq(has('Некорректное значение переключателя'),true);
    delete level[14];level=previousLevels;fail=false;await tap('refresh');
    const prev=writes.length;
    await tab(0);await tap('scene-2');eq(level[15],-1);await tap('scene-0');
    eq(level[14],0);eq(level[15],-1);eq(writes.length,prev+2);eq(level[6],3);
    await tab(3);await tap('surround');swipe('slider-surroundLevel',[768,302]);await draw();png('surround');
    eq(level[15],-2);eq(level[14],1);
    badWrite=true;await tap('surround');eq(level[14],1);eq(has('Не подтверждено'),true);
    await tab(1);await tap('prev');swipe('slider-eq100',[609,164]);await draw();eq(has('+10'),true);
    knob('minus');await draw();eq(has('+9'),true);png('instant');
    eq(level[6],9);eq(has('BMW подтвердил'),true);
    knob('slider-eq100');await draw();knob('plus');await draw();eq(has('+10'),true);
    const n=writes.length;level[6]=3;await tap('undo');eq(writes.length,n);eq(has('отменена'),true);
    await tab(2);move('map',[670,108]);await draw();eq(writes.length,n);
    display._touch(3,670,108);await draw();eq(level[4],-10);eq(level[5],-10);
    swipe('map',[910,382]);await draw();eq(level[4],10);eq(level[5],10);
    swipe('slider-fader',[460,164]);await draw();eq(level[5],-10);
    await tab(1);for(let i=0;i<4;i++)await tap('next');
    const archived=raw();
    await tap('profile-24');eq(has('BMW подтвердил'),true);await tap('undo');eq(raw(),archived);eq(!!files['/virtual/profiles-v2.json'],false);
    for(let i=0;i<4;i++)await tap('prev');
    partial=true;fail=true;await tap('refresh');eq(!!target('slider-eq100'),false);
    eq(has('ошибки чтения'),true);eq(!!target('profile-0'),false);png('partial');
    await tab(0);eq(!!target('scene-0'),false);await tab(4);eq(!!target('load-1'),false);
    await tab(1);move('slider-bass',[500,186]);await draw();
    const count=writes.length;delay=true;display._touch(3,500,186);
    focus=false;onFocus('MAIN',false);release();await new Promise(r=>setImmediate(r));eq(writes.length,count);
    focus=true;onFocus('MAIN',true);offline=true;await draw();eq(!!target('slider-bass'),false);eq(has('Нет показаний'),true);png('offline');
    offline=false;partial=false;fail=false;await tap('refresh');eq(!!target('slider-bass'),true);
    await tab(5);png('settings');await tap('stereo');await tab(0);eq(!!target('slider-balance'),true);
    await tab(1);await tap('extended');await tab(1);eq(!!target('slider-bass'),true);
    move('slider-bass',[484,175]);await draw();level[2]=-1;display._touch(3,484,175);await draw();
    await draw();eq(has('отменена'),true);eq(!!target('apply'),false);eq(writes.length,count);
    level[2]=500;await tap('refresh');eq(!!target('slider-bass'),false);
    level[2]=0;await tap('refresh');eq(!!target('slider-bass'),true);
    // A lost finger-up cannot leak an abandoned bass change into another band.
    const anchor=writes.length;
    move('slider-bass',[500,175]);await draw();eq(writes.length,anchor);
    swipe('slider-eq100',[609,255]);await draw();eq(level[2],0);eq(level[6],0);
    eq(writes.slice(anchor).every(p=>p.type===6),true);
    // A second +/- tap must still reach a hit target during a slow first write.
    const burst=writes.length;
    delay=true;const pumping=run('plus');await draw();
    await run('plus');await run('minus');eq(writes.length,burst);
    release();await pumping;await draw();
    assert.deepStrictEqual(writes.slice(burst).map(p=>[p.type,p.value]),[[6,1],[6,2],[6,1]]);
    await tap('undo');eq(level[6],2);eq(!!target('undo'),false);
    await tap('plus');eq(level[6],3);
    const again=writes.length;
    delay=true;const halt=run('plus');await draw();await run('plus');
    onPanic(true);release();await halt;onPanic(false);await draw();
    eq(writes.length,again);eq(level[6],3);
    // The automatic read started before the drag, so wait and check its base.
    delay=true;const delayedRead=run('refresh');await new Promise(r=>setImmediate(r));
    move('slider-bass',[500,230]);display._touch(3,500,219);
    eq(writes.length,again);release();await delayedRead;await draw();
    eq(level[2],4);eq(writes.length,again+1);
    swipe('slider-bass',[500,219]);await draw();eq(writes.length,again+1);
    await tap('undo');eq(level[2],0);
    move('slider-bass',[500,175]);display._touch(3,NaN,175);await draw();eq(level[2],0);
    // The full count with a profile must not change memory or command semantics.
    delete level[14];level[37]=0;await tap('refresh');eq(has('13 из 13'),true);
    const profileWrites=writes.length;
    await tab(4);await tap('save-3');eq(Object.keys(partialSlots()[3]).length,12);
    eq(JSON.parse(files['/virtual/studio-12-v1.json']).slotProfiles[3],0);
    eq(has('Студия'),true);png('memory-bmw');
    await primary(1);await tap('hk-0');await tab(4);await tap('load-3');
    eq(has('13 из 13'),true);eq(level[37],0);
    eq(writes.length>profileWrites,true);
    eq(writes.slice(profileWrites).some(p=>p.type===14||p.type===37),false);
    await tab(1);
    const now=Date.now;Date.now=()=>now()+20000;delay=true;await render();eq(!!target('slider-bass'),false);
    eq(has('из 13'),false);
    Date.now=now;await new Promise((r)=>setImmediate(r));release();await draw();
    eq(has('13 из 13'),true);
    // Explicit diagnostics still poll the optional EQ on a complete BMW.
    carMode='timeout';impl.start(ctx);await draw();
    const beforeEQ=carConnects, beforeRead=carReads, beforeWrites=writes.length;
    for(let i=0;i<3;i++)await tap('refresh');
    eq(carConnects,beforeEQ);eq(carReads,beforeRead);eq(has('13 из 13'),true);
    eq(has('ошибки чтения'),false);png('bmw-normal');
    await tab(5);await tap('diagnostic');await tap('diag-probe');
    eq(carConnects,beforeEQ+2);eq(carReads,beforeRead+1);eq(has('Истекло время ожидания ответа'),true);
    eq(has('Служба недоступна при подключении'),true);eq(samples().length,0);png('eq-probe');
    await tap('diag-probe');await tap('diag-shot');
    eq(samples()[0].reasons['car:1'],'timeout');eq(files[series].includes('test-only-secret'),false);
    carMode='status';await tap('diag-shot');await tap('diag-errors');
    eq(samples()[1].reasons['car:1'],'am:7');
    eq(has('Аудиосистема вернула ошибку'),true);eq(has('Истекло время ожидания ответа'),true);png('eq-reasons');
    await tap('diag-back');const afterRead=carReads, afterConnect=carConnects;
    await tap('refresh');eq(carReads,afterRead);eq(carConnects,afterConnect);eq(has('ошибки чтения'),false);
    level[37]=5;await tap('refresh');eq(carReads,afterRead+1);eq(has('ошибки чтения 1'),true);
    level[37]=0;await tap('refresh');eq(carReads,afterRead+1);eq(has('ошибки чтения'),false);
    eq(writes.length,beforeWrites);
    const legacy=samples();delete legacy[0].reasons;files[series]=JSON.stringify(legacy);
    impl.start(ctx);await draw();await tab(5);await tap('diagnostic');await tap('diag-errors');
    eq(has('Причина не сохранена'),true);eq(has('Аудиосистема вернула ошибку'),true);
    await tap('diag-back');
    // A control taught against the optional source still depends on it.
    files['/virtual/equalizer-state.json']=JSON.stringify({schema:1,profiles:{},bindings:{
        bass:{control:'bass',kind:'car',entity:1,key:9,id:'car:1:9',center:0,
              low:-10,high:10,direction:1,learned:true}
    }});
    const boundReads=carReads;carMode='ok';impl.start(ctx);await draw();
    eq(carReads,boundReads+1);eq(has('13 из 13'),true);
    carMode='timeout';await tap('refresh');eq(carReads,boundReads+2);
    eq(has('12 из 13'),true);eq(has('ошибки чтения 1'),true);
    // A previous manual binding on the profile must not count the same reading twice.
    files['/virtual/equalizer-state.json']=JSON.stringify({schema:1,profiles:{},bindings:{
        bass:{control:'bass',kind:'sink',entity:1,key:37,id:'sink:1:37',center:0,
              low:-10,high:10,direction:1,learned:true}
    }});
    impl.start(ctx);await draw();eq(has('Проверьте привязки'),true);
    eq(has('12 из 13'),true);eq(!!target('bmw-1'),false);
    visible('MAIN',false);onPanic(true);await render();eq(!!target('apply'),false);
    // Drive the four public pages through the same targets as the touchscreen.
    carMode='ok';fail=false;offline=false;partial=false;
    for(const k of Object.keys(files))delete files[k];
    level={2:0,3:0,4:0,5:0,6:0,7:0,8:0,9:0,10:0,11:0,12:0,15:0,37:1};
    impl.start(ctx);await draw();
    eq(!!target('tab4'),false);eq(hasActive('Концертный зал'),true);
    await tap('tab1');await tap('tone-0');
    eq([6,7,8,9,10,11,12,2,3].map(k=>level[k]).join(','),'3,2,0,1,2,3,4,3,2');
    eq(level[37],1);await tap('tab0');await tap('tab1');png('premium-g32');
    await tap('open-Memory');await tap('save-1');await tap('tab0');
    await tap('bmw-0');await tap('tab1');await tap('tone-1');eq(level[6],-2);
    await tap('open-Memory');await tap('save-2');
    await tap('tab0');await tap('bmw-4');await tap('tab1');await tap('tone-2');
    await tap('tab2');await tap('seat-1');eq(level[4],-2);eq(level[5],-2);
    await tap('open-Memory');await tap('save-3');await tap('load-1');
    eq(level[37],1);eq(level[4],0);eq(level[6],3);
    eq(has('Студия'),true);eq(has('Концертный зал'),true);eq(has('Лаундж'),true);
    eq(has('Премиум G32'),true);eq(has('Вокал'),true);eq(has('Глубокий бас'),true);
    png('slots');await tap('undo');eq(level[37],4);eq(level[4],-2);eq(level[6],4);
    await tap('tab2');await tap('bmw-undo-4-1');eq(level[37],1);
    await tap('tab1');mark=writes.length;
    // Both captions select only. Even a slip onto the track must not send a command.
    const toneKeys=[6,7,8,9,10,11,12,2,3], beforeLabels=Object.assign({},level);
    for(let i=0;i<toneKeys.length;i++){
        const x=140+165*i, key=toneKeys[i];
        for(const y of [176,404,197,384]){
            display._touch(1,x,y);await draw();
            if(y===197||y===384)display._touch(2,x,260);
            display._touch(3,x,y===197||y===384?260:y);await draw();
            eq(writes.length,mark);assert.deepStrictEqual(level,beforeLabels);
            eq(!!target('plus'),true);
        }
        await tap('plus');eq(level[key],beforeLabels[key]+1);
        await tap('minus');assert.deepStrictEqual(level,beforeLabels);
        mark=writes.length;
    }
    display._touch(1,140,383);await draw();eq(writes.length,mark);
    display._touch(3,140,383);await draw();eq(level[6],-10);eq(writes.length,mark+1);
    mark=writes.length;
    move('slider-eq100',[140,198]);await draw();eq(writes.length,mark);
    display._touch(3,140,198);await draw();eq(level[6],10);eq(writes.length,mark+1);eq(!!target('hk-0'),true);png('step');
    await tap('minus');eq(level[6],9);await tap('plus');eq(level[6],10);
    await tap('undo');eq(level[6],9);await tap('tab3');await tap('diagnostic');
    eq(has('Снимки  0 / 3'),true);await tap('diag-back');
    eq(has('Профиль BMW'),true);eq(has('Концертный зал'),true);await tap('open-Memory');
    delete level[37];await tap('refresh');eq(!!target('load-1'),false);eq(!!target('save-1'),false);
    eq(has('Нужны свежие данные профиля'),true);png('slots-unavailable');
    const beforeRestart=writes.length;
    impl.start(ctx);await draw();eq(!!target('scene-0'),false);eq(has('Нет свежих данных о профиле BMW'),true);
    await tap('open-Memory');eq(!!target('load-1'),false);
    level[37]=0;await tap('refresh');eq(!!target('load-1'),true);
    eq(writes.length,beforeRestart);
    await tap('load-3');eq(level[37],4);eq(level[4],-2);
    await tap('tab1');await tap('tone-0');await tap('tab3');await tap('tab1');
    await tap('open-Profiles');eq(has('Премиум G32'),true);
    await tap('tab2');await tap('open-Surround');eq(!!target('surround'),false);
    await tap('tab3');eq(has('Переключатель недоступен'),true);
    // Technical identifiers stay in the captured data, never in the comparison.
    await tap('diagnostic');await tap('diag-shot');
    level[37]=1;level[6]=1;await tap('diag-shot');
    level[37]=4;level[6]=2;await tap('diag-shot');
    eq(has('Профиль BMW'),true);eq(has('Концертный зал'),true);eq(has('Лаундж'),true);
    eq(has('100 Гц'),true);eq(samples()[1].points.some(p=>p.key===37&&p.value===1),true);
    png('profile-comparison');
    console.log('Sound G32 · '+checks+' assertions passed, 360 combinations, 1600×520, simulated controls, no transport');
})().catch((e)=>{console.error(e);process.exitCode=1;});
