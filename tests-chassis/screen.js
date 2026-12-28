'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {headUnit}=require('../kit/tools/hu-stub');
const stage=path.resolve('dist/g32_chassis'), dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-view-'));
const js=path.join(stage,'source/javascript'),{compare}=require(path.join(js,'history'));
const {draw:drawPage,tabs}=require(path.join(js,'view'));
const {Canvas}=require(path.join(js,'kit/canvas')),G=require(path.join(js,'kit/gauges'));
const a={speed:0,at:1,height:[0,1,2,3]},b={speed:0,at:900001,height:[1,2,3,4]};
assert.strictEqual(compare([a,b]).length,2);
for(const bad of [{speed:null},{speed:0.1},{at:899999},{height:[0,0,null,0]}])
    assert(!compare([a,Object.assign({},b,bad)]).length);
let current, labels=[], frames=0, capture='', own=false;
process.env.MGU_RENDERER='software';
const hu=headUnit(stage,{fresh:true,dataDir:dir,image:(k,cv)=>{
    frames++;
    if(process.argv[2] && capture) fs.writeFileSync(path.join(process.argv[2],capture+'.png'),cv.png());
}});
const original=hu.ctx.canvas;
const hooked=new WeakSet();
hu.ctx.canvas=(w,h)=>{
    current=original(w,h);
    current.own=own;
    if(hooked.has(current)) return current;
    hooked.add(current);
    const fn=current.text.bind(current);
    current.text=(s,...args)=>{labels.push(String(s));return fn(s,...args);};
    return current;
};
hu.ui.isVisible=()=>true;
const draw=async(name,want)=>{
    capture=name;labels=[];await hu.loopFn();
    const text=labels.join(' ');
    assert(!/NaN|undefined|Infinity/.test(text),text);
    assert(text.includes(want),text);
    assert.strictEqual(new Set(current.targets.map(t=>t.key)).size,current.targets.length);
};
const hit=k=>{const target=current.targets.find(t=>t.key===k);assert(target,k);target.run();};
function offroad(){
    const theme=hu.ctx.theme(), header=new Canvas(1920,720);
    const live={speed:0,wheels:[0,0.01,null,-319.99],wheelQuality:[97,100,34,90],height:[null,-3,19,0],
        dscMode:'Помощь при старте',ascState:'Недоступна',fdrState:'Допуск выше',wheelHz:4.83};
    let first;
    for(const s of [live,{reason:'Ждём зажигание'},{speed:320,dscMode:'DSC OFF',errors:{DBE4:'Длина ответа'}}]){
        const cv=new Canvas(1600,520), texts=[];
        cv.chrome={};
        const original=cv.text.bind(cv);
        cv.text=(str,x,y,size,color,o)=>{
            const w=original(str,x,y,size,color,o), left=x-(o.align==='center'?w/2:o.align==='right'?w:0);
            assert(left>=16 && left+w<=1584 && y>54 && y<508,str);
            if(x>=1048) assert(left>=1078 && left+w<=1554,str);
            if(x===217 || x===831) assert(w<=292,str);
            texts.push(str);return w;
        };
        drawPage(cv,theme,s,{page:6,offroadStatus:'Записей  1200'});
        const frame=cv.chrome.tabs;
        assert.strictEqual(frame.sel,6);
        G.header(header,theme,84,0,1256,80,'Шасси',frame.tabs.concat('Settings'),6,frame.badges,true,true);
        assert.deepStrictEqual(header.tabRects.map(r=>r.i),[0,1,2,3,4,5,6,7]);
        if(first) assert.deepStrictEqual(header.tabRects,first);
        first=header.tabRects;
        if(s===live){
            assert(texts.includes('4,8 Гц'));
            for(const item of ['Слабый сигнал','0,00 км/ч','0,01 км/ч','-319,99 км/ч','—',s.dscMode])
                assert(texts.includes(item),item);
            assert.strictEqual(texts.filter(l=>l.endsWith('км/ч')).length,3);
        } else {
            assert(!texts.some(l=>l.endsWith('км/ч') || /Демо|TRACTION|ADB-X/i.test(l)));
            if(s.errors) assert(texts.includes('Длина ответа'));
        }
    }
}
async function run(){
    hu.start(); await new Promise(resolve=>setImmediate(resolve));
    assert.strictEqual(hu.settings.get('simulation'),'off');
    assert.strictEqual(tabs[6],'Бездорожье');
    offroad();
    for(let i=0;i<tabs.length;i++) {
        await draw('offline-'+i,'Ждём зажигание');
        assert(!labels.some(s=>/Демо|DEMO|бар$|°C$|Достоверно|кодов нет/i.test(s)));
        hu.handlers.BTN_PAGE();
    }
    hu.settings.set('simulation','on');
    own=true;
    for(let i=0;i<tabs.length;i++){
        hu.display.onTab(i);
        await draw('main_gfx-'+i,'Демо');
        if(i===3) {
            hit('p3350');await draw('summary','Общая история');
            hit('p316');await draw('summary-fast','Быстрый режим');
            assert(labels.includes('до 220 мс'));
            hit('p316');await draw('summary-wheels','Максимальный разброс');
            hit('p3328');await draw('return-to-ride','Быстрый режим');
            hit('p3647');await draw('fast','Задержка HSR');
            assert(labels.includes('HSR за 12 с') && labels.includes('10,00 Гц'));
            assert(labels.some(l=>l.includes('Пик')) && labels.some(l=>l.includes('Цель')));
            hit('p316');await draw('fast-hold','Продолжить');
            hu.settings.set('history',false);await draw('still-paused','Продолжить');
            hu.settings.set('history',true);await draw('history-back','Продолжить');
            hit('p316');await draw('resumed','Пауза');
            assert(!labels.includes('10,00 Гц'));
            hit('p3346');await draw('fast-new','Новый замер');
            hit('p3666');await draw('steer-back','Быстрый режим');
        }
        if(i===4) {
            hit('p4344');await draw('earlier','Показатель');
            hit('p4594');await draw('latest','Показатель');
            for(const title of ['Задняя ось','Давление','Температура','Высота до и после']) {
                hit('p416');await draw('graph-'+title.split(' ')[0],title);
            }
            for(const title of ['Переднее левое','Переднее правое','Заднее левое','Заднее правое']) {
                hit('p416');await draw('damper-'+title,title+'  ·  клапан 1');
                assert(labels.includes('Факт') && labels.includes('Цель'));
            }
            hit('p4344');await draw('damper-older','Скорость в конце');
            hit('p416');await draw('height-return','Высота');
            for(let j=0;j<4;j++) {hit('p416');await draw('', 'Показатель');}
        }
        if(i===5) assert(!current.targets.some(x=>x.key==='p516'));
        if(i===6) {
            assert(labels.includes('TRACTION') && labels.includes('Только демонстрация'));
            assert.strictEqual(labels.filter(l=>/^Высота  /.test(l)).length,4);
            assert.strictEqual(current.targets.length,0);
            hu.handlers.BTN_PAGE();
            await draw('overview-return','Давление системы');
        }
    }
    hu.settings.set('simulation','off');hu.display.onTab(4);await draw('history-empty','Пока нет');
    assert(!fs.existsSync(path.join(dir,'chassis.json')));
    assert(!fs.existsSync(path.join(dir,'dampers.json')));
    assert(!fs.existsSync(path.join(dir,'offroad.json')));
    hu.handlers.BTN_SELECT();await draw('damper-empty','Нет измерений');
    hu.settings.set('history',false);hu.display.onTab(2);await draw('disabled','Запись выключена');
    hu.display.onTab(3);hu.handlers.BTN_SELECT();await draw('fast-empty','Ждём зажигание');
    hu.handlers.BTN_ACTION();await draw('fast-paused','Пауза');
    hu.handlers.BTN_SELECT();await draw('fast-exit','Угол шестерни рейки');
    assert(!fs.existsSync(path.join(dir,'steering.json')));
    hu.handlers.BTN_ACTION();await draw('summary-empty','Нет сохранённых замеров');
    hu.handlers.BTN_SELECT();await draw('summary-empty-fast','Быстрый режим');
    hu.handlers.BTN_ACTION();await draw('summary-back','Угол шестерни рейки');
    assert(frames>=19);console.log('PASS '+frames+' frames, seven tabs, offroad + ID7 header, fast graphs, default offline, tabs and touch, graphs, gaps, no demo persistence');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
