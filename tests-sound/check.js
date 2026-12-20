'use strict';
// Local fixture only, no transport, real display routing and drawing primitives.
const fs = require('fs'), path = require('path'), assert = require('assert');
const Module = require('module'), load = Module._load;
const app = path.resolve(__dirname, '../dist/getproger_eq_config/source/javascript');
const runtime = path.join(app, 'kit');
const out = process.env.G32_PREVIEW;
assert.strictEqual(require(path.join(runtime, 'app-spec.json')).version,'0.0.8');
const files = {}, fake = {
    readFileSync(name) { if (files[name]) return files[name]; throw Object.assign(Error(), {code:'ENOENT'}); },
    openSync(name){return name;}, writeFileSync(name,data){files[name]=data;},
    renameSync(src,dst){files[dst]=files[src];}, closeSync(){},fsyncSync(){}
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
Object.assign(display,{own:()=>true,hasSettings:()=>false,buttons:()=>[],_press:()=>{},_focus(p){this.focusKey=p.k;},
    _repaint:()=>{},log:{error:(...a)=>{throw Error(a.join(' '));}},place:{scale:1,ox:0,oy:0,h:520},barH:()=>0,tabs:[]});
let level={2:1,3:-1,4:-2,5:4,6:-1,7:3,8:2,9:1,10:0,11:-1,12:1,14:1,15:1};
let offline=false,partial=false,badWrite=false,fail=false,delay=false,release,focus=true;
const writes=[];
const signals={
    async proxy(iface){if(iface.includes('CarSpecific'))throw Error('not supported');return {};},
    async on(){},
    async call(p,key,arg){
        if(delay){delay=false;await new Promise((resolve)=>{release=resolve;});}
        if(offline)throw Error('no data');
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
let frame,render,onFocus,visible,onTab,change,onPanic;
const noop=()=>{};
const ctx={dataDir:'/virtual',display,log:{warn:noop},settings:{get:()=> 'hk',set:noop,onChange:(fn)=>{change=fn;}},
    signals, theme, ui:{isVisible:()=>true,hasFocus:()=>focus,onVisible(fn){visible=fn;},onFocus(fn){onFocus=fn;},
        image(name,cv){frame=cv;display.pageTargets=cv.targets;display.pageScroll=cv.scroll;}},
    onTab(fn){onTab=fn;},onPanic(fn){onPanic=fn;},onScroll(fn){display.onScroll=fn;},onTouch(fn){display.onTouch=fn;},
    loop(name,fps,fn){render=fn;return {kick:noop};},
    canvas(w,h){
        const r=new Recorder(w,h), text=r.text.bind(r);r.labels=[];r.own=true;
        r.text=(str,x,y,n,color,o)=>{
            const width=text(str,x,y,n,color,o), left=x-((o&&o.align)==='center'?width/2:(o&&o.align)==='right'?width:0);
            const row={str:String(str),left,right:left+width,y};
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
function swipe(key,dest){
    const t=target(key);assert(t,key);
    display._touch(1,t.x+t.w/2,t.y+t.h/2);
    display._touch(2,dest[0],dest[1]);display._touch(3,dest[0],dest[1]);
}
function knob(key){
    display.tabInfo={tabs:[],sel:-1};
    const ring=display._ring(), i=ring.findIndex((t)=>t.k==='tgt:'+key);
    assert(i>0,key);
    display.focusKey=ring[i-1].k;display.ccuLast={k:4,pb:0,df:0};
    display._ccu({frontRotaryEncoderOperation:5,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:0});
    display._ccu({frontRotaryEncoderOperation:5,frontRotaryEncoderPushButton:1,frontRotaryEncoderDeflection:0});
}
(async()=>{
    impl.start(ctx);await draw();eq(has('13 из 13'),true);eq(writes.length,0);png('eq');
    swipe('slider-eq100',[609,164]);await draw();eq(has('+10'),true);eq(writes.length,0);
    knob('minus');await draw();eq(has('+9'),true);eq(writes.length,0);png('draft');
    await run('apply');await draw();eq(level[6],9);eq(writes.length,1);eq(has('BMW подтвердил'),true);
    knob('slider-eq100');await draw();knob('plus');await draw();eq(has('+10'),true);
    level[6]=3;await run('apply');await draw();eq(writes.length,1);eq(has('отменена'),true);
    run('profile-1');await draw();eq(has('Черновик'),true);await run('apply');await draw();eq(has('BMW · Club'),true);png('profile');
    const before=writes.length;
    onTab(1);await draw();swipe('slider-fader',[460,164]);await draw();png('scene');
    await run('apply');await draw();eq(level[5],-10);eq(writes.length,before+1);
    onTab(2);await draw();swipe('slider-surroundLevel',[448,295]);await draw();png('surround');
    await run('apply');await draw();eq(level[15],-2);
    run('surround');await draw();badWrite=true;await run('apply');await draw();eq(level[14],1);eq(has('Не подтверждено'),true);
    onTab(3);await draw();png('settings');
    onTab(0);partial=true;fail=true;await run('refresh');await draw();eq(!!target('slider-eq100'),false);
    eq(has('ошибки чтения'),true);eq(has('BMW · Club'),false);png('partial');
    run('profile-0');await draw();eq(has('Черновик'),true);
    await run('apply');await draw();eq(has('BMW · Classical'),false);
    run('profile-0');await draw();
    const n=writes.length;delay=true;const job=run('apply');focus=false;onFocus('MAIN',false);release();await job;eq(writes.length,n);
    focus=true;onFocus('MAIN',true);offline=true;await draw();eq(!!target('slider-bass'),false);eq(has('Нет показаний'),true);png('offline');
    offline=false;partial=false;fail=false;await run('refresh');await draw();
    eq(!!target('slider-bass'),true);
    display.onScroll(350);await draw();eq(!!target('profile-12'),true);
    run('profile-12');await draw();swipe('slider-bass',[484,200]);await draw();await run('apply');await draw();
    eq(level[2],6);eq(JSON.parse(files['/virtual/profiles-v2.json']).profiles['Custom 3'].bass,6);
    run('reset-profile');await draw();eq(level[2],6);run('cancel');await draw();eq(level[2],6);
    run('profile-12');await draw();run('reset-profile');await draw();await run('apply');await draw();
    eq(level[2],0);eq(JSON.parse(files['/virtual/profiles-v2.json']).profiles['Custom 3'].bass,0);
    onTab(3);await draw();run('stereo');await draw();onTab(0);await draw();eq(!!target('slider-balance'),true);
    onTab(1);await draw();run('extended');await draw();onTab(0);await draw();eq(!!target('slider-bass'),true);
    const count=writes.length;swipe('slider-bass',[484,175]);await draw();level[2]=-1;
    await run('refresh');await draw();eq(!!target('apply'),false);eq(writes.length,count);
    level[2]=500;await run('refresh');await draw();eq(!!target('slider-bass'),false);
    level[2]=0;await run('refresh');await draw();eq(!!target('slider-bass'),true);
    const now=Date.now;Date.now=()=>now()+20000;delay=true;await render();eq(!!target('slider-bass'),false);
    Date.now=now;await new Promise((r)=>setImmediate(r));release();await draw();
    visible('MAIN',false);onPanic(true);await render();eq(!!target('apply'),false);
    console.log('Sound G32 · '+checks+' assertions passed, 1600×520, simulated controls, no transport');
})().catch((e)=>{console.error(e);process.exitCode=1;});
