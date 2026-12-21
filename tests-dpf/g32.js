'use strict';
// Run in a separate Node process after kits/dzooky/tools/build.py dpf --preview-only.
// The test uses no real diagnostic transport, notification service or user state.
const path = require('path'), assert = require('assert'), fs = require('fs');
const stage = path.resolve(process.env.DPF_STAGE || path.join(__dirname, '../dist/dpf'));
const load = name => require(path.join(stage, 'source/javascript', name));
const samples = load('readings');
const time = samples.time();
assert.strictEqual(samples.age({at:time},time),0);
assert.strictEqual(samples.age({at:time},{wall:time.wall-1,mono:time.mono}),Infinity);
assert.strictEqual(samples.age({at:time},{wall:time.wall,mono:time.mono+91000}),91000);
assert(!samples.positive([0x62,0xF1,0x51,15,31,232],0xF150,3));
assert(!samples.positive([0x62,0xF1,0x50,15,31,256],0xF150,3));
assert.strictEqual(samples.negativeCode([0x7F, 0x22, 0x31]), 0x31);
assert.strictEqual(samples.negativeCode([0x7F, 0x22]), null);
assert.strictEqual(samples.negativeCode([0x7F, 0x10, 0x31]), null);
const {headUnit} = require('../kits/dzooky/tools/hu-stub');
const tick = () => new Promise(resolve=>setImmediate(resolve));
let ms = 0, fault = '', cycle, last = [], rendered = null;
const ids = [];
samples.time = () => ({wall:ms,mono:ms});
const unsupported = process.argv.includes('--unknown');
const parked = process.argv.includes('--parked');
const b47 = process.argv.includes('--b47');
const profile = load('dde-profiles').forDde(b47 ? '0F2678' : '0F1FE8');
const raw = {SOOT:1662,ASH:1851,SINCE:450680,AVERAGE:577000,REQUEST:0,MODE:0,
    LOCK:0,TEMP:8000,PRESSURE:13300,'AVG TEMP':19000,RUNTIME:8999,REMAINING:5257};
