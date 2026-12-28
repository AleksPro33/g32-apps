'use strict';
const live=require('./live');
const studio=require('./studio');
const preview=require('./preview');
const profile=require('./hud-profile');
const menu=['Автомобиль','Оба экрана','Приборка','Проекция HUD'];
const hot='#ff795d', ink='#f2f6ff', muted='#a5b7cd', green='#71e0c3';
const status={idle:'ожидание',off:'выкл.',showing:'на экране',starting:'запуск',frozen:'пауза',disabled:'недоступна',error:'ошибка'};
const questionText={
    area:'Меняются ширина и масштаб всей карты HUD.',
    g32_hud:'Опорный масштаб 85%   ·   Обрезка краев   ·   Оценка цвета по пикселям   ·   До перезапуска службы',
    hud:'Изменится показ карты на проекции.',
    cluster:'Изменится показ карты на приборке.',
    card:'Служба сохранит положение карточки на приборке.',
    theme:'Общая тема CarPlay сохранится для обоих экранов.'
};
function draw(cv,page,model,edit,action){
    const gestures=[];
    cv.clear('#080e17');
    function text(s,x,y,sz,c,w,align){
        const o={font:'label',literal:true,align:align||'left'};
        const value=String(s);
        const width=cv.textWidth(value,sz,o);
        cv.text(value,x,y,width>w?sz*w/width:sz,c||ink,o);
    }
    function btn(id,title,x,y,w,h,active,disabled,sz){
        cv.roundRect(x,y,w,h,9,disabled?'#121b27':active?'#632c27':'#1b2a3c');
        if(active&&!disabled)cv.strokeRoundRect(x+1,y+1,w-2,h-2,9,2,hot);
        // The Russian atlas omits arrows and the minus sign.
        const fg=disabled?'#708095':ink;
        const cx=x+w/2,cy=y+h/2;
        if(title==='−'||title==='+'){
            cv.line(cx-11,cy,cx+11,cy,3,fg);
            if(title==='+')cv.line(cx,cy-11,cx,cy+11,3,fg);
        }else if(['↑','↓','←','→'].includes(title)){
            const dx=title==='←'?-1:title==='→'?1:0,dy=title==='↑'?-1:title==='↓'?1:0;
            cv.line(cx-dx*13,cy-dy*13,cx+dx*13,cy+dy*13,3,fg);
            for(const sign of [-1,1])cv.line(cx+dx*13,cy+dy*13,cx+dx*3+dy*sign*10,cy+dy*3+dx*sign*10,3,fg);
        }else text(title,cx,y+h*.64,sz||26,fg,w-24,'center');
        if(!disabled)cv.target(x,y,w,h,()=>action(id),id,9);
    }
    function segmented(keys,labels,selected,x,y,w,h){
        const u=(w+8)/keys.length;
        keys.forEach((key,i)=>btn(key,labels[i],x+i*u,y,u-8,h,i===selected,false,24));
    }
    function banner(title,info){
        text(title,30,85,32,ink,740);
        text(info,1570,83,24,muted,770,'right');
    }
    function renderCar(){
        const info=model.snapshot(),s=info.s,g=info.group,p=info.proposed;
        const pos=live.groups.indexOf(g);
        const summary=live.summary;
        const blocked=!info.available||s.busy;
        const standing=info.park;
        const alert=s.busy?'Служба проверяет изменение':s.error||info.message||
            (s.bmwRoute?'Запущен маршрут BMW. Карта телефона может быть скрыта.':'');
        const supported=profile.valid(s.g32_hud);
        const crop=supported&&Number.isInteger(s.g32_crop_x);
        const capability=!s.ready?'Настройки автомобиля':!supported?'Базовая служба':
            crop?'G32 Maps Engine   ·   Сдвиг X':'G32 Maps Engine';
        const cluster=s.clusterLocked?'область занята':s.hosted&&s.state==='showing'?'в другой сцене':status[s.state];
        const stream=s.hudState==='showing'||s.state==='showing'?'Карта видна':
            s.waitingPhone?'Ждём CarPlay':s.hudState==='frozen'||s.state==='frozen'?'Поток замер':'Нет показа';
        const hudHint=!s.hud?'Включите карту в разделе «Проекция».':
            s.hudState!=='showing'?'Дождитесь карты на HUD для настройки.':
            !profile.direct(s)?'Для настройки нужен прямой вывод на HUD.':'';
        banner('Maps 0.2.4   /   Пакет '+(s.packageVersion||'—')+'   /   '+capability,!s.ready?'Служба карт':
            stream+'    Приборка · '+(cluster||'—')+'     HUD · '+(status[s.hudState]||'—'));
        if(!s.ready){
            cv.roundRect(30,115,1540,275,14,'#121f2e');
            if(s.checking){
                text('Проверяем фактическое положение HUD',66,187,38,ink,1400);
                text('Ожидаем свежие данные. Команда повторно не отправляется.',66,253,29,muted,1410);
                return;
            }
            text(s.error||'Подключение к службе карт…',66,187,38,s.error?hot:ink,1400);
            text('Проверьте G32 Maps Engine в MGU Store. Служба устанавливается отдельно.',66,253,29,ink,1410);
            text('Закройте меню другого приложения карт и проверьте связь. Остальные вкладки работают без подключения.',66,321,25,muted,1430);
            btn('refresh','Проверить связь',30,417,480,75,true);
            btn('tab-1','Открыть предпросмотр',532,417,500,75);
            return;
        }
        if(info.question){
            const q=info.question;
            text(q.save?'Запомнить для следующего запуска?':'Подтвердите изменение',40,162,36,ink,1450);
            const detail=g==='g32_hud'&&!profile.active(q.want)?'Выключить обработку G32 и вернуть прежнюю ширину карты HUD.':questionText[g];
            text(q.save?'Эта настройка будет общей для всех водителей.':detail,40,225,30,muted,1450);
            text(q.save?live.labels[pos]:'Сейчас     '+summary(g,q.was),40,294,32,ink,1450);
            text('Выбрано   '+summary(g,q.want),40,351,32,hot,1450);
            btn('cancel','Отмена',40,412,650,75);
            btn('confirm','Подтвердить',710,412,850,75,true,!standing||blocked);
            return;
        }
        segmented(supported?live.groups:live.groups.slice(0,-1),live.labels,pos,30,105,1540,60);
        const canUndo=info.previous&&!live.equal(info.previous,s);
        if(g==='g32_hud'){
            text('Сейчас     '+summary(g,s),36,208,27,ink,1520);
            text('В предпросмотре     '+profile.describe(info.source),36,254,26,muted,1520);
            text('Выбрано     '+summary(g,p),36,300,27,hot,1520);
            btn('import-profile','Из предпросмотра HUD',30,324,crop?362:759,62,false,blocked||!profile.allowed(s,info.source));
            btn('disable-profile','Выключить окно G32',crop?404:801,324,crop?334:769,62,false,blocked||!profile.active(s));
            if(crop){
                const max=profile.limit(p.g32_hud),dx=p.g32_crop_x;
                const locked=blocked||!profile.active(p)||!profile.allowed(s,p.g32_hud);
                text('Сдвиг окна X',775,365,25,ink,205);
                btn('crop-left','←',994,324,92,62,false,locked||dx<=-max);
                text((dx>0?'+':'')+dx+' px',1160,365,26,locked?muted:hot,135,'center');
                btn('crop-right','→',1234,324,92,62,false,locked||dx>=max);
                btn('crop-center','По центру',1338,324,232,62,false,locked||dx===0);
            }
        }else if(g==='area'){
            const values=[p.width?p.width+' %':'Авто',p.x+' px',p.y+' px'];
            ['Ширина с масштабом','По горизонтали','По вертикали'].forEach((name,i)=>{
                const key=['width','x','y'][i],y=181+i*71;
                text(name,38,y+40,26,ink,320);
                btn(key+'-',i===0?'−':i===1?'←':'↑',363,y,96,60,false,blocked||(i===0?p.width===20:p[key]<=-800),32);
                text(values[i],554,y+40,29,hot,158,'center');
                btn(key+'+',i===0?'+':i===1?'→':'↓',655,y,96,60,false,blocked||(i===0?p.width===85:p[key]>=800),32);
            });
            text('Сейчас    '+summary(g,s),806,220,27,ink,750);
            text(profile.active(s)?'Сначала выключите обработку в разделе «Окно G32».':
                hudHint?hudHint:
                supported?'Для обрезки выберите «Окно G32».':
                'Ширина меняет масштаб. Обрезка только в предпросмотре.',806,279,25,muted,750);
            btn('center','По центру',806,323,360,60,false,blocked);
            btn('auto','Авторазмер',1178,323,392,60,false,blocked);
        }else if(g==='card'&&s.carplayCard){
            cv.roundRect(30,184,1540,194,12,'#121f2e');
            text('Выбрана карточка CarPlay',56,240,34,ink,1480);
            text('Изменение положения или возврат прежней настройки отключили бы карточку телефона.',56,293,26,muted,1480);
            text('Карточкой сейчас управляет телефон. Настройка в G32 Maps недоступна.',56,343,26,muted,1480);
        }else{
            text(questionText[g],36,225,32,ink,1510);
            const arr=live.choices[g];
            if(blocked&&!s.busy)text('Нет управления темой. Проверьте подключение CarPlay.',36,303,29,hot,1500);
            else segmented(arr.map((k,i)=>'option-'+i),arr.map(live.label),arr.indexOf(p[g]),30,250,1540,70);
            text('Сейчас   '+summary(g,s)+(g==='card'&&s.cardBlocked?'    ·    Проверьте режим карты BMW':''),
                36,375,26,muted,1450);
        }
        const note=g==='card'&&s.carplayCard?'Настройка карточки CarPlay защищена от изменений.':alert||(!standing?'Нужна подтверждённая нулевая скорость':
            g==='g32_hud'?(s.g32_crop_x===null?'Некорректный сдвиг окна. Перечитайте состояние службы.':
                hudHint?hudHint:
                crop&&profile.active(p)?(profile.limit(p.g32_hud)===0?'При ширине 85% виден весь кадр. Для сдвига уменьшите окно.':
                    'Сдвиг выреза внутри кадра. Если машина справа от центра, сдвиньте окно вправо.'):
                questionText[g]):
            g==='area'&&profile.active(s)?'Изменение размера и положения недоступно при активном окне G32.':
            g==='area'&&blocked?'Размер и положение HUD можно изменить только при прямом показе карты.':
            g==='theme'||g==='card'?'Сохраняется в службе карт':s.canSave?
            'Применить до перезапуска. Для сохранения нажмите «Запомнить» после проверки.':
            'До перезапуска службы. Общая запись недоступна.');
        const success=alert==='Служба подтвердила настройку'||alert==='Сохранено для следующего запуска';
        text(note,35,426,24,success||(!alert&&standing)?green:hot,1500);
        btn('refresh','Перечитать',30,447,324,62,false,s.busy);
        if(!info.changed&&s.canSave&&['area','cluster','hud'].includes(g))
            btn('save','Запомнить',366,447,352,62,false,blocked||!standing);
        else btn('cancel','Отменить выбор',366,447,352,62,false,!info.changed||s.busy);
        btn('undo','Вернуть прежнее',730,447,391,62,false,blocked||!canUndo||!info.canUndo||!standing);
        btn('apply','Применить',1133,447,437,62,true,blocked||!info.changed||!info.canApply||!standing);
    }
    function modes(device,x,y,w){
        segmented([0,1,2].map(n=>device+'-mode-'+n),studio.modes,edit.data[device].mode,x,y,w,56);
    }
    function renderBoth(){
        banner('Предпросмотр   /   Оба экрана','Пример маршрута. Настройки автомобиля не меняются');
        ['cluster','hud'].forEach((device,i)=>{
            const x=30+i*784;
            const y=151;
            btn('tab-'+(i+2),i?'Проекция HUD':'Приборная панель',x,103,756,54);
            cv.polyline([[x+711,121],[x+721,130],[x+711,139]],3,hot);
            preview.draw(cv,{x,y:y+15,w:756,h:274},device,edit.data[device],null);
            modes(device,x,451,756);
        });
    }
    function renderStudio(d){
        const s=edit.data[d],tool=edit.tool,hud=d==='hud',tone=tool==='day'||tool==='night';
        const geom=(box)=>{
            const layer=tone?'map':tool;
            const bounds=preview.draw(cv,box,d,s,layer);
            if(bounds&&bounds[layer])gestures.push({box:bounds[layer],layer,device:d});
        };
        if(edit.big){
            geom({x:290,y:47,w:1020,h:464});
            btn('big','Свернуть',1326,55,247,62);
            text('Пример',35,91,28,hot,245);
            btn(d+'-mode-'+((s.mode+1)%3),'Сменить режим',25,440,250,62);
            return;
        }
        const keys=hud?['map','cue','day','night']:['map','cue'];
        segmented(keys,hud?['Окно','Подсказки','День','Ночь']:['Карта','Подсказки'],keys.indexOf(tool),26,52,735,60);
        text('Предпросмотр',790,92,32,ink,394);
        btn('big','Развернуть',1315,51,258,62);
        geom({x:790,y:126,w:783,h:322});
        modes(d,790,453,783);
        if(s.mode===0&&((hud&&tool!=='cue')||(!hud&&tool==='cue'))){
            text(hud?'Минимальный режим скрывает карту':'В этом режиме нет подсказки',32,240,30,ink,715);
            btn('mode-1','Включить стандартный режим',28,280,730,72,true);
            return;
        }
        const labels=tone?['Прозрачность фона','Контраст маршрута','Контраст машинки','Яркость улиц']:
            [tool==='cue'?'Размер подсказки':hud?'Окно без смены масштаба':'Размер карты','По горизонтали','По вертикали'];
        const a=s[tool],rh=tone?73:96;
        labels.forEach((name,i)=>{
            const y=122+i*rh,h=rh-7,val=a[i],b=studio.bounds[tool][i],axis=!tone&&i>0;
            const shown=axis?(val===0?'Центр':Math.abs(val)+'% '+(i===1?(val<0?'влево':'вправо'):(val<0?'вниз':'вверх'))):val+' %';
            cv.roundRect(26,y,735,h,8,'#121f2e');
            btn(i+'-',axis?(i===1?'←':'↓'):'−',26,y,76,h,false,val<=b[0],32);
            btn(i+'+',axis?(i===1?'→':'↑'):'+',685,y,76,h,false,val>=b[1],32);
            text(name,132,y+29,24,ink,368);
            text(shown,652,y+29,23,hot,170,'right');
            const left=135,w=512,pos=left+w*(val-b[0])/(b[1]-b[0]),bar=y+h-17;
            cv.line(left,bar,left+w,bar,5,'#43536b');
            if(pos>left)cv.line(left,bar,pos,bar,5,hot);
            cv.circle(pos,bar,10,ink);
            gestures.push({device:d,index:i,left,w,b,box:{x:left-12,y,w:w+24,h}});
        });
        btn(tone?'clear':'center',tone?(a[0]===100?'Вернуть фон':'Скрыть фон'):'По центру',26,415,356,56);
        btn('reset',tone?(tool==='day'?'Сбросить день':'Сбросить ночь'):'Сбросить',390,415,371,56);
        text(hud&&tool!=='cue'?'Для совместимой службы откройте «Автомобиль» / «Окно G32».':
            'Только пример на этом экране. В машину не отправляется.',31,504,22,muted,725);
    }
    if(!page)renderCar();
    else if(page===1)renderBoth();
    else renderStudio(page===2?'cluster':'hud');
    return gestures;
}
module.exports={draw,menu};
