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
    if (reader && reader.isB1) c.own=true;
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
    const replies={F150:'62F1500F21D0',6000:'6260006F',DA12:'62DA120077','413A':'62413AFF88000F0000FEFC0030',4140:'6241400012FFF60000001BFFFF'};
    const requests=[];
    reader.diag.physical=async(ecu,sid,data)=>{
        assert.strictEqual(ecu,0x18);assert.strictEqual(sid,0x22);
        const k=Buffer.from(data).toString('hex').toUpperCase();
        requests.push(k);return Buffer.from(replies[k],'hex');
    };
    const step = async keys => {
        for (const k of keys) {
            assert.strictEqual(reader.nextDue(now), k);
            await reader.read(k);
        }
    };
    const pair = ['F150','413A','4140','6000','DA12'];
    reader.refresh();
    await step(pair);
    assert(reader.isB1 && !reader.verified && !reader.supported && !reader.snapshotFile);
    assert.strictEqual(reader.nextDue(now+59999),null);
    assert.strictEqual(reader.nextDue(now+60000),'F150');
    const archive=reader.b1.archive;
    assert.strictEqual(archive.rows.length,1);
    assert.deepStrictEqual(archive.rows[0].pressure,[-120,15,0,-260,48]);
    assert.deepStrictEqual(archive.rows[0].time,[18,-10,0,27,-1]);
    assert.deepStrictEqual(Object.keys(archive.rows[0]).sort(),['at','oil','pressure','t6000','tDA12','time']);
    assert.strictEqual(archive.rows[0].oil,71);
    await frame('gszfb1');
    assert(has('-120') && has('+27') && has('График масла') && has('Замер сохранён'));
    assert(has('4 из 4') && has('71 °C') && has('Совпадают'));
    ctx.display.onTab(1,true);await frame('gszfb1-first');
    assert(has('после второго'));
    ctx.display.onTab(0,true);
    await reader.read('DA12');
    await reader.readFaults();reader.capture();reader.save();
    assert(!reader.adaptations.length && !reader.history.length);
    assert.deepStrictEqual(requests,pair);
    now+=60001;
    await frame();
    assert(has('-120') && has('71 °C') && has('устарел') && has('Предыдущий замер') && has('1 мин назад'));
    // Same profile, second automatic cycle. The UI keeps the completed pair,
    // but no saved value is copied into the in-progress cycle.
    for (const did of pair.slice(0,4)) {
        await step([did]);
        assert(!reader.b1.sample);
        await frame();
        assert(has('-120') && has('71 °C') && has('Предыдущий замер') && has('Читаем EGS'));
    }
    await step(['DA12']);await frame();
    assert(has('4 из 4') && !has('Предыдущий замер'));
    assert.strictEqual(archive.rows.length,1);
    assert.deepStrictEqual(requests,pair.concat(pair));
    now+=900000;
    await step(pair);
    assert.strictEqual(archive.rows.length,2);
    now+=1000;
    hu.handlers.BTN_SELECT();
    await step(pair);
    assert.strictEqual(archive.rows.length,2);
    await frame('gszfb1-oil');
    assert(has('71 °C') && has('Совпадают'));
    ctx.display.onTab(3,true);await frame('gszfb1-raw');
    assert(has('FF 88 00 0F') && has('00 77'));
    for (const k of ['6005','DA2E','4441','DB03']) {
        let denied=false;
        try { await reader.read(k); } catch(e) { denied=/Not an allowed/.test(e.message); }
        assert(denied);
    }
    for(const hex of ['626000','626000006F','626000FF','626000C9','6260016F','62DA126F','7F2231',''])
        assert(!b1.decode('6000',Buffer.from(hex,'hex')).ok);
    for (const raw of [0,40,100,150,165,200])
        assert.strictEqual(b1.decode('6000',[98,96,0,raw]).values[0],raw-40);
    for (const hex of ['62DA1277','62DA12007700','62DA1200FF','62DA12FFFF','6260000077','7F2231','']) {
        const bad=b1.decode('DA12',Buffer.from(hex,'hex'));
        assert(!bad.ok && !bad.values.length && bad.error);
    }
    for (const hex of ['62413A0000','62414000000000000000000000','62413A0000000000000000000000'])
        assert(!b1.decode('413A',Buffer.from(hex,'hex')).ok);
    assert(!b1.decode('DA12',[98,218,18,0,300]).ok);
    ctx.display.onTab(0,true);
    const goodTime=replies['4140'];
    replies['4140']='7F2231';
    now+=61000;
    await step(pair.slice(0,3));
    assert(!reader.b1.sample && reader.b1.error && !reader.b1.replies.DA12);
    assert.strictEqual(reader.nextDue(now+900000),null);
    await frame('gszfb1-partial');
    assert(has('NRC 31') && has('71 °C') && has('-120') && has('Предыдущий замер'));
    ctx.display.onTab(3,true);await frame();
    assert(has('NRC 31') && has('Последняя попытка') && !has('71 °C') && !has('00 77'));
    ctx.display.onTab(0,true);
    assert.strictEqual(archive.rows.length,2);
    replies['4140']=goodTime;
    reader.refresh();await step(['F150','413A']);
    now+=12001;
    assert.strictEqual(reader.nextDue(now),null);
    assert(reader.b1.error && !reader.b1.sample);
    reader.refresh();await step(['F150']);
    let deliver;
    const transport=reader.diag.physical;
    reader.diag.physical=()=>new Promise(resolve=>{deliver=resolve;});
    const pending=reader.read('413A');
    reader.setVisible(false);deliver(Buffer.from(replies['413A'],'hex'));await pending;
    assert(!reader.sgbd && !reader.b1);
    reader.diag.physical=transport;reader.setVisible(true);
    ctx.settings.set('autoRefresh',false);
    await step(['F150']);
    assert.strictEqual(reader.nextDue(now+600000),null);
    assert.strictEqual(reader.b1.archive.rows.length,2);
    assert(!reader.b1.sample);
    await frame();assert(!has('-120'));
    reader.refresh();
    replies.DA12='62DA1277';
    await step(pair);await frame('gszfb1-single');
    assert(has('Один канал') && has('71 °C') && has('-120') && has('3 из 4'));
    assert.strictEqual(reader.b1.sample.tDA12,undefined);
    assert.strictEqual(reader.b1.sample.oil,71);
    ctx.display.onTab(3,true);await frame();assert(has('Длина 1 вместо 2'));
    ctx.display.onTab(0,true);
    assert.strictEqual(reader.nextDue(now+600000),null);
    now+=1000;reader.refresh();replies[6000]='7F2231';replies.DA12='62DA120078';
    await frame();assert(has('Предыдущий замер') && has('71 °C'));
    await step(pair.slice(0,4));await frame();
    assert(has('Предыдущий замер') && has('71 °C') && !has('72 °C'));
    ctx.display.onTab(3,true);await frame();
    assert(has('Предыдущий замер') && has('71 °C') && !has('NRC 31'));
    await step(['DA12']);await frame();
    assert(has('NRC 31') && has('72 °C') && !has('71 °C') && !has('Предыдущий замер'));
    ctx.display.onTab(0,true);await frame();assert(has('72 °C') && !has('71 °C'));
    assert.strictEqual(reader.b1.sample.oil,72);
    now+=1000;reader.refresh();replies.DA12='';
    await step(pair);await frame('gszfb1-no-oil');
    assert(has('2 из 4') && has('Нет данных') && has('-120') && !has('71 °C'));
    assert.strictEqual(reader.b1.sample.oil,undefined);
    now+=1000;reader.refresh();replies[6000]='6260006F';replies.DA12='62DA120078';
    await step(pair);await frame('gszfb1-split');
    assert(has('Разница 1 °C') && has('71 °C') && has('72 °C'));
    assert(reader.b1.sample.mismatch && reader.b1.sample.oil===undefined);
    assert.strictEqual(reader.b1.archive.rows.length,6);
    ctx.settings.set('tempUnit','f');await frame();assert(has('160 °F') && has('162 °F'));
    ctx.settings.set('tempUnit','c');
    ctx.settings.set('autoRefresh',true);
    for(const delta of [4,1,-2,3,7,5,9,10]){
        now+=660000;
        const oil=74+delta;
        replies[6000]=Buffer.from([98,96,0,oil+40]).toString('hex');
        replies.DA12=Buffer.from([98,218,18,0,oil+48+(delta===5?1:0)]).toString('hex');
        const p=Buffer.from('62413AFF88000F0000FEFC0030','hex'),f=Buffer.from(goodTime,'hex');
        p.writeInt16BE(-120+delta,3);f.writeInt16BE(18+Math.round(delta/3),3);
        replies['413A']=p.toString('hex');replies['4140']=f.toString('hex');
        await step(pair);
    }
    assert.strictEqual(reader.b1.archive.rows.length,14);
    ctx.display.onTab(1,true);await frame('gszfb1-graphs');
    assert(has('Муфта A') && has('+10') && has('+3'));
    hu.handlers.BTN_SELECT();await frame();
    assert(has('Муфта B') && has('+15'));
    for(let i=0;i<4;i++)hu.handlers.BTN_SELECT();
    await frame('gszfb1-oil-graphs');
    // Panel titles live on cached layers, the changing readings are drawn by the main canvas.
    assert(has('Масло АКПП') && has('Жёлтые точки') && labels.filter(s=>s==='84 °C').length>=2);
    ctx.settings.set('tempUnit','f');await frame();assert(has('183 °F'));
    ctx.settings.set('tempUnit','c');
    hu.handlers.BTN_SELECT();await frame();assert(has('Муфта A'));
    ctx.display.onTab(2,true);await frame('gszfb1-history');
    assert(has('1–6 из 14') && has('-110  /  +21') && has('79 / 80'));
    hu.handlers.BTN_SELECT();await frame();assert(has('7–12 из 14'));
    ctx.display.onTab(0,true);
    now+=61000;
    replies.F150='62F1500F21D000';await step(['F150']);
    assert(!reader.b1.sample && reader.b1.error && reader.nextDue(now)===null);
    await frame();assert(!reader.b1.display && !has('Предыдущий замер') && has('Нет корректного ответа F150'));
    reader.refresh();replies.F150='62F1500F2FF0';await step(['F150']);
    assert(!reader.b1 && reader.nextDue(now)===null);
    // A generation change or loss of the link during the second reply cannot persist a partial pair.
    replies.F150='62F1500F21D0';
    for (const reason of ['hidden','demo','offline','auto']) {
        reader.refresh();await step(['F150','413A']);
        reader.diag.physical=(ecu,sid,data,ms,accept,opts)=>new Promise(resolve=>{
            deliver=()=>{if(reason!=='offline')assert(!opts.current());resolve(Buffer.from(goodTime,'hex'));};
        });
        const second=reader.read('4140');
        if(reason==='hidden')reader.setVisible(false);
        if(reason==='demo')ctx.settings.set('simulation','on');
        if(reason==='offline')reader.diag.available=false;
        if(reason==='auto')ctx.settings.set('autoRefresh',false);
        deliver();await second;
        assert(!reader.b1 || !reader.b1.sample);
        reader.setVisible(false);reader.setVisible(true);reader.diag.available=true;
        ctx.settings.set('simulation','off');ctx.settings.set('autoRefresh',true);
        reader.diag.physical=transport;
    }
    const {Archive,LIMIT}=load('b1-history');
    const file=archive.file,good=fs.readFileSync(file,'utf8');
    assert(!/raw|VIN/.test(good));
    const a=new Archive(dataDir);
    assert.strictEqual(a.rows.length,14);
    assert.strictEqual(a.rows[5].mismatch,true);
    assert.strictEqual(a.rows[13].oil,84);
    const row=(at,v)=>({at,pressure:[v,2,3,4,5],time:[9,10,11,12,13]});
    a.append(row(1,111));assert.strictEqual(a.rows.length,14);
    for(let i=0;i<LIMIT+1;i++)a.append(row(now+i,i));
    const persisted=new Archive(dataDir);
    assert.strictEqual(persisted.rows.length,LIMIT);
    assert.strictEqual(persisted.rows[0].pressure[0],1);
    for(const bad of ['{',good.replace('0F21D0','0F25D0'),good.replace('-120','-99999'),
        good.replace('"oil":71','"oil":72'),good.replace('"t6000":71','"t6000":null'),
        good.replace('"mismatch":true','"mismatch":false'),' '.repeat(65537)]){
        fs.writeFileSync(file,bad);
        const invalid=new Archive(dataDir);
        assert(invalid.blocked && !invalid.rows.length);
        invalid.append(row(now,0));assert.strictEqual(fs.readFileSync(file,'utf8'),bad);
    }
    const fail=new Archive(path.join(dataDir,'not-created'));
    fail.append(row(now,0));assert(!fail.rows.length && /Не удалось/.test(fail.note));
    const legacy=row(now-30000,10);
    fs.writeFileSync(file,JSON.stringify({format:1,sgbd:'0F21D0',rows:[legacy]}));
    const upgraded=new Archive(dataDir);
    assert.deepStrictEqual(upgraded.rows,[legacy]);
    const Cycle=load('b1-history').Cycle;
    const cycle=new Cycle(upgraded,now,'auto');
    for (const k of pair.slice(1,4))cycle.accept(k,Buffer.from(replies[k],'hex'),now,true);
    assert.strictEqual(upgraded.rows.length,1);
    cycle.accept('DA12',Buffer.from(replies.DA12,'hex'),now+12001,true);
    assert.strictEqual(cycle.sample.oil,84);
    assert.strictEqual(cycle.sample.tDA12,undefined);
    assert.strictEqual(cycle.due(now+60000,true),'F150');
    assert.deepStrictEqual(new Archive(dataDir).rows,[legacy,cycle.sample]);
    const changed=new Cycle(upgraded,now+20000,'auto');
    for(const k of pair.slice(1,4))changed.accept(k,Buffer.from(replies[k],'hex'),now+20000,true);
    changed.accept('DA12',Buffer.from(replies.DA12,'hex'),now+20001,false);
    assert(!changed.sample && upgraded.rows.length===2);
    const zero=new Cycle(upgraded,now+30000,'auto');
    for (const k of pair.slice(1,3))zero.accept(k,Buffer.from(replies[k],'hex'),now+30000,true);
    zero.accept('6000',null,now+30000,true);
    zero.accept('DA12',[98,218,18,0,48],now+30000,true);
    assert.strictEqual(new Archive(dataDir).rows[2].oil,0);
    console.log('GSZFB1: auto oil 6000 + DA12, °C/°F, split readings, missing channels, late replies, old archive, signed pairs, cancellation, restart, limit, graphs and paging passed.');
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
