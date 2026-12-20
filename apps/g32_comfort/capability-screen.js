'use strict';
const {zones}=require('./capability-map');
const report=require('./capability-report');
const qr=require('./kit/qr');
const blue='#69c9ff',white='#eff7ff',grey='#a3b8cd',green='#68e1bf',amber='#ffd098';
const catalog={ok:'Каталог MGU прочитан',denied:'Нет доступа к каталогу MGU',missing:'Каталог MGU не найден',
    large:'Каталог MGU слишком велик',error:'Ошибка чтения каталога',format:'Формат каталога неизвестен',timeout:'Каталог не ответил'};
const buttons=['Сигналы','Приводы','Оснащение','Управление','QR-отчёт'];
const codes=new WeakMap();
function drawCode(cv,data) {
    if(!codes.has(data))codes.set(data,qr.encode(Buffer.from(report.encode(data),'ascii'),{ecl:'M'}));
    const q=codes.get(data),step=Math.min(7,Math.floor(344/(q.size+8)))/.915,w=(q.size+8)*step,x=329-w/2,y=322-w/2;
    cv.fillRect(x,y,w,w,'#ffffff');
    for(let v=0;v<q.size;v++)for(let u=0;u<q.size;u++){
        if(!q.get(u,v))continue;
        let end=u+1;
        while(end<q.size&&q.get(end,v))end++;
        cv.fillRect(x+(u+4)*step,y+(v+4)*step,(end-u)*step,step,'#000000');
        u=end-1;
    }
}
function draw(cv,view,tab) {
    const hits=[];
    function text(s,x,y,size,c=white,align='left'){cv.text(s,x,y,size,c,{font:'label',literal:true,align});}
    function button(id,label,x,y,w,h,primary){
        cv.roundRect(x,y,w,h,9,primary?'#145e91':'#132d46');
        text(label,x+w/2,y+h/2+9,26,primary?white:blue,'center');
        hits.push({id,label,x,y,w,h});
    }
    cv.gradientRect(0,0,1600,520,[[0,'#080f19'],[.82,'#0d1b2b'],[1,'#070d16']]);
    cv.fillRect(28,16,5,28,blue);
    text('КОМФОРТ G32',49,42,28,blue);
    text('Возможности автомобиля',320,42,30);
    cv.fillRect(25,60,1550,1,'#2b4562');
    button('cap-back','К диагностике',1310,5,264,50,false);
    if(view.state!=='ready'){
        const busy=view.state==='running';
        [0,1].forEach(i=>{
            const x=i?1295:50;
            cv.sprite('B',x-24,112,'#235687a6',1.45);
            cv.sprite('F',x-18,423,'#328bda80',.82);
            cv.sprite(i?'R':'L',x,104,'#e1ecff',.8);
        });
        text(busy?'Проверяем оба кресла':'Проверка на стоянке',800,160,40,white,'center');
        text(busy?'Оставьте этот экран открытым.':'Климат, массаж, регулировки и память.',800,224,29,grey,'center');
        text('Проверка только читает данные. Кресла не двигаются.',800,265,26,grey,'center');
        if(busy){
            text('Осталось  '+view.seconds+' с',800,337,29,green,'center');
            cv.roundRect(510,365,580,7,3,'#254159');
            cv.roundRect(510,365,Math.max(7,(8-view.seconds)*72.5),7,3,green);
            button('cap-back','Отменить',632,410,336,62,false);
            hits[0].id='cap-close';
        }else{
            button('cap-start','Начать проверку',590,318,420,72,true);
            text('8 секунд   ·   Отчёт без интернета',800,444,24,blue,'center');
        }
        return {hits};
    }
    const d=view.report, ok=d.catalog==='ok', c=d.comfort;
    button('cap-start','Повторить',1070,5,222,50,false);
    buttons.forEach((s,i)=>{
        const x=26+310*i, on=tab===i;
        if(on){cv.roundRect(x,67,304,58,8,'#113350');cv.fillRect(x+12,122,280,3,blue);}
        text(s,x+152,105,27,on?white:grey,'center');
        hits.push({id:'cap-'+i,label:s,x,y:65,w:304,h:61});
    });
    function columns(a,b,c){
        text(a,50,166,23,grey);text(b,728,166,23,grey);text(c,1140,166,23,grey);
    }
    function row(i,label,a,b,ca,cb){
        const y=203+47*i;
        if(!(i%2))cv.roundRect(27,y-30,1546,45,5,'#132439');
        text(label,50,y+2,26);
        text(a,728,y+2,25,ca||grey);
        text(b,1140,y+2,25,cb||grey);
    }
    function footer(label,color){
        cv.fillRect(27,465,1546,1,'#2c4660');
        text(label,48,500,23,color||grey);
    }
    if(tab===0){
        columns('Сигнал BMW','Водитель','Пассажир');
        const status=i=>d.seen[i]===2?'Распознано':d.seen[i]?'Ответ получен':d.config[i]&6?'Нет ответа':
            d.config[i]?'Есть описание':!ok?'Нет данных':d.codes[i]?'Только в каталоге':'Не найдено';
        const pairs=[[0,3],[1,4],[2,5],[6,7],[10,11],[12,13]];
        ['Подогрев','Вентиляция','Массаж','Регулировки кресла','Память','Дополнительные функции'].forEach((label,i)=>{
            const [a,b]=pairs[i];
            row(i,label,status(a),status(b),d.seen[a]?green:grey,d.seen[b]?green:grey);
        });
        footer(catalog[d.catalog]+'   ·   Ответы за 8 секунд. При отсутствии ответа функция всё ещё может быть доступна.',ok?grey:amber);
    }else if(tab===1){
        columns('Привод по данным Comfort','Водитель','Пассажир');
        const name=(i,k)=>{
            const side=c.sides&&c.sides[i];
            if(!side||side.state!=='ok')return 'Нет данных';
            return side.counts&(1<<k)?'Есть показание':side.axes&(1<<k)?'В списке':'Нет данных';
        };
        ['Продольное положение','Высота сиденья','Наклон спинки','Наклон подушки','Подголовник'].forEach((label,i)=>{
            const a=name(0,i),b=name(1,i);
            row(i,label,a,b,a==='Нет данных'?grey:green,b==='Нет данных'?grey:green);
        });
        const extra=i=>['STV','LBV','LKV'].filter((_,k)=>name(i,k+5)!=='Нет данных').join('   ')||'—';
        row(5,'Другие коды приводов',extra(0),extra(1),blue,blue);
        const reason={busy:'Кресло занято',stationary:'Стоянка не подтверждена',offline:'Служба Comfort недоступна',
            denied:'Нет доступа к Comfort',idle:'Повторите через 20 секунд',timeout:'Нет ответа Comfort'};
        footer(c.state==='snapshot'?(d.cached?'Предыдущий снимок Comfort':'Снимок Comfort')+'   ·   Время замера неизвестно. Движение не проверялось.':
            (reason[c.state]||'Нет данных Comfort')+'   ·   Проверьте службу и повторите на стоянке.',c.state==='snapshot'?grey:amber);
    }else if(tab===2){
        columns('Функция','Источник','Что найдено');
        zones.forEach((name,i)=>row(i,name,'Каталог MGU',d.hints&(1<<i)?'Похожее название':'Не определено',grey,d.hints&(1<<i)?blue:grey));
        row(4,'Лёгкий выход','Comfort',c.exitInfo?'Есть настройка':'Не определено',grey,c.exitInfo?green:grey);
        row(5,'Рулевая колонка','Comfort',c.wheel?'Есть признак':'Не определено',grey,c.wheel?green:grey);
        footer(catalog[d.catalog]+'   ·   Похожее название требует сверки. Отсутствие данных не исключает опцию.',ok?grey:amber);
    }else if(tab===3){
        columns('Возможная команда','В каталоге MGU','В приложении');
        const groups=[[14,19],[14,20],[15],[16],[17],[18]];
        ['Подогрев','Вентиляция','Массаж водителя','Массаж пассажира','Память кресла','Чтение положения'].forEach((s,i)=>{
            const list=groups[i],flag=list.some(k=>d.codes[k]&24),desc=list.some(k=>d.codes[k]);
            row(i,s,!ok?'Нет данных':flag?'Есть описание':desc?'Только поле':'Не найдено',i===5?'Не запрашивалось':i===4?'Заблокировано':'Проверка при входе',flag?blue:grey,i===5?grey:amber);
        });
        footer(catalog[d.catalog]+'   ·   Описание команды не подтверждает право её выполнить.',ok?grey:amber);
    }else{
        drawCode(cv,d);
        text('Отчёт о проверке',620,202,36);
        text(catalog[d.catalog],620,252,26,ok?green:amber);
        text('Передние сигналы   '+d.seen.filter(Boolean).length+' из 14',620,292,25,blue);
        text('Задний подогрев и последняя попытка включены в отчёт.',620,327,22,grey);
        text('Сфотографируйте код целиком и пришлите в чат.',620,357,26);
        text('Внутри только результаты проверки. Без VIN,',620,410,24,grey);
        text('координат и положений кресел. Отправки в сеть нет.',620,446,24,grey);
    }
    return {hits};
}
module.exports={draw};
