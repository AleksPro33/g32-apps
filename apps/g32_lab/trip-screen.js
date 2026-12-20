'use strict';
const {channels}=require('./passive');
const {results,fields}=require('./experiment');
const state={seen:'Ответ получен',missing:'Нет подписки',offline:'Нет связи',listening:'Ждём данные',
    error:'Ошибка',invalid:'Не распознано',waiting:'Ожидание'};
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
    const d=s.trips.snapshot(), all=d.all, summary=d.summary;
    const count=d.counts.filter(r=>r[0]).length;
    const pages=['Запись','Стиль езды','Карта сигналов','События'];
    const status=!d.loaded?'Чтение архива':!d.running?'Запись выключена':
        d.mode===-1?'Запись до остановки':'Осталось   '+Math.floor(d.remaining/3600000)+' ч '+pad(Math.floor(d.remaining/60000)%60)+' мин';
    title('Поездки',status);
    pages.forEach((v,i)=>button('sub'+i,v,40,122+77*i,292,65,s.sub===i?'sel':''));
    txt('Сегментов   '+all.length+' из 72',43,461,22,muted,294);
    txt('Каналов   '+count+' из '+channels.length,43,491,22,aqua,294);
    if(s.sub===0){
        box(352,122,1208,374);
        txt(d.running?'Идёт фоновая запись':'Запись в фоне',384,171,31,ink,770,'left',true);
        c.circle(1512,157,8,d.running?aqua:muted);
        txt('Пока MGU работает, можно пользоваться другими приложениями.',385,215,24,muted,1130);
        txt('Сохраняем скорость и изменения сигналов на устройстве. Без GPS, звонков и текста.',385,250,23,muted,1130);
        if(!d.running){
            ['24 часа','48 часов','До остановки'].forEach((label,i)=>{
                const k=[24,48,-1][i];
                button('mode'+k,label,384+i*387,283,360,61,s.duration===k?'sel':'',d.locked);
            });
        }else{
            const online=channels.filter(q=>d.states[q.key]==='seen').length;
            txt('В этом сеансе ответили   '+online+' из '+channels.length,385,319,27,aqua,730);
            txt(d.freshSpeed?'Скорость получена':'Нет свежей скорости',1526,319,24,muted,381,'right');
        }
        txt(d.error||(d.skipped?'Не прочитано сегментов   '+d.skipped:'Настраивайте запись только на стоянке.'),385,437,22,
            d.error||d.skipped?orange:muted,667);
        if(d.running)button('disable','Остановить запись',1070,391,455,73,'stop');
        else button('enable','Включить запись',1070,391,455,73,'main',!d.loaded||d.locked||s.manualClosing);
    }else if(s.sub===1){
        const m=summary,has=m.stoppedMs+m.movingMs>0,moving=m.movingMs>0;
        const span=ms=>Math.floor(ms/3600000)+' ч '+pad(Math.floor(ms/60000)%60)+' мин '+pad(Math.floor(ms/1000)%60)+' с';
        const cards=[
            ['По данным скорости',has?num(m.distanceKm)+' км':'-'],
            ['В движении',moving?span(m.movingMs):'-'],
            ['Средняя в движении',moving?num(m.meanKmh)+' км/ч':'-'],
            ['Остановки',has?m.stops:'-'],
            ['Разгоны от 2,5 м/с²',m.assessedMs?m.hardAccel:'-'],
            ['Замедления от 3 м/с²',m.assessedMs?m.hardBrake:'-']
        ];
        cards.forEach((p,i)=>{
            const x=352+(i%3)*407,y=122+Math.floor(i/3)*130;
            box(x,y,393,116);
            txt(p[0],x+23,y+37,23,muted,351);
            txt(p[1],x+23,y+91,37,i<3?aqua:ink,351,'left',true);
        });
        box(352,382,1207,114);
        txt(has?'Время без движения   '+span(m.stoppedMs)+'     /     Пик   '+num(m.maxKmh)+' км/ч':'Нужны повторные сообщения скорости.',377,426,24,ink,1146);
        txt('Итоги по всему архиву. Паузы в данных свыше 3 секунд исключены.',377,468,22,muted,1146);
    }else if(s.sub===2){
        const i=s.map,q=channels[i],n=d.counts[i];
        box(352,122,1208,301);
        txt(q.label,380,167,29,ink,700,'left',true);
        txt(d.running?state[d.states[q.key]]||'Ожидание':n[0]?'Есть в архиве':'Пока нет данных',1526,164,22,n[0]?aqua:muted,360,'right');
        txt(q.iface,380,206,21,muted,1150);
        txt(q.field,380,246,26,blue,1150);
        txt('Сообщений   '+n[0]+(q.key==='speed'?'':'      /      Изменений   '+n[1])+'      /      Разрывов связи   '+n[2],380,294,23,ink,1148);
        let note='Изменение состояния не доказывает нажатие кнопки.';
        let more='Сверьте реакцию с действием на стоянке.';
        if(/^stalk/.test(q.key)){
            const a=all.reduce((total,b)=>total.map((v,k)=>v+((b.pairs[q.key]||[])[k]||0)),[0,0,0]);
            note='Рычаг и лампы одной стороны за 1,5 с     '+a[1]+' из '+a[0];
            more=a[1]?'Средняя задержка сообщений   '+Math.round(a[2]/a[1])+' мс. Связь требует проверки.':'Нужны смена положения рычага и отклик ламп.';
        }else if(/^heat/.test(q.key)){
            const pos=fields.indexOf(q.field),hits={L:0,R:0};
            s.history.list().filter(b=>b.state==='done'&&b.pair===(pos>1?'rear':'front')).forEach(b=>{
                const side=results(b)[pos].side;if(side)hits[side]++;
            });
            note='В опытах совпало слева   '+hits.L+'     /     справа   '+hits.R;
            more='Проверяйте кнопки на стоянке в разделе «Поиск сигналов».';
        }else if(q.key==='speed'){
            note='Скорость в км/ч. Архивные точки с интервалом от 2 секунд.';
            more='Для расчёта показателей используются все принятые значения.';
        }else if(q.key==='knob'){
            note='Отпускание, короткое и долгое нажатие контроллера iDrive.';
            more='Содержание выбора и ввод текста не сохраняются.';
        }
        txt(note,380,355,25,aqua,1148);
        txt(more,380,394,22,muted,1148);
        button('before','Назад',352,441,302,55,'',i===0);
        txt('Сигнал   '+(i+1)+' из '+channels.length,954,478,24,ink,415,'center');
        button('after','Далее',1259,441,301,55,'',i===channels.length-1);
    }else{
        const list=[];
        all.forEach(b=>b.recent.slice().reverse().forEach(e=>list.push({e,b})));
        const page=Math.min(s.eventPage,Math.max(0,Math.ceil(list.length/5)-1));
        ['Сегмент','От начала','Канал','Было','Стало'].forEach((label,i)=>txt(label,[367,500,680,1130,1365][i],148,21,muted,170));
        if(!list.length)txt('Изменений пока нет. Первое значение считается исходным.',377,278,27,muted,1134);
        list.slice(page*5,page*5+5).forEach(({e,b},i)=>{
            const y=164+i*54,q=channels[e[1]];
            box(352,y,1208,48);
            txt(b.id,373,y+32,23,muted,115);
            txt(u.clock(e[0])+','+pad(Math.floor(e[0]/10)%100),500,y+32,22,blue,163);
            txt(q.label,680,y+32,23,ink,426);
            txt(value(q.key,e[2]),1130,y+32,23,muted,212);
            txt(value(q.key,e[3]),1365,y+32,23,aqua,182);
        });
        txt('Последние 20 изменений каждого сегмента',360,479,21,muted,611);
        button('recent','Новее',1040,444,250,52,'',!page);
        button('past','Старее',1300,444,260,52,'',(page+1)*5>=list.length);
    }
}
module.exports={draw};
