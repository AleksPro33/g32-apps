'use strict';
// Run in a separate Node process after kits/dzooky/tools/build.py dpf --preview-only.
// The test uses no real diagnostic transport, notification service or user state.
const path = require('path'), assert = require('assert'), fs = require('fs');
const stage = path.resolve(__dirname, '../dist/dpf');
const load = name => require(path.join(stage, 'source/javascript', name));
const samples = load('readings');
const time = samples.time();
assert.strictEqual(samples.age({at:time},time),0);
assert.strictEqual(samples.age({at:time},{wall:time.wall-1,mono:time.mono}),Infinity);
assert.strictEqual(samples.age({at:time},{wall:time.wall,mono:time.mono+91000}),91000);
assert(!samples.positive([0x62,0xF1,0x51,15,31,232],0xF150,3));
assert(!samples.positive([0x62,0xF1,0x50,15,31,256],0xF150,3));
const {headUnit} = require('../kits/dzooky/tools/hu-stub');
const tick = () => new Promise(resolve=>setImmediate(resolve));
let ms = 0, fault = '', cycle, last = [], rendered = null;
const ids = [];
samples.time = () => ({wall:ms,mono:ms});
const unsupported = process.argv.includes('--unknown');
const profile = load('dde-profiles').forDde('0F1FE8');
const raw = {SOOT:1662,ASH:1851,SINCE:450680,AVERAGE:577000,REQUEST:0,MODE:0,
    LOCK:0,TEMP:8000,PRESSURE:13300,'AVG TEMP':19000,RUNTIME:8999,REMAINING:5257};
const traces = [];
// hu-stub starts a simulated vehicle signal timer with no public shutdown hook.
const interval=global.setInterval;
global.setInterval=(fn,ms)=>interval(fn,ms).unref();
let hu;
try {
    hu = headUnit(stage, {dataDir:stage, sets:{language:'ru'}, log:{
        info(){},warn(){},error(msg){traces.push(msg);}
    }});
} finally { global.setInterval=interval; }
hu.settings.values.language='ru';
hu.ui.isVisible=()=>true;
hu.ui.text=hu.ui.selected=()=>{};
hu.settings.set=(key,value)=>{hu.settings.values[key]=value;};
hu.ui.image=async (name,r)=>{rendered=r;};
const canvas = hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    const r=canvas(w,h), proto=Object.getPrototypeOf(r);
    if (!proto.recorded) {
        const text=proto.text;
        proto.recorded=true;
        proto.text=function(value){ last.push(String(value)); return text.apply(this,arguments); };
    }
    last=[];
    return r;
};
load('kit/car-equipment').check=async()=>({results:{'6WB':false,'6U3':true}});
load('regen-message').start=()=>{};
load('distance-record').create=()=>({observe(){},scale(){return 700;}});
load('kit/readonly-diag').ReadOnlyDiag=class {
    async init(){this.ready=this.available=true;}
    wake(addr){assert.strictEqual(addr,0x12);}
    async physical(addr,sid,bytes){
        ids.push([addr,sid,bytes.join('.')]);
        const did=bytes[0]*256+bytes[1];
        const reply=[0x62].concat(bytes);
        if(did===0xF150)return reply.concat(unsupported?[15,31,240]:[15,31,232]);
        const row=profile.overview.concat(profile.detail).find(r=>r[1]===did);
        const key=row[0];
        if(fault==='throw')throw Error('offline');
        if(fault==='partial'){
            if(key==='MODE'||key==='SOOT'||key==='LOCK')return [0x7F,0x22,0x22];
            if(key==='ASH')return null;
            if(key==='AVERAGE')return reply;
        }
        for(let i=row[2]-1;i>=0;i--)reply.push((raw[key]>>>(8*i))&255);
        return reply;
    }
};
async function frame(name) {
    await tick(); await hu.loopFn();
    if(process.env.DPF_PREVIEW){
        const cv = new (load('kit/canvas').Canvas)(1600,520);
        load('kit/record').play(rendered.words(),cv);
        cv.text('СТЕНД',1510,27,19,'#ffb060',{literal:true});
        fs.writeFileSync(path.join(process.env.DPF_PREVIEW,name+'.png'),cv.png());
    }
}
const seen=s=>last.some(v=>v.includes(s));
async function run(){
    const original=global.setTimeout;
    global.setTimeout=(fn,n)=>{if(n===5000){cycle=fn;return;}return original(fn,n);};
    try {
        hu.start();
        await frame(unsupported?'unsupported':'overview');
        assert.deepStrictEqual(traces,[]);
        if(unsupported){
            assert(seen('F150  0F1FF0') && seen('Нет профиля'),last.join(' '));
            assert.strictEqual(ids.length,1);
        }else{
            assert(seen('F150  0F1FE8') && seen('B57') && seen('6/6') && seen('25.36'),last.join(' '));
            ms=5000;fault='partial';cycle();
            await frame('failure');
            assert(seen('2/6')&&seen('ОТКАЗ DDE')&&seen('НЕТ ОТВЕТА')&&seen('ФОРМАТ ОТВЕТА')&&!seen('25.36'),last.join(' '));
            await hu.display.onTab(1); await frame('detail');
            assert(seen('НЕИЗВЕСТНО')&&seen('ОТКАЗ DDE')&&!seen('РАЗРЕШЕНА'),last.join(' '));
            assert(seen('ВНЕ ДИАПАЗОНА')&&!seen('-1376.7'));
            ms+=90000; await frame('expired');
            assert(seen('УСТАРЕЛО')&&!seen('02:29:59'));
            fault='throw'; await hu.display.onTab(0); await frame('offline');
            assert(seen('НЕТ ОТВЕТА')&&!seen('450.7'));
            fault=''; raw['AVG TEMP']=38367;
            await hu.display.onTab(1); await frame('detail-valid');
            assert(seen('560.0')&&seen('РАЗРЕШЕНА'));
            await hu.display.onTab(0); await frame('recovered');
            assert(seen('6/6')&&seen('25.36'));
        }
        assert(ids.length && ids.every(v=>v[0]===0x12 && v[1]===0x22));
        console.log('DPF staged G32 '+(unsupported?'unsupported F150':'B57, NRC, timeout, malformed, expiry and recovery')+' OK');
    } finally { global.setTimeout=original; }
}
run().catch(e=>{ console.error(e);process.exitCode=1; });
