'use strict';
const {channels}=require('./passive');
const {results,fields}=require('./experiment');
const state={seen:'Ответ получен',missing:'Нет подписки',offline:'Нет связи',listening:'Нет ответа',
    error:'Ошибка связи',invalid:'Не распознано',waiting:'Ждём ответ'};
function instruction(q){
    if(/^(heat|vent)/.test(q.key))return 'На стоянке нажмите штатную кнопку «'+q.label+'». Затем верните исходный уровень.';
    if(q.key==='knob')return 'На стоянке нажмите и отпустите шайбу iDrive. Вернитесь сюда и проверьте ответ.';
    if(q.key==='speed')return 'Оставьте запись включённой. После обычной поездки проверьте данные на стоянке.';
    if(q.key==='brake')return 'Дождитесь следующего обычного использования стояночного тормоза.';
    if(q.key==='msa')return 'Дождитесь штатного изменения режима старт-стоп.';
    return 'Дождитесь обычного включения указателя поворота. Проверьте результат на стоянке.';
}
const pad=n=>('0'+n).slice(-2);
const num=v=>v.toFixed(1).replace('.',',');
const value=(key,v)=>{
    if(key==='knob')return ['Отпущена','Короткое','Долгое'][v];
    if(key==='brake')return ['Отпущен','Затянут'][v];
    if(key==='msa')return ['Выкл.','Вкл.'][v];
    if(/^(turn|lamps|stalk)/.test(key))return ['Нет','Слева','Справа','Обе'][v];
    return v===0?'Выкл.':'Ступень '+v;
};
function draw(c,s,u){
    const {txt,box,button,title,ink,aqua,muted,blue,orange}=u;
    if(s.transfer&&s.transfer.active())return s.transfer.draw(u);
    const d=s.trips.snapshot(), all=d.all, summary=d.summary;
    const count=d.counts.filter(r=>r[0]).length;
    const current=d.ageMs.filter(t=>t!==null).length;
    const pages=['Запись','Статистика','Карта сигналов','События'];
    const status=!d.loaded?'Чтение архива':!d.running?'Запись выключена':
        d.mode===-1?'До ручного выключения':'Осталось   '+Math.floor(d.remaining/3600000)+' ч '+pad(Math.floor(d.remaining/60000)%60)+' мин';
    title('Поездки',status);
    pages.forEach((v,i)=>button('sub'+i,v,40,122+77*i,292,65,s.sub===i?'sel':''));
    if(!d.loaded){txt('Читаем архив с устройства…',389,269,29,ink,1090);return;}
    txt('В архиве   '+all.length+' из 72 записей',43,461,21,muted,290);
    txt('Каналов в архиве   '+count+' из '+channels.length,43,491,21,muted,290);
    function collect(x,y,w){
        if(!d.running)button('record','Выбрать срок записи',x,y,w,61,'main');
        else if(d.canRetry)button('rejoin','Подключиться заново',x,y,w,61,'main');
        else button('record','К настройкам записи',x,y,w,61);
    }
    if(s.sub===0){
        box(352,122,1208,374);
        txt(!d.running?'Запись поездок':current?'Получены данные от BMW':'Ждём данные от автомобиля',414,171,31,ink,850,'left',true);
        c.circle(393,160,8,!d.running?muted:current?aqua:orange);
        button('sync','На Mac',1306,133,219,60,'',!s.trips.sync);
        if(d.running&&d.extended){
            const bg=s.trips.background();
            const warning=d.error||(d.skipped?'Не прочитано записей   '+d.skipped:'');
            txt('Ответили   '+current+' из '+channels.length+'     ·     '+(d.freshSpeed?'Скорость получена':'Нет свежей скорости'),
                385,209,22,muted,1100);
            txt(warning||bg.note,385,250,25,warning||bg.external?orange:aqua,1130);
            button('automatic',bg.automatic?'Отключить опрос в поездке':'Включить опрос в поездке',385,269,550,60,
                bg.automatic?'sel':'main',bg.external);
            button('external',bg.external?'Снять паузу Lab':'Пауза Lab для ISTA / BimmerLink',958,269,567,60,bg.external?'sel':'');
            txt(bg.external?'Пассивная запись продолжается. Пауза сохранится до ручного снятия.':
                'В поездке Lab читает DPF, АКПП, питание DDE и тормоза даже с закрытым экраном.',
                385,368,22,muted,1130);
            if(d.canRetry)button('rejoin','Подключиться заново',385,391,534,73,'main');
            else button('map','Проверить сигналы',385,391,534,73);
            button('disable','Остановить запись',1070,391,455,73,'stop');
            return;
        }
        txt(!d.running?'Выберите срок. Сбор начнётся после нажатия кнопки.':
            current?'Запись работает и при закрытом экране. Подробности есть на карте сигналов.':
            'На стоянке нажмите кнопку подогрева водителя и верните прежний уровень.',385,215,24,muted,1130);
        txt(!d.running?'Поездки и семь систем BMW. Опрос в поездке включается отдельно после старта.':
            !d.extended?'Для истории состояния остановите прежнюю запись и начните новую.':
            current?'Счётчики слева относятся ко всем сохранённым записям.':
            'Если ответа нет, повторите подключение. Без ответа измерений не будет.',385,250,23,muted,1130);
        if(!d.running){
            ['24 часа','48 часов','Пока не выключу'].forEach((label,i)=>{
                const k=[24,48,-1][i];
                button('mode'+k,label,384+i*387,283,360,61,s.duration===k?'sel':'',d.locked);
            });
        }else{
            txt('После подключения ответили   '+current+' из '+channels.length,385,319,27,current?aqua:orange,730);
            txt(d.freshSpeed?'Скорость получена':'Нет свежей скорости',1526,319,24,muted,381,'right');
        }
        const warning=d.error||(d.skipped?'Не прочитано записей   '+d.skipped:'');
        if(d.running){
            if(warning)txt(warning,385,372,20,orange,1100);
            if(d.canRetry)button('rejoin','Подключиться заново',385,391,534,73,'main');
            else button('map','Проверить сигналы',385,391,534,73);
            button('disable','Остановить запись',1070,391,455,73,'stop');
        }else{
            txt(warning||'Настраивайте запись только на стоянке.',385,437,22,warning?orange:muted,667);
            button('enable','Начать сбор данных',1070,391,455,73,'main',d.locked||s.manualClosing);
        }
    }else if(s.sub===1){
        const m=summary,has=m.stoppedMs+m.movingMs>0,moving=m.movingMs>0;
        if(!has){
            box(352,122,1208,374);
            txt('Нет данных для расчёта',385,190,31,ink,1100,'left',true);
            txt(d.running?'Нужны повторные сообщения скорости без пауз дольше трёх секунд.':
                'Включите запись перед поездкой. Результат появится после получения скорости.',385,250,24,muted,1130);
            txt('Проверьте статистику на стоянке после обычной поездки.',385,297,23,muted,1130);
            collect(385,387,510);
            button('speed','Проверить канал скорости',944,387,573,61);
            return;
        }
        const span=ms=>Math.floor(ms/3600000)+' ч '+pad(Math.floor(ms/60000)%60)+' мин '+pad(Math.floor(ms/1000)%60)+' с';
        const cards=[
            ['По данным скорости',num(m.distanceKm)+' км'],
            ['В движении',span(m.movingMs)],
            ['Средняя в движении',moving?num(m.meanKmh)+' км/ч':'Нет движения'],
            ['Остановки',m.stops],
            ['Разгоны от 2,5 м/с²',m.assessedMs?m.hardAccel:'Мало данных'],
            ['Замедления от 3 м/с²',m.assessedMs?m.hardBrake:'Мало данных']
        ];
        cards.forEach((p,i)=>{
            const x=352+(i%3)*407,y=122+Math.floor(i/3)*130;
            box(x,y,393,116);
            txt(p[0],x+23,y+37,23,muted,351);
            txt(p[1],x+23,y+91,37,i<3?aqua:ink,351,'left',true);
        });
        box(352,382,1207,114);
        txt('Время без движения   '+span(m.stoppedMs)+'     /     Пик   '+num(m.maxKmh)+' км/ч',377,426,24,ink,750);
        txt('Весь архив. Интервалы без скорости дольше 3 с исключены.',377,468,22,muted,750);
        if(!d.running)button('record','Собрать новые данные',1160,409,375,61,'main');
        else if(!d.freshSpeed||!m.assessedMs)button('speed','Проверить скорость',1160,409,375,61);
    }else if(s.sub===2){
        const i=s.map,q=channels[i],n=d.counts[i];
        box(352,122,1208,301);
        txt(q.label,380,167,29,ink,700,'left',true);
        const age=d.ageMs[i],live=d.running&&age!==null;
        const detail=live?'Последний ответ   '+Math.floor(age/1000)+' с назад':
            d.running?state[d.states[q.key]]||'Нет ответа':n[0]?'Только архив':'Нет данных';
        txt(detail,1526,164,22,live&&(q.key!=='speed'||d.freshSpeed)?aqua:orange,520,'right');
        const heard=live||n[0]||d.sessionCounts[i];
        txt(heard?q.iface:'Этот канал указан в настройках Lab.',380,206,21,muted,1150);
        txt(heard?q.field:'Приём на автомобиле пока не подтверждён',380,246,26,blue,1150);
        txt((n[0]?'В архиве   '+n[0]+' сообщений'+(q.key==='speed'?'':'   /   Изменений   '+n[1]):'В архиве нет сообщений')+
            (d.running?'       ·       За сеанс   '+d.sessionCounts[i]+' сообщений   /   Изменений   '+d.sessionChanges[i]:''),380,294,22,ink,1148);
        let note='Изменение состояния не доказывает нажатие кнопки.';
        let more='Сверьте реакцию с действием на стоянке.';
        if(/^stalk/.test(q.key)){
            const a=all.reduce((total,b)=>total.map((v,k)=>v+((b.pairs[q.key]||[])[k]||0)),[0,0,0]);
            note=a[0]?'В архиве совпало по стороне за 1,5 с     '+a[1]+' из '+a[0]:'Для сравнения пока нет движений рычага.';
            more=a[1]?'Средняя задержка сообщений   '+Math.round(a[2]/a[1])+' мс. Связь требует проверки.':'Нужны смена положения рычага и отклик ламп.';
        }else if(/^heat/.test(q.key)){
            const pos=fields.indexOf(q.field),hits={L:0,R:0};let verified=0;
            s.history.list().filter(b=>b.state==='done'&&b.pair===(pos>1?'rear':'front')).forEach(b=>{
                const match=results(b)[pos];if(!match.l.missing)verified++;
                if(match.side)hits[match.side]++;
            });
            note=verified?'В опытах совпало слева   '+hits.L+'     /     справа   '+hits.R:'Для этой кнопки пока нет полных опытов.';
            more='Для ручной проверки сначала остановите запись поездок.';
        }else if(q.key==='speed'){
            note='Скорость в км/ч. Архивные точки с интервалом от 2 секунд.';
            more='Для расчёта показателей используются все принятые значения.';
        }else if(q.key==='knob'){
            note='Отпускание, короткое и долгое нажатие контроллера iDrive.';
            more='Содержание выбора и ввод текста не сохраняются.';
        }
        if(d.running&&!live&&['offline','missing','error','invalid'].includes(d.states[q.key])){
            note=d.states[q.key]==='missing'?'У Lab нет подписки на это поле. Проверьте «Каталог BMW».':
                'Не удалось получить значение. Повторите подключение на стоянке.';
            more='Прежние ответы в архиве не подтверждают текущую связь.';
        }else if(!live||!d.sessionChanges[i]||q.key==='speed'&&!d.freshSpeed){
            if(!d.running&&!n[0])note='Для сбора данных включите запись на стоянке.';
            else if(d.running&&!live)note='После подключения ещё нет показаний по этому каналу.';
            else if(d.running&&q.key==='speed'&&!d.freshSpeed)note='Свежих данных о скорости нет.';
            if(d.running)more=instruction(q);
            else if(!n[0])more=/^heat/.test(q.key)?'Или проверьте подогрев отдельным опытом.':'Выберите срок и нажмите «Начать сбор данных».';
        }
        if(n[2]&&(!d.running||live)){
            const latest=all.find(b=>b.counts[i][2]);
            const reason=latest&&latest.gapInfo&&latest.gapInfo[i];
            more='Пропуски в архиве · '+n[2]+'     /     '+(reason||'Причина не записана');
        }
        txt(note,380,349,24,live||n[0]?aqua:muted,1148);
        txt(more,380,393,22,muted,1148);
        button('before','Назад',352,441,302,55,'',i===0);
        if(!d.running&&/^heat/.test(q.key))button('heat','Проверить подогрев',700,441,509,55,'main');
        else if(!d.running)button('record','Выбрать срок записи',700,441,509,55,'main');
        else if(!live&&d.states[q.key]==='missing')button('openCatalog','Проверить каталог BMW',700,441,509,55,'main');
        else if((!live||q.key==='speed'&&!d.freshSpeed)&&d.canRetry)button('rejoin','Подключиться заново',700,441,509,55,'main');
        else txt('Сигнал   '+(i+1)+' из '+channels.length,954,478,24,ink,415,'center');
        button('after','Далее',1259,441,301,55,'',i===channels.length-1);
    }else{
        const list=[];
        all.forEach(b=>b.recent.slice().reverse().forEach(e=>list.push({e,b})));
        const page=Math.min(s.eventPage,Math.max(0,Math.ceil(list.length/5)-1));
        if(!list.length){
            box(352,122,1208,374);
            txt('Пока нет изменений',385,190,31,ink,1100,'left',true);
            txt(d.running?'На стоянке нажмите кнопку подогрева водителя и верните прежний уровень.':
                'Начните запись, чтобы увидеть изменения сигналов.',385,250,24,muted,1130);
            txt('Первый ответ задаёт исходное состояние. Событие появится при смене значения.',385,297,23,muted,1130);
            collect(385,387,510);
            button('knob','Проверить кнопку iDrive',944,387,573,61);
            return;
        }
        ['№ записи','От начала','Канал','Было','Стало'].forEach((label,i)=>txt(label,[367,500,680,1130,1365][i],148,21,muted,170));
        list.slice(page*5,page*5+5).forEach(({e,b},i)=>{
            const y=164+i*54,q=channels[e[1]];
            box(352,y,1208,48);
            txt(b.id,373,y+32,23,muted,115);
            txt(u.clock(e[0])+','+pad(Math.floor(e[0]/10)%100),500,y+32,22,blue,163);
            txt(q.label,680,y+32,23,ink,426);
            txt(value(q.key,e[2]),1130,y+32,23,muted,212);
            txt(value(q.key,e[3]),1365,y+32,23,aqua,182);
        });
        txt('Архив   /   До 20 изменений каждой записи',360,479,21,muted,611);
        button('recent','Новее',1040,444,250,52,'',!page);
        button('past','Старее',1300,444,260,52,'',(page+1)*5>=list.length);
    }
}
module.exports={draw};