const traces = [];
const diagnostics = [];
let temperatureNrc = 0x22;
if (parked) Object.assign(raw, {SOOT:334,ASH:313,SINCE:412500,PRESSURE:0,TEMP:5480,RUNTIME:39963,REMAINING:28300});
if (b47) raw.AVERAGE = 577;
// hu-stub starts a simulated vehicle signal timer with no public shutdown hook.
const interval=global.setInterval;
global.setInterval=(fn,ms)=>interval(fn,ms).unref();
let hu;
try {
    hu = headUnit(stage, {dataDir:stage, sets:{language:'ru'}, log:{
        info(msg){ if (parked) diagnostics.push(msg); },warn(){},error(msg){traces.push(msg);}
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
const actions={}; hu.settings.onAction=(key,fn)=>{actions[key]=fn;};
let equipment={ok:true,origin:'disk',cached:true,updatedAt:'2026-03-01T10:15:00Z',results:{'6WB':false,'6U3':true}};
load('kit/car-equipment').check=async()=>equipment;
load('kit/car-equipment').request=async()=>Object.assign({available:true,fresh:!equipment.readFailed},equipment);
let report,allowed;
load('regen-message').start=(log,read,notify,guard)=>{report=notify;allowed=guard;};
load('distance-record').create=()=>({observe(){},scale(){return 700;}});
load('kit/readonly-diag').ReadOnlyDiag=class {
    async init(){this.ready=this.available=true;}
    wake(addr){assert.strictEqual(addr,0x12);}
    async physical(addr,sid,bytes){
        ids.push([addr,sid,bytes.join('.')]);
        const did=bytes[0]*256+bytes[1];
        const reply=[0x62].concat(bytes);
        if(did===0xF150) return reply.concat(unsupported ? [15,31,240] : b47 ? [15,38,120] : [15,31,232]);
        const row=profile.overview.concat(profile.detail).find(r=>r[1]===did);
        const key=row[0];
        if(fault==='throw')throw Error('offline');
        if (parked && key === 'AVERAGE') return [0x7F, 0x22, 0x31];
        if (parked && key === 'AVG TEMP' && temperatureNrc !== null) return [0x7F, 0x22, temperatureNrc];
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
const requests = did => ids.filter(row => row[2] === ((did >> 8) + '.' + (did & 255))).length;
async function run(){
    const original=global.setTimeout;
    global.setTimeout=(fn,n)=>{if(n===5000){cycle=fn;return;}return original(fn,n);};
    try {
        hu.start();
        await frame(unsupported ? 'unsupported' : parked ? 'parked-overview' : b47 ? 'b47' : 'overview');
        assert.deepStrictEqual(traces,[]);
        assert(hu.settings.actionStatus.reloadEquipment.includes('Кэш'));
        assert(hu.settings.actionStatus.reloadEquipment.includes('2026'));
        assert.strictEqual(hu.settings.values.cluster6wbAvailable,true);
        assert.strictEqual(allowed(),false,'previous enabled defaults are not consent');
        actions.regenClusterTest();
        assert.strictEqual(allowed(),true);
        report('ready');assert(hu.settings.actionStatus.regenClusterTest.includes('не подтверждён'));
        report('panel_busy');assert.strictEqual(allowed(),false);
        equipment=Object.assign({},equipment,{readFailed:true,error:'timeout'});
        actions.reloadEquipment();await tick();
        assert.strictEqual(hu.settings.values.cluster6wbAvailable,false);
        assert(hu.settings.actionStatus.reloadEquipment.includes('сбой'));
        actions.regenClusterTest();assert.strictEqual(allowed(),false);
        equipment=Object.assign({},equipment,{cached:false,origin:'session',readFailed:false,error:null});
        actions.reloadEquipment();await tick();
        assert.strictEqual(hu.settings.values.cluster6wbAvailable,true);
        assert(hu.settings.actionStatus.reloadEquipment.includes('Прочитано'));
        const status=load('service-status'),ru=(r,e)=>r;
        assert(!status.validTime('invalid'));
        assert(!status.validTime(new Date(Date.now()+60000).toISOString()));
        assert(status.vo(ru,Object.assign({},equipment,{readFailed:true}),false).includes('Сбой'));
        assert(status.vo(ru,Object.assign({},equipment,{error:'write'}),false).includes('Сбой записи'));
        const panelPref=load('kit/app-spec.json').settings.find(s=>s.key==='regenClusterPanel');
        assert.strictEqual(panelPref.default,false);
        console.log('6U3 cache, manual failure, recovery, explicit panel preview and layer status OK');
        if(unsupported){
            assert(seen('F150  0F1FF0') && seen('Нет профиля'),last.join(' '));
            assert.strictEqual(ids.length,1);
        } else if (parked) {
            assert(seen('F150  0F1FE8') && seen('5/6') && seen('5.10') && seen('4.78') && seen('412.5'), last.join(' '));
            assert(seen('НЕТ ЗАПРОСА') && seen('ОТКАЗ DDE · NRC 31') && seen('4B2F · Опрос приостановлен'));
            assert(seen('Недоступен') && !seen('ДО СРЕДН'));
            assert.strictEqual(requests(0x4B2F), 1);
            await hu.display.onTab(1); await frame('parked-detail');
            assert(seen('НИЖНЯЯ ГРАНИЦА ШКАЛЫ') && seen('Перепад давления · нет данных') && !seen('500.0'), last.join(' '));
            assert(seen('121.4') && seen('11:06:03') && seen('РАЗРЕШЕНА'), last.join(' '));
            assert(seen('ОТКАЗ DDE · NRC 22') && seen('283000') && seen('Фактический ресурс неизвестен'), last.join(' '));
            assert(diagnostics.some(line => line.includes('AVERAGE 4B2F: NRC 7F 22 31')));
            assert(diagnostics.some(line => line.includes('PRESSURE 44EB: SCALE FLOOR (unconfirmed) 00 00')));
            // Temporary busy does not count towards refusal suppression. Raw 1 still rounds to the floor.
            raw.PRESSURE = 1;
            temperatureNrc = 0x21;
            for (let i = 0; i < 4; i++) {
                await hu.display.onTab(0); await frame('parked-overview');
                await hu.display.onTab(1); await frame('parked-pressure-rounding');
            }
            assert(seen('НИЖНЯЯ ГРАНИЦА ШКАЛЫ') && !seen('500.0'));
            assert.strictEqual(requests(0x4B4A), 5);
            // A valid reading above the floor, followed by 3 consecutive identical refusals.
            raw.PRESSURE = 2;
            raw['AVG TEMP'] = 38367;
            temperatureNrc = null;
            await hu.display.onTab(0); await tick(); await hu.display.onTab(1); await frame('parked-pressure-valid');
            assert(seen('500.1') && seen('560.0') && !seen('НИЖНЯЯ ГРАНИЦА ШКАЛЫ'), last.join(' '));
            temperatureNrc = 0x22;
            for (let i = 0; i < 4; i++) {
                await hu.display.onTab(0); await tick(); await hu.display.onTab(1); await frame('parked-paused');
            }
            assert(seen('4B4A · Опрос приостановлен') && seen('ОТКАЗ DDE · NRC 22') && !seen('560.0'));
            assert.strictEqual(requests(0x4B4A), 9);
            assert.strictEqual(requests(0x4B2F), 1);
            assert.strictEqual(requests(0x44EB), 10);
        } else if (b47) {
            assert(seen('F150  0F2678') && seen('4/4') && seen('577.0'), last.join(' '));
            await hu.display.onTab(1); await frame('b47-detail');
            assert(seen('Дополнительные параметры B47 пока не проверены'), last.join(' '));
            assert.strictEqual(ids.length, 5);
        } else {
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
            raw.SOOT=65535; raw.SINCE=4294967295; raw.REQUEST=255; raw.MODE=4294967295;
            await hu.display.onTab(1); await tick(); await hu.display.onTab(0); await frame('sentinels');
            assert(seen('2/6') && seen('ВНЕ ДИАПАЗОНА') && !seen('25.36') && !seen('НЕТ ЗАПРОСА'),last.join(' '));
        }
        assert(ids.length && ids.every(v=>v[0]===0x12 && v[1]===0x22));
        const scenario = unsupported ? 'unsupported F150' : b47 ? 'B47' : parked
            ? 'parked B57, floor rounding, refusal suppression and useful channels'
            : 'B57, NRC, timeout, malformed, expiry and recovery';
        console.log('DPF staged G32 ' + scenario + ' OK');
    } finally { global.setTimeout=original; }
}
run().catch(e=>{ console.error(e);process.exitCode=1; });
