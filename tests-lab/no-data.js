'use strict';
// Run the staged UI with no catalogue, no vehicle services and no readings.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {headUnit}=require('../kit/tools/hu-stub');
process.env.MGU_RENDERER='software';
const stage=path.resolve(__dirname,'../dist/g32_lab'),js=path.join(stage,'source/javascript');
for(const f of ['car.js','sim.js'])assert(!fs.existsSync(path.join(js,'kit',f)));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-lab-empty-'));
let capture;
const hu=headUnit(stage,{fresh:true,dataDir:dir,image(name,image){
    if(capture==='lab-gszfb1')image.text('СТЕНД',1100,25,18,'#ffc177');
    if(capture&&process.argv[2])fs.writeFileSync(path.join(process.argv[2],capture+'.png'),image.png());
    capture=null;
}});
hu.ui.isVisible=hu.ui.hasFocus=()=>true;
let cv,labels,t=1000,queries=0;
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    cv=canvas(w,h);
    const output=cv.text.bind(cv);
    cv.text=(v,...rest)=>{labels.push(String(v));return output(v,...rest);};
    return cv;
};
const catalog=require(path.join(js,'catalog')),load=catalog.load;
catalog.load=(signals,fn)=>load(signals,fn,{stat(file,cb){
    queries++;cb({code:'ENOENT'});
}});
require(path.join(js,'experiment')).now=()=>t;
hu.ctx.signals={loadConfig(){throw Error('unavailable');},watch(){throw Error('offline');}};
const trips=hu.ctx.background=require(path.join(js,'recorder')).create(hu.ctx,()=>t);
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const hit=id=>cv.targets.find(r=>r.key===id);
const shows=str=>assert(labels.some(x=>x.includes(str)),str+' missing in '+labels.join(' | '));
async function draw(dt){
    t+=dt||20;labels=[];await settle();await hu.loopFn();await settle();
    assert(labels.length);
    assert.strictEqual(new Set(cv.targets.map(r=>r.key)).size,cv.targets.length);
    assert(!labels.some(x=>/демо|undefined|NaN|моделир/i.test(x)));
}
async function press(id){
    if(hu.handlers[id])hu.handlers[id]();
    else {assert(hit(id),'Missing '+id+' among '+cv.targets.map(r=>r.key));hit(id).run();}
    await draw();
}
async function test(){
    require(path.join(js,'health-diag')).create=(ctx,usable,finish)=>({
        start(plan){
            assert(plan.compareB1 && usable());
            finish({egs:'compare',b1:{oil:71},values:{}});
            return true;
        },cancel(){}
    });
    await trips.ready;hu.start();capture='record';await draw();shows('Начать сбор данных');
    capture='health-empty';await press('BTN_HEALTH');shows('Двигатель');
    await press('section-dpf');shows('Сажевый фильтр');assert(!hit('measure')&&!hit('metric-soot'));
    await press('record');assert(!trips.running());
    await press('BTN_SUITE');for(let i=0;i<15;i++)await settle();
    capture='suite-overview';await draw(3000);shows('0 из 36');shows('Выключен');
    capture='suite-tools';await press('tool');shows('Comfort');shows('Нет файла');
    await press('next');await press('next');await press('next');shows('G32 Maps Engine');assert(!hit('next'));
    await press('prev');capture='suite-apps';await press('app');shows('Ошибки');
    await press('updates');shows('Пока нечего сравнивать');
    await press('reload');await press('overview');await press('trips');assert(!trips.running());
    capture='catalog';await press('BTN_CATALOG');shows('Прочитать каталог заново');assert(!hit('row0'));
    await press('refresh');assert.strictEqual(queries,2);assert(!hit('row0'));
    await press('BTN_TRIPS');capture='stats';await press('sub1');shows('Нет данных для расчёта');
    assert(!labels.some(x=>x.includes('км/ч')));
    capture='map';await press('speed');shows('Нет данных');shows('пока не подтверждён');
    assert(!labels.includes('statusCarSpeed2'));await press('record');
    capture='events';await press('sub3');shows('Пока нет изменений');await press('knob');shows('iDrive');
    await press('record');await press('mode24');await press('enable');
    shows('Ждём данные');shows('Включить опрос в поездке');
    capture='lab-background';await press('automatic');shows('Отключить опрос в поездке');
    assert(trips.background().automatic);
    capture='lab-paused';await press('external');shows('Снять паузу Lab');
    assert(trips.recording()&&trips.background().external);
    await press('external');await press('automatic');assert(!trips.background().automatic);
    // The existing controller owns its poller. Inject a transient check through
    // the same health status path and verify it never appears as an archived value.
    assert(trips.diagnostic({egs:'manual',values:{}}));
    await press('BTN_HEALTH');await press('section-gear');
    shows('GSZFB1');shows('Вручную');assert(!hit('metric-atfEgs'));
    capture='lab-gszfb1';await press('measure');
    shows('71 °C');shows('Для сверки');assert(!hit('metric-atfEgs'));
    assert(!trips.health().recent.atfEgs);
    await press('section-dpf');await press('section-gear');
    assert(!labels.includes('71 °C'));
    await press('BTN_TRIPS');await press('sub0');
    await press('rejoin');await trips.settled();
    assert(!hit('rejoin'));await draw(11000);assert(hit('rejoin'));
    await press('sub1');await press('speed');shows('Нет подписки');await press('openCatalog');
    assert.strictEqual(queries,3);await press('BTN_TRIPS');await press('sub0');await press('disable');
    await trips.settled();assert.strictEqual(trips.snapshot().all.length,0);
    await press('sub2');await press('after');await press('heat');shows('Запросить уровни');
    await press('rear');await press('start');shows('Сзади слева');assert(!hit('mark'));
    await press('reconnect');await draw(4000);assert(!hit('mark'));await press('stop');
    shows('Пустой опыт не сохранён');await press('again');await press('stop');
    capture='journal';await press('BTN_RECORDS');shows('Пока нет записей');capture='buttons';await press('new');assert(hit('start'));
    const summary=require('./report').report(dir);
    assert(summary.includes('Нет записей для анализа')&&!summary.includes('Техническая карта'));
    assert(!fs.readdirSync(dir).some(f=>/^lab-drive-|^g32-lab-v1/.test(f)));
    console.log('OK: no readings, no catalogue, retry, navigation, no empty trips or experiments.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
