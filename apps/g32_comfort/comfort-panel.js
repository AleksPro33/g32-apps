'use strict';
const {AXES} = require('./comfort-probe');
const labels = ['Вперёд и назад','Высота сиденья','Наклон спинки','Наклон подушки','Подголовник'];
const owners = ['Водитель','Пассажир'];
const blue='#65c9ff', green='#71e7c2', white='#eff6ff', muted='#a5bdd4', amber='#ffc583';
const errors = {
    idle:'Проверка двух передних кресел', reading:'Получаем ответ Comfort…',
    busy:'Служба занята', stationary:'Comfort не подтвердил P и 0 км/ч',
    unavailable:'Не удалось обновить положения кресел',
    timeout:'Comfort не ответил вовремя', lost:'Соединение прервано',
    invalid:'Не удалось разобрать ответ', denied:'Нет доступа к службе Comfort',
    offline:'Служба Comfort недоступна', expired:'Срок показа снимка истёк'
};
const states = {waiting:'Ожидание',silent:'Нет ответа',empty:'Не найдены',error:'Ошибка опроса',invalid:'Ошибка данных'};

function panel(cv,text,hit,probe,details) {
    const ready=probe.state==='snapshot';
    const center=(s,x,y,size,c)=>text(s,x,y,size,c,'center');
    function button(id,s,x,y,w,enabled,primary){
        cv.roundRect(x,y,w,59,10,!enabled?'#142231':primary?'#145888':'#172f47');
        center(s,x+w/2,y+39,26,enabled?(primary?white:blue):muted);
        if(enabled)hit(id,s,x,y,w,59);
    }
    function art(side){
        const x=side?1292:54;
        cv.sprite('B',x-24,112,'#235687a6',1.45);
        cv.sprite('F',x-18,423,'#328bda80',.82);
        cv.sprite(side?'T':'S',x,118,'#02050aec',.80*424/80);
        cv.sprite(side?'R':'L',x,118,'#d7eaff',.80);
    }
    if(!details){
        cv.roundRect(705,6,275,48,8,'#14304b');
        center('Тест касаний',842,39,25,blue);
        cv.roundRect(994,6,275,48,8,'#14304b');
        center('Перенос',1131,39,25,blue);
        cv.gradientRect(0,61,1600,458,[[0,'#070d16'],[.7,'#102038'],[1,'#070e18']]);
        art(0);art(1);
        button('demo','Открыть демо',25,450,296,true,false);
        const wait=probe.wait;
        const caption=probe.state==='reading'?'Проверяем…':wait?'Повтор через '+wait+' с':'Проверить оба кресла';
        button('probe',caption,1250,450,328,!wait&&probe.state!=='reading',true);
        if(ready)button('manual','Управление',826,69,240,true,true);
        if(ready)button('drive-codes','Данные приводов',1082,69,240,true,false);
        hit('input-test','Тест касаний',705,4,275,51);
        hit('transfer-open','Перенос',994,4,275,51);
    }
    if(!ready){
        const quiet=probe.state==='idle'||probe.state==='reading';
        center(errors[probe.state],800,212,38,quiet?white:amber);
        if(probe.state==='denied'||probe.state==='offline'||probe.state==='invalid'){
            center('Проверьте версию и состояние службы',800,277,28,muted);
            center('Comfort в MGU Store.',800,316,28,muted);
            center('Сохраните фото этого экрана.',800,365,25,blue);
        }else if(probe.state==='reading'){
            center('Ожидаем один снимок от службы.',800,289,28,muted);
        }else{
            center('Если «Сиденья» открыты, закройте их.',800,277,28,muted);
            center('Дождитесь остановки обоих кресел.',800,316,28,muted);
            center(details?'Откройте «Регулировки» для проверки.':'Нажмите «Проверить оба кресла».',800,365,26,blue);
        }
        if(!details)center('Проверка только читает данные.',800,489,24,blue);
        return;
    }
    const sides=probe.sides;
    if(details){
        const columns=[34,820];
        sides.forEach((s,i)=>{
            const x=columns[i], ok=s.state==='ok';
            cv.roundRect(x,149,750,351,14,'#101f31');
            text(owners[i],x+22,190,30,white);
            text(ok?'Привод  /  отсчёт датчика':states[s.state],x+723,189,23,ok?muted:amber,'right');
            if(!ok)return;
            AXES.forEach((code,n)=>{
                const u=x+24+Math.floor(n/4)*363,y=234+(n%4)*53;
                const count=s.drives[code];
                const title=code==='KHV'?'Подголовник':code==='LKV'&&i===0?'Верх спинки':code;
                text(title,u,y,title===code?26:20,count===undefined?muted:blue);
                const sample=s.samples&&s.samples[code];
                const dt=sample&&sample.at?Date.now()-sample.at:-1;
                const age=dt<0?'нет даты':dt<60000?Math.floor(dt/1000)+' с':dt<3600000?Math.floor(dt/60000)+' мин':'> 1 ч';
                const label=count===undefined?'—':count===null?'Без отсчёта':String(count)+' · '+(sample&&sample.error?'ошибка':age);
                text(label,u+311,y,22,count===undefined?muted:dt<0||dt>10000||sample.error?amber:green,'right');
            });
            text('Ответ Comfort '+probe.age+' с назад · рядом с отсчётом возраст замера',x+22,476,21,muted);
        });
        return;
    }
    text('Снимок Comfort  ·  '+probe.age+' с назад',348,108,27,blue);
    text('Регулировка',348,162,25,muted);
    sides.forEach((s,i)=>{
        const ok=s.state==='ok';
        center(ok?owners[i]:owners[i]+' · '+states[s.state],792+301*i,162,ok?26:21,ok?white:amber);
    });
    labels.concat('Другие приводы').forEach((label,n)=>{
        const y=202+43*n;
        if(n%2===0)cv.roundRect(331,y-30,928,42,6,'#16293e');
        text(label,348,y,25,white);
        sides.forEach((s,i)=>{
            const x=792+301*i;
            if(s.state!=='ok'){
                center('—',x,y,24,muted);
                return;
            }
            if(n===5){
                const extra=AXES.slice(5).filter(a=>s.drives[a]!==undefined).length;
                center(extra?'Ещё '+extra:'—',x,y,25,extra?blue:muted);
                return;
            }
            const value=s.drives[AXES[n]];
            const caption=value===undefined?'Нет данных':value===null?'Только привод':'Есть положение';
            center(caption,x,y,24,value===undefined?muted:value===null?blue:green);
        });
    });
    const hints={basic:'Память только для чтения. Для новых режимов нужна Comfort 0.6.17.',
        memory:'Для ручного выхода и «Джентльмена» нужна Comfort 0.6.17.',
        schema:'MGU не подтвердил формат данных о занятости. «Джентльмен» закрыт.',
        unknown:'Ручной выход поддерживается. Нет свежих данных о занятости кресла.',
        occupied:'По снимку кресло пассажира занято. «Джентльмен» заблокирован.',
        empty:'Служба поддерживает ручной выход и «Джентльмена».'};
    center(probe.inhibit==='fault'?'Проверьте привод и остановку кресла.':
        probe.inhibit==='returning'?'Ожидается возврат. Проверьте раздел «Память и выход».':hints[probe.support]||'Снимок службы Comfort.',790,463,22,blue);
    center('Данные могут быть сохранены ранее. Движение не проверялось.',790,496,21,muted);
}
module.exports=panel;
