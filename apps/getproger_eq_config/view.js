'use strict';
const G = require('./kit/gauges');
const M = require('./profile-model');
const Tabs = require('./tabs');
const blue='#6ac6ff', ink='#f2f6fb', dim='#9dadc3', amber='#ffc36d', mint='#68e1bb';
const TOP=164, BOTTOM=346, MID=255, STEP=9.1;
const title={Profiles:'Эквалайзер',Scene:'Сцена',Surround:'Объёмный звук',Settings:'Вид панели'};
const labels={bass:'Бас',treble:'ВЧ',balance:'Баланс',fader:'Перед / зад',surroundLevel:'Уровень'};
M.eqIds.forEach((id,i)=>{const n=M.frequencies[i];labels[id]=n<1000?n+' Гц':(n/1000)+' кГц';});
const tickAt=(y)=>M.tick((MID-y)/STEP);
const levelAt=(x)=>Math.max(-2,Math.min(2,Math.round((x-768)/160)));
const value=(s,id)=>id in s.draft?s.draft[id]:s.ticks[id];
const sign=(n)=>n>0?'+'+n:String(n);
function draw(r,t,s,a) {
    const targets=[],tabs=Tabs.entries(s.audioType);
    const text=(str,x,y,size,color,align)=>r.text(String(str),x,y,size,color||ink,{font:'label',literal:true,align:align||'left'});
    const center=(str,x,y,size,color)=>text(str,x,y,size,color,'center');
    const box=(x,y,w,h,c)=>r.roundRect(x,y,w,h,10,c);
    const hit=(key,x,y,w,h,run,slider)=>targets.push({key,x,y,w,h,run,slider,r:9});
    function button(key,label,x,y,w,enabled,fn,primary) {
        box(x,y,w,54,!enabled?'#162131':primary?'#24648e':'#223850');
        if(key==='minus'||key==='plus') {
            const cx=x+w/2,cy=y+27,c=enabled?ink:'#8191a6';
            r.line(cx-11,cy,cx+11,cy,3,c);
            if(key==='plus')r.line(cx,cy-11,cx,cy+11,3,c);
        } else center(label,x+w/2,y+36,23,enabled?ink:'#8191a6');
        if(enabled)hit(key,x,y,w,54,fn);
    }
    const count=Object.keys(s.ticks).length, pending=Object.keys(s.draft).length;
    const field=(id)=>id in s.ticks, enabled=s.enabled;
    const profile=s.tab==='Profiles', scene=s.tab==='Scene', surround=s.tab==='Surround';
    const draft=(id)=>id in s.draft;
    const empty=(x)=>center(s.reading?'Запрос данных BMW':'Нет доступных регуляторов',x,254,30,dim);
    r.clear('#070f1c');
    r.gradientRect(0,40,1600,480,[[0,'#101f33'],[1,'#070e19']]);
    function slider(id,x) {
        const c=draft(id)?amber:blue;
        if(s.editing===id)box(x-48,123,96,274,'#1d334c');
        center(labels[id],x,147,21,ink);
        r.roundRect(x-7,TOP,14,BOTTOM-TOP,6,'#354962');
        for(let i=-10;i<=10;i+=2){
            const y=MID-i*STEP;
            r.line(x-25,y,x-13,y,1.5,i===0?ink:'#637996');
            r.line(x+13,y,x+25,y,1.5,i===0?ink:'#637996');
        }
        const y=MID-value(s,id)*STEP;
        r.fillRect(x-7,Math.min(y,MID),14,Math.max(1,Math.abs(y-MID)),c);
        if(draft(id))r.circle(x+32,MID-s.ticks[id]*STEP,5,mint);
        r.roundRect(x-25,y-7,50,14,5,c);
        center(sign(value(s,id)),x,384,26,c);
        if(enabled)hit('slider-'+id,x-45,124,90,272,()=>a.select(id),id);
    }
    if(profile) {
        box(27,56,356,350,'#101c2c');
        text('Профили',51,94,27,ink);
        const first=Math.min(s.names.length-6,Math.floor(s.profileScroll/50));
        text((first+1)+'–'+(first+6)+' из '+s.names.length,355,92,19,dim,'right');
        const ids=M.controls.filter(field);
        s.names.slice(first,first+6).forEach((name,j)=>{
            const i=first+j,y=108+48*j,on=s.selected===name,live=s.active===name;
            if(on||live)box(40,y,310,45,on?'#433322':'#143737');
            text(name.replace('Custom ','Свой '),55,y+31,23,on?amber:live?mint:dim);
            if(live)r.circle(319,y+23,6,mint);
            if(enabled&&ids.length&&s.profiles)hit('profile-'+i,40,y,310,45,()=>a.profile(name));
        });
        const top=110+s.profileScroll/((s.names.length-6)*50)*159;
        r.roundRect(364,110,4,284,2,'#30445b');r.roundRect(364,top,4,125,2,blue);
        r.scroll={y:108,bar:{x:364,y:top,w:4,h:125}};
        const heading=s.selected?'Черновик · '+s.selected.replace('Custom ','Свой '):
            pending?'Черновик эквалайзера':s.active?'BMW · '+s.active.replace('Custom ','Свой '):'Показания BMW';
        text(heading,430,94,29,pending?amber:ink);
        text('Регуляторы   '+ids.length+' / 9',1150,93,22,dim,'right');
        button('reset-profile','Сброс профиля',1274,56,288,enabled&&!!(s.selected||s.active)&&s.profiles,a.resetProfile);
        if(!ids.length)empty(980);
        const gap=Math.min(217,1024/Math.max(1,ids.length-1));
        ids.forEach((id,i)=>slider(id,996+gap*(i-(ids.length-1)/2)));
    } else if(scene) {
        text('Положение звуковой сцены',49,93,30,ink);
        const ids=['balance','fader'].filter(field);
        button('reset-scene','По центру',1310,56,252,enabled&&ids.length,a.resetScene);
        if(!ids.length)empty(800);
        else {
            ids.forEach((id,i)=>slider(id,180+i*280));
            if(ids.length===2) {
                box(780,115,522,251,'#14283d');
                for(const x of [839,1141])for(const y of [136,278])box(x,y,102,65,'#243d56');
                r.line(1041,121,1041,358,1,dim);r.line(798,240,1283,240,1,dim);
                center('Перед',1041,97,22,dim);center('Зад',1041,397,22,dim);
                center('Л',740,248,23,dim);center('П',1343,248,23,dim);
                r.circle(1041+s.ticks.balance*21,240-s.ticks.fader*10,13,mint);
                if(pending)r.circle(1041+value(s,'balance')*21,240-value(s,'fader')*10,9,amber);
            } else center('Вторая ось недоступна',1030,245,27,dim);
        }
    } else if(surround) {
        text('Объёмный звук',49,93,30,ink);
        if(!field('surround')&&!field('surroundLevel'))empty(800);
        if(field('surround')){
            text('BMW · '+(s.ticks.surround?'включён':'выключен'),445,160,27,mint);
            button('surround',value(s,'surround')?'Выключить':'Включить',828,121,260,enabled,a.toggleSurround);
            if(draft('surround'))text('Черновик · '+(value(s,'surround')?'вкл.':'выкл.'),1120,157,23,amber);
        }
        if(field('surroundLevel')){
            const id='surroundLevel';
            text('Уровень',446,246,24,ink);
            r.roundRect(448,290,640,10,5,'#435c77');
            for(let i=-2;i<=2;i++)center(sign(i),768+i*160,351,22,dim);
            r.circle(768+s.ticks[id]*160,295,15,mint);
            if(draft(id))r.circle(768+value(s,id)*160,295,11,amber);
            if(enabled)hit('slider-'+id,413,259,710,112,()=>a.select(id),id);
        }
    } else {
        text('Вид панели',52,101,32,ink);
        text('Выберите, какие разделы показывать. Модель усилителя не определяется.',52,157,26,dim);
        for(const [i,type] of ['extended','stereo'].entries())
            button(type,i?'Только сцена':'Все разделы',52+i*344,199,314,!s.writing,()=>a.audioType(type),s.audioType===type);
        text('Полный профиль включает семь полос эквалайзера и две настройки тембра.',52,320,24,dim);
        text('Для точной настройки выберите полосу шайбой и нажимайте «−» или «+».',52,365,24,dim);
    }
    r.fillRect(30,415,1540,1,'#32445b');
    const state=count?'BMW · '+count+' из 13 · '+s.age+' с'+(s.errors?' · ошибки чтения '+s.errors:''):
        s.reading?'Чтение BMW':'Нет показаний BMW';
    text(state,39,451,22,!count||s.errors?amber:mint);
    const hint=s.blocking?'Проверьте настройки привязок':!s.profiles?'Хранилище профилей недоступно':
        s.note||(!r.own?'Для ввода нужен полный экран с сенсором':pending?'Зелёный — BMW, жёлтый — черновик':'Измените настройку и нажмите «Применить»');
    text(hint,39,487,20,s.error||s.blocking||!s.profiles?amber:dim);
    if(s.editing&&field(s.editing)){
        const id=s.editing;
        button('minus','−',598,440,77,enabled,()=>a.step(id,-1));
        center(labels[id]+'  '+sign(value(s,id)),788,475,20,ink);
        button('plus','+',901,440,77,enabled,()=>a.step(id,1));
    }
    button('refresh','Обновить',1012,440,165,!s.reading&&!s.writing,a.refresh);
    button('cancel','Отмена',1191,440,149,!!pending&&!s.writing,a.clear);
    button('apply','Применить',1355,440,210,enabled&&pending&&!s.reading,a.apply,true);
    r.targets=targets;s.targets=targets;
    G.frame(r,t,tabs.map((k)=>title[k]),tabs.indexOf(s.tab),[]);
}
module.exports={draw,value,tickAt,levelAt};
