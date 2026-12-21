'use strict';
// Run separately per app. Exercise the built UI and kit's real signal decoding, with no network or car.
const fs = require('fs'), path = require('path'), assert = require('assert');
process.env.MGU_RENDERER = 'software';
const id = process.argv[2];
assert(['zf8hp','brake_test'].includes(id));
const stage = path.resolve(__dirname, '../dist', id);
const load = name => require(path.join(stage, 'source/javascript', name));
const { headUnit } = require('../kit/tools/hu-stub');
const events = {}, labels = [];
let image, reader, car, now = Date.now();
Date.now = () => now;
const dataDir = fs.mkdtempSync(path.join(stage, 'vehicle-test-'));
const hu = headUnit(stage, {fresh:true, dataDir, sets:{demo:'auto', variants:'any'}, image:(n,c)=>{image=c;}});
const ctx = hu.ctx;
assert.strictEqual(ctx.settings.get('simulation'),'off');
ctx.signals = {watch:async(i,n,map)=>{ Object.assign(events,map); return {available:false}; }};
hu.ui.isVisible = () => true;
const canvas = ctx.canvas;
ctx.canvas = (w,h) => {
    labels.length = 0;
    const c = canvas(w,h), text = c.text.bind(c);
    if (reader && reader.comparing) c.own=true;
    c.text = (s,...args) => { labels.push(String(s)); return text(s,...args); };
    return c;
};
const has = s => labels.some(v=>v.includes(s));
async function frame(name) {
    await hu.loopFn();
    assert(image && labels.length);
    if (name && process.env.G32_PREVIEW) {
        image.text('СТЕНД', 1000, 25, 18, '#ffc177');
        fs.writeFileSync(path.join(process.env.G32_PREVIEW, id+'-'+name+'.png'),image.png());
    }
}
async function gearbox() {
    const Reader = load('reader');
    Reader.prototype.init = async function() { reader=this; this.diag={available:false,p:{}}; };
    hu.start(); await Promise.resolve();
    now += 6500;
    await frame('absent');
    assert(has('недоступна') && !has('Демо'));
    hu.settings.values.demo='on';
    reader.diag.available=true;
    reader.identify('0F2FF0');
    await frame('unsupported');
    assert(has('Нет проверенной схемы') && has('0F2FF0'));
    // Independent GSZFB1 fixtures. Exercise F150, the scheduler, decoder and both UI tabs.
    const b1 = load('kit/gszfb1');
    const replies={F150:'62F1500F21D0',DA12:'62DA120077','413A':'62413AFF88000F0000FEFC0030',4140:'6241400012FFF60000001BFFFF'};
    const requests=[];
    reader.diag.physical=async(ecu,sid,data)=>{
        assert.strictEqual(ecu,0x18);assert.strictEqual(sid,0x22);
        const k=Buffer.from(data).toString('hex').toUpperCase();
        requests.push(k);return Buffer.from(replies[k],'hex');
    };
    reader.refresh();
    for (const k of ['F150','DA12','413A','4140']) {
        assert.strictEqual(reader.nextDue(now),k);
        await reader.read(k);
    }
    assert(reader.comparing && !reader.verified && !reader.supported && !reader.snapshotFile);
    assert.strictEqual(reader.nextDue(now+90000),null);
    assert.deepStrictEqual(reader.records['413A'].values,[-120,15,0,-260,48]);
    assert.deepStrictEqual(reader.records['4140'].values,[18,-10,0,27,-1]);
    assert.deepStrictEqual(reader.records.DA12.values,[71]);
    await frame('gszfb1');
    assert(has('71 °C') && has('-120') && has('+27') && has('Повторить чтение') && !has('Нет проверенной'));
    ctx.display.onTab(1,true);await frame('gszfb1-raw');
    assert(has('FF 88 00 0F') && has('00 77'));
    await reader.readFaults();reader.capture();reader.save();
    assert(!reader.adaptations.length && !reader.history.length);
    assert.deepStrictEqual(requests,['F150','DA12','413A','4140']);
    for (const k of ['6000','DA2E','4441','DB03']) {
        let denied=false;
        try { await reader.read(k); } catch(e) { denied=/Not an allowed/.test(e.message); }
        assert(denied);
    }
    for (const hex of ['62DA1277','62DA12007700','62DA1200FF','62DA12FFFF','6260000077','7F2231','']) {
        const bad=b1.decode('DA12',Buffer.from(hex,'hex'));
        assert(!bad.ok && !bad.values.length && bad.error);
    }
    for (const hex of ['62413A0000','62414000000000000000000000','62413A0000000000000000000000'])
        assert(!b1.decode('413A',Buffer.from(hex,'hex')).ok);
    assert(!b1.decode('DA12',[98,218,18,0,300]).ok);
    ctx.display.onTab(0,true);
    reader.refresh();assert(!reader.comparing && !reader.records.DA12);
    replies.DA12='62DA1277';replies['4140']='7F2231';
    for(const k of ['F150','DA12','413A','4140'])await reader.read(k);
    await frame('gszfb1-partial');
    assert(has('Длина 1 вместо 2') && has('NRC 31') && !has('71 °C'));
    let deliver;
    reader.diag.physical=()=>new Promise(resolve=>{deliver=resolve;});
    const pending=reader.read('413A');
    reader.setVisible(false);deliver(Buffer.from(replies['413A'],'hex'));await pending;
    assert(!reader.sgbd && !reader.records['413A']);
    reader.setVisible(true);
    console.log('GSZFB1: one-shot DID list, BE signed data, partial replies, isolation, navigation and cancellation passed.');
    reader.identify('0F25D0');
    reader.records=JSON.parse(JSON.stringify(load('demo').records));
    Object.keys(reader.records).forEach(d=>{reader.records[d].at=now;});
    reader.lastGood=now;
    reader.capture();
    assert.strictEqual(reader.adaptations.length,1);
    const views=['overview','clutches',null,null,null,null,null,'archive'];
    for(let i=0;i<views.length;i++) {
        ctx.display.onTab(i,true);
        await frame(views[i]);
        if(i===7) assert(has('-70 / +12') && has('+45 / +6'));
    }
    ctx.display.onTab(5);
    hu.handlers.BTN_SELECT();
    reader.diag.physical=async()=>[0x59,2,255];
    await reader.readFaults();
    await frame();
    assert(has('EGS не вернул'));
    now+=46000;
    await frame();
    assert(has('устарели') && !has('EGS не вернул'));
    reader.diag.physical=async()=>null;
    await reader.readFaults(); await frame('dtc');
    assert(has(reader.faultError) && !has('EGS не вернул'));
    now+=65000;
    ctx.display.onTab(1);
    await frame('stale');
    assert(!has('-70') && !has('-125'));
    ctx.settings.set('simulation','on');
    await frame();
    assert(has('Демо') && !reader.sgbd);
    ctx.settings.set('simulation','off');
    await frame();
    assert(!has('Демо') && !reader.sgbd);
    console.log('EGS staged: all 8 pages, unsupported schema, DTC expiry/failure, archive, stale data and source changes passed.');
}
async function brakes() {
    const Car=load('kit/car');
    Car.prototype._rates=function(){car=this;};
    hu.start(); await Promise.resolve();
    now+=6500;
    assert(!car._wantDemo());
    hu.settings.values.demo='on';
    assert(!car._wantDemo());
    await frame('absent');
    assert(has('Нет свежих сигналов') && has('395×36') && has('370×24'));
    const speed=v=>events.statusCarSpeed2({speedVehicleCentreOfGravity:Math.round(v*64)});
    const accel=g=>events.statusLongitudinalAccelerationMassCenter({longitudinalAccelerationCentreOfGravity:Math.round((65+9.80665*g)/0.002)});
    const sample=(v,g)=>{now+=100; accel(g); speed(v);};
    for (const lost of ['speed','accel']) {
        sample(105,0); sample(101,-1); sample(98,-1);
        await frame('active');
        for(let i=1;i<=8;i++) {
            now+=100;
            if(lost==='speed') accel(-1); else speed(98-3*i);
        }
        await frame('gap');
        assert(has('Пропуск данных'), 'missing '+lost+' '+labels.join(' / '));
        sample(0,0);
        assert(!fs.existsSync(path.join(dataDir,'brake_runs.json')));
        now+=4000;
    }
    sample(105,0);
    for(let i=0;i<=30;i++) sample(Math.max(0,101-i*3.53),-1);
    await frame('result');
    const stored=JSON.parse(fs.readFileSync(path.join(dataDir,'brake_runs.json'),'utf8'));
    assert.strictEqual(stored.runs.length,1);
    const distance=stored.runs[0].result['100-0'].m;
    assert(distance>39 && distance<40);
    ctx.display.onTab(1);
    await frame('log');
    assert(has(distance.toFixed(1)));
    console.log('Brakes staged: both pages, migration, Vehicle2/CDS2 separate dropouts, 1 g stop '+distance.toFixed(2)+' m passed.');
}
(id==='zf8hp'?gearbox():brakes()).then(()=>process.exit(0)).catch(e=>{console.error(e,labels.slice(-20));process.exit(1);});
