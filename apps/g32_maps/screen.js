'use strict';
const live=require('./live');
const studio=require('./studio');
const preview=require('./preview');
const profile=require('./hud-profile');
const menu=['Автомобиль','Оба экрана','Приборка','Проекция HUD'];
const cockpit=require('./cockpit');
const {ice,ink,muted,green,gold,blue,rule,amber}=cockpit;
const status={idle:'ожидание',off:'выкл.',showing:'на экране',starting:'запуск',frozen:'пауза',disabled:'недоступна',error:'ошибка'};
const questionText={
    area:'Меняются ширина и масштаб всей карты HUD.',
    g32_hud:'Опорный масштаб 85%   ·   Обрезка краев   ·   Оценка цвета по пикселям   ·   До перезапуска службы',
    hud:'Изменится показ карты на проекции.',
    cluster:'Изменится показ карты на приборке.',
    card:'Служба сохранит положение карточки на приборке.',
    theme:'Общая тема CarPlay сохранится для обоих экранов.'
};
function draw(cv,page,model,edit,action,detail){
    const gestures=[];
    cockpit.backdrop(cv);
    const {text,btn,segmented,banner}=cockpit.controls(cv,action);
    function renderCar(){
        const info=model.snapshot(),s=info.s,g=info.group,p=info.proposed;
        const pos=live.groups.indexOf(g);
        const summary=live.summary;
        const blocked=!info.available||s.busy;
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
        banner('Maps 0.3.0   /   Пакет '+(s.packageVersion||'—')+'   /   '+capability,!s.ready?'Служба карт':
            stream+'    Приборка · '+(cluster||'—')+'     HUD · '+(status[s.hudState]||'—'));
        if(detail==='engine'){
            const rows=[
                ['G32 Maps Engine',s.packageVersion||'—',s.ready?'На связи':'Нет связи',s.ready?capability:'Пакет на диске и ответ службы проверяются отдельно',s.ready],
                ['Настройки','CarPlay',s.patchReady?'На связи':'Нет связи',s.canSave?'Доступно сохранение общей настройки':'Общая запись недоступна',s.patchReady],
                ['Приборка','DKOMBI4',s.ready&&cluster||'—','Состояние показа по ответу службы карт',s.ready&&s.state==='showing'&&!s.clusterLocked],
                ['Проекция','610 HUD',s.ready&&status[s.hudState]||'—',s.ready&&profile.direct(s)?'Прямой вывод карты на HUD':'Прямой вывод не подтверждён',s.ready&&profile.direct(s)]
            ];
            rows.forEach((row,i)=>{
                const y=151+i*70;
                cv.fillRect(36,y-39,1528,1,rule);
                text(row[0],45,y+4,25,ink,312);
                text(row[1],369,y+4,23,ice,214);
                text(row[2].toUpperCase(),609,y+4,19,row[4]?green:muted,315,'left',1.25);
                text(row[3],955,y+4,20,muted,595);
            });
            cv.fillRect(36,392,1528,1,rule);
            text('Версия пакета на диске может отличаться от запущенной.',40,468,20,muted,730);
            btn('back','Назад',810,431,312,64);
            btn('refresh','Проверить связь',1136,431,426,64,true,s.busy||s.checking);
            return;
        }
        if(!info.question)btn('engine','Служба Engine',690,50,210,48,false,s.busy||s.checking,17);
        if(!s.ready){
            cv.line(34,141,34,336,3,s.error?amber:blue);
            if(s.checking){
                text('Проверяем фактическое положение HUD',66,187,38,ink,1400);
                text('Ожидаем свежие данные. Команда повторно не отправляется.',66,253,29,muted,1410);
                return;
            }
            text(s.error||'Подключение к службе карт…',66,187,38,s.error?amber:ink,1400);
            text('Проверьте G32 Maps Engine в MGU Store. Служба устанавливается отдельно.',66,253,29,ink,1410);
            text('Закройте меню другого приложения карт и проверьте связь. Остальные вкладки работают без подключения.',66,321,25,muted,1430);
            btn('refresh','Проверить связь',30,417,480,75,true);
            btn('tab-1','Открыть предпросмотр',532,417,500,75);
            return;
        }
        if(info.question){
            const q=info.question;
            text(q.save?'Запомнить для следующего запуска?':'Подтвердите изменение',40,162,40,ice,1450);
            cv.fillRect(40,251,1520,1,rule);
            const detail=g==='g32_hud'&&!profile.active(q.want)?'Выключить обработку G32 и вернуть прежнюю ширину карты HUD.':questionText[g];
            text(q.save?'Эта настройка будет общей для всех водителей.':detail,40,225,30,muted,1450);
            text(q.save?live.labels[pos]:'Сейчас     '+summary(g,q.was),40,294,32,ink,1450);
            text('Выбрано   '+summary(g,q.want),40,351,32,ice,1450);
            btn('cancel','Отмена',40,412,650,75);
            btn('confirm','Подтвердить',710,412,850,75,true,blocked);
            return;
        }
        segmented(supported?live.groups:live.groups.slice(0,-1),live.labels,pos,32,103,1536,54);
        const canUndo=info.previous&&!live.equal(info.previous,s);
        if(g==='g32_hud'){
            text('Сейчас     '+summary(g,s),36,208,27,ink,1520);
            text('В предпросмотре     '+profile.describe(info.source),36,254,26,muted,1520);
            text('Выбрано     '+summary(g,p),36,300,27,ice,1520);
            btn('import-profile','Из предпросмотра HUD',30,324,crop?362:759,62,false,blocked||!profile.allowed(s,info.source));
            btn('disable-profile','Выключить окно G32',crop?404:801,324,crop?334:769,62,false,blocked||!profile.active(s));
            if(crop){
                const max=profile.limit(p.g32_hud),dx=p.g32_crop_x;
                const locked=blocked||!profile.active(p)||!profile.allowed(s,p.g32_hud);
                text('Сдвиг окна X',775,365,25,ink,205);
                btn('crop-left','←',994,324,92,62,false,locked||dx<=-max);
                text((dx>0?'+':'')+dx+' px',1160,365,26,locked?muted:ice,135,'center');
                btn('crop-right','→',1234,324,92,62,false,locked||dx>=max);
                btn('crop-center','По центру',1338,324,232,62,false,locked||dx===0);
            }
        }else if(g==='area'){
            cockpit.projection(cv,p);
            const values=[p.width?p.width+' %':'Авто',p.x+' px',p.y+' px'];
            ['Ширина с масштабом','По горизонтали','По вертикали'].forEach((name,i)=>{
                const key=['width','x','y'][i],y=168+i*58;
                text(name,815,y+33,22,ink,315);
                btn(key+'-',i===0?'−':i===1?'←':'↑',1150,y,90,50,false,blocked||(i===0?p.width===20:p[key]<=-800));
                text(values[i],1355,y+35,30,ice,185,'center');
                btn(key+'+',i===0?'+':i===1?'→':'↓',1470,y,94,50,false,blocked||(i===0?p.width===85:p[key]>=800));
            });
            text('СЕЙЧАС',36,296,16,muted,200,'left',2);
            text(summary(g,s),36,330,23,ink,242);
            text(profile.active(s)?'Сначала выключите обработку в разделе «Окно G32».':
                hudHint?hudHint:
                supported?'Для обрезки выберите «Окно G32».':
                'Ширина меняет масштаб. Обрезка только в предпросмотре.',36,399,19,muted,750);
            btn('center','По центру',814,342,368,52,false,blocked);
            btn('auto','Авторазмер',1196,342,368,52,false,blocked);
        }else if(g==='card'&&s.carplayCard){
            cv.line(34,210,34,355,3,gold);
            text('Выбрана карточка CarPlay',56,240,34,ink,1480);
            text('Изменение положения или возврат прежней настройки отключили бы карточку телефона.',56,293,26,muted,1480);
            text('Карточкой сейчас управляет телефон. Настройка в G32 Maps недоступна.',56,343,26,muted,1480);
        }else{
            text(questionText[g],36,218,30,ink,1510);
            const arr=live.choices[g];
            if(blocked&&!s.busy)text('Нет управления темой. Проверьте подключение CarPlay.',36,303,29,amber,1500);
            else segmented(arr.map((k,i)=>'option-'+i),arr.map(live.label),arr.indexOf(p[g]),30,250,1540,70);
            cv.line(36,353,42,380,3,green);
            text('Сейчас   '+summary(g,s)+(g==='card'&&s.cardBlocked?'    ·    Проверьте режим карты BMW':''),
                56,375,26,ice,1450);
        }
        const note=g==='card'&&s.carplayCard?'Настройка карточки CarPlay защищена от изменений.':alert||(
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
        const success=alert.startsWith('Служба подтвердила настройку')||alert.startsWith('Сохранено для следующего запуска');
        cv.fillRect(32,407,1536,1,rule);
        text(note,35,434,21,success?green:alert?amber:ink,1525);
        btn('refresh','Перечитать',30,447,324,62,false,s.busy);
        if(!info.changed&&s.canSave&&['area','cluster','hud'].includes(g))
            btn('save','Запомнить',366,447,352,62,false,blocked);
        else btn('cancel','Отменить выбор',366,447,352,62,false,!info.changed||s.busy);
        btn('undo','Вернуть прежнее',730,447,391,62,false,blocked||!canUndo||!info.canUndo);
        btn('apply','Применить',1133,447,437,62,true,blocked||!info.changed||!info.canApply);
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
            cv.polyline([[x+711,121],[x+721,130],[x+711,139]],3,ice);
            preview.draw(cv,{x,y:y+15,w:756,h:274},device,edit.data[device],null);
            modes(device,x,451,756);
        });
    }
    function renderStudio(d){
        const s=edit.data[d],tool=edit.tool,hud=d==='hud',tone=tool==='day'||tool==='night';
        if(detail==='compare'&&hud){
            ['day','night'].forEach((key,i)=>{
                const x=42+i*786,active=s.theme===key;
                cv.line(x,136,x+9,93,3,active?green:blue);
                text((i?'НОЧЬ':'ДЕНЬ')+(active?'   /   ВЫБРАНО В ПРЕДПРОСМОТРЕ':''),x+23,121,22,active?green:gold,665,'left',1.55);
                cv.fillRect(x,154,718,1,rule);
                ['Прозрачность фона','Контраст маршрута','Контраст машинки','Яркость улиц'].forEach((label,j)=>{
                    const val=s[key][j],y=195+59*j,c=[ice,green,gold,ice][j];
                    text(label.toUpperCase(),x,y,17,muted,560,'left',1.7);
                    text(val+' %',x+718,y,25,c,130,'right');
                    cv.fillRect(x,y+13,718,3,rule);
                    if(val){
                        const w=718*val/100;
                        cv.gradientRect(x,y+7,w,15,[[0,c+'00'],[.5,c+'42'],[1,c+'00']]);
                        cv.fillRect(x,y+13,w,3,c);
                    }
                });
                btn(key,i?'Настроить ночь':'Настроить день',x+(i?174:0),429,544,62,active);
            });
            btn('back','Назад',605,429,378,62);
            return;
        }
        const geom=(box)=>{
            const layer=tone?'map':tool;
            const bounds=preview.draw(cv,box,d,s,layer);
            if(bounds&&bounds[layer])gestures.push({box:bounds[layer],layer,device:d});
        };
        if(edit.big){
            geom({x:290,y:47,w:1020,h:464});
            btn('big','Свернуть',1326,55,247,62);
            text('Пример',35,91,28,ice,245);
            btn(d+'-mode-'+((s.mode+1)%3),'Сменить режим',25,440,250,62);
            return;
        }
        const keys=hud?['map','cue','day','night']:['map','cue'];
        segmented(keys,hud?['Окно','Подсказки','День','Ночь']:['Карта','Подсказки'],keys.indexOf(tool),26,52,735,60);
        text(hud?'ПРОЕКЦИЯ   /   610 HUD':'ПРИБОРКА   /   DKOMBI4',790,89,19,gold,248,'left',1.2);
        if(hud)btn('compare','День / Ночь',1056,51,247,62);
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
            cv.fillRect(116,y+h,547,1,rule);
            btn(i+'-',axis?(i===1?'←':'↓'):'−',26,y,76,h,false,val<=b[0],32);
            btn(i+'+',axis?(i===1?'→':'↑'):'+',685,y,76,h,false,val>=b[1],32);
            text(name,132,y+26,22,ink,348);
            text(shown,652,y+27,24,ice,170,'right');
            const left=135,w=512,pos=left+w*(val-b[0])/(b[1]-b[0]),bar=y+h-17;
            cv.line(left,bar,left+w,bar,3,'#243c5c');
            if(pos>left)cv.rampRect(left,bar-2,pos-left,4,0,[blue,green]);
            cv.circle(pos,bar,11,'#2078ff50');
            cv.circle(pos,bar,6,ice);
            gestures.push({device:d,index:i,left,w,b,box:{x:left-12,y,w:w+24,h}});
        });
        btn(tone?'clear':'center',tone?(a[0]===100?'Вернуть фон':'Скрыть фон'):'По центру',26,415,356,56);
        btn('reset',tone?(tool==='day'?'Сбросить день':'Сбросить ночь'):'Сбросить',390,415,371,56);
        text(hud&&tool!=='cue'?'Для совместимой службы откройте «Автомобиль» / «Окно G32».':
            'Только пример на этом экране. В машину не отправляется.',31,501,20,muted,725);
    }
    if(!page)renderCar();
    else if(page===1)renderBoth();
    else renderStudio(page===2?'cluster':'hud');
    return gestures;
}
module.exports={draw,menu};
