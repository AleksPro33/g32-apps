'use strict';
const Studio=require('./studio');
const ice='#61daff', white='#f6f9ff', green='#59e4b7', dim='#afc1d5', gold='#ffc468', red='#ff817d';
const label={literal:true},mid={literal:true,align:'center'},right={literal:true,align:'right'};
const sides={left:'Левый',right:'Правый',both:'Обе стороны'};
const status={
    pending:'Подключение',waiting:'Ждём данные',data:'Есть данные',offline:'Сервис недоступен',
    failed:'Ошибка подписки',error:'Ошибка сервиса',config:'Нет конфигурации',
    missing:'Нет поля в MGU',notifier:'Нет уведомлений',read:'Прямое чтение',readError:'Ошибка чтения'
};
function age(ms){
    const sec=Math.max(0,Math.floor(ms/1000));
    return sec<1?'сейчас':sec<60?sec+' с назад':sec<3600?Math.floor(sec/60)+' мин назад':Math.floor(sec/3600)+' ч назад';
}
function describe(e){
    if(!e)return 'Нет данных';
    if(e.reason==='off')return 'Выключено';
    if(e.reason==='empty')return 'Нет значения поля';
    if(e.reason==='unknown')return 'Код не распознан';
    return sides[e.side]+(e.reason==='away'?' · пауза':e.reason==='lampOnly'?' · без направления':'');
}
function explain(s){
    if(s.away)return 'Управление на паузе · автомобиль неактивен';
    if(!s.enabled)return 'Мигание дверей выключено в сохранённых настройках';
    if(s.held)return 'Обновление подсветки приостановлено';
    if(s.blind)return 'Доступен только общий цвет салона';
    if(s.side)return 'Сейчас · '+sides[s.side];
    const seen=r=>r.left||r.right||r.both;
    if(s.rows.slice(0,2).some(seen))return 'Сейчас нет поворота · показаны последние коды';
    if(s.rows.slice(2).some(seen))return 'Есть вспышки ламп · направление не распознано';
    if(s.rows.slice(0,2).some(r=>r.other))return 'Проверьте код направления · откройте строку';
    return 'Ожидание поворота';
}
function draw(cv,ui){
    const s=ui.snapshot, selected=s.rows[ui.row], {keycap,target}=Studio.keys(cv,ice);
    const fit=(str,x,y,w,size,c)=>{
        let v=String(str).replace(/[\x00-\x1f]/g,' ').slice(0,384);
        if(cv.textWidth(v,size,label)>w){
            let a=0,b=v.length;
            while(a+1<b){const m=(a+b)>>1;if(cv.textWidth(v.slice(0,m)+'…',size,label)<=w)a=m;else b=m;}
            v=v.slice(0,a)+'…';
        }
        cv.text(v,x,y,size,c,label);
    };
    cv.roundRect(0,36,1600,484,0,'#060a10');
    cv.text(selected?selected.field:'Диагностика поворотников',30,79,31,white,label);
    fit(selected?(selected.i<2?'Направление поворота':'Ритм ламп')+'   /   '+status[selected.status]:explain(s),
        497,77,820,24,s.side?green:ice);
    cv.circle(1362,68,6,ui.frozen?gold:green);
    cv.text(ui.frozen?'Кадр зафиксирован':'Наблюдение',1381,76,21,ui.frozen?gold:green,label);
    const title=(x,v)=>cv.text(v,x,123,20,dim,label);
    const card=i=>{
        const y=137+i*73;
        cv.card(22,y,1556,69,3,[[0,'#17212c'],[1,'#0e151e']]);
        return y;
    };
    if(!selected){
        title(44,'Источник BMW');title(423,'Приём');title(730,'Последнее значение');
        title(1092,'Левый · код');title(1324,'Правый · код');
        s.rows.forEach(r=>{
            const y=card(r.i), c=r.status==='data'||r.status==='read'?green:r.status==='pending'||r.status==='waiting'?dim:r.status==='failed'||r.status==='error'||r.status==='readError'?red:gold;
            target('diag-row-'+r.i,22,y,1556,69,()=>ui.select(r.i));
            cv.text(r.field,44,y+30,24,white,label);
            cv.text(r.i<2?'Light   /   Направление':(r.i===2?'Light':'CDS2')+'   /   Ритм ламп',44,y+55,18,dim,label);
            cv.circle(429,y+22,5,c);cv.text(status[r.status],446,y+29,22,c,label);
            fit('Событий '+r.access.events+'  ·  Чтений '+r.access.reads,423,y+55,294,18,dim);
            fit(describe(r.last),730,y+29,350,22,white);
            fit(r.last?(r.last.code==='undefined'?r.last.raw:r.last.code):'—',730,y+55,345,19,dim);
            for(const pair of [['left',1092],['right',1324]]){
                const e=r[pair[0]], x=pair[1];
                fit(e?e.code:'—',x,y+(e?29:41),204,21,e?ice:dim);
                if(e)cv.text(age(s.now-e.time),x,y+55,18,dim,label);
            }
            cv.polyline([[1540,y+26],[1549,y+34],[1540,y+42]],3,dim);
        });
    }else if(ui.access){
        const a=selected.access,v=s.vehicle;
        const line=(i,name,info,value,bad)=>{
            const y=card(i);
            fit(name,44,y+30,350,23,white);
            fit(info,44,y+55,350,18,dim);
            const text=String(value);
            let n=0;
            while(n<text.length && cv.textWidth(text.slice(0,n+1),20,label)<1110)n++;
            fit(text.slice(0,n),420,y+30,1126,20,bad?red:ice);
            fit(text.slice(n),420,y+55,1126,20,bad?red:dim);
        };
        title(44,'Доступ к сигналам');title(420,'Состояние и последняя ошибка');
        line(0,'Подписка','Событий '+a.events,a.error ||
            (a.events?'Получены уведомления BMW':a.notifier?'Уведомления предусмотрены конфигурацией':'В описании поля нет уведомлений'),!!a.error);
        line(1,'Прямое чтение','Чтений '+a.reads,a.readError ||
            (!a.getter?'В описании поля нет чтения':a.available===false?'Сервис недоступен':
            a.reads?'Получен ответ BMW':'Ожидание ответа BMW'),!!a.readError);
        line(2,selected.i<2?'Направление':'Ритм ламп','Последнее значение',
            selected.last?selected.last.key+' = '+selected.last.code:
            selected.i<2?'Проверяем activeFunctionIndicateDirection и controlIndicateDirection':'Без направления лампы не запускают мигание');
        line(3,'Vehicle2 · проверка','statusLightStatus  ·  Чтений '+v.reads,
            v.readError||v.error||v.sample||(!v.getter?'Чтение недоступно':v.available===false?'Сервис недоступен':'Ожидание ответа BMW'),!!(v.error||v.readError));
    }else{
        title(44,ui.history?'Последние изменения':'Событие');title(368,'Обработка');title(752,'Исходные данные BMW');
        const r=selected;
        const extra=!r.other || (r.both && r.both.time>r.other.time)?r.both:r.other;
        const items=ui.history?[0,1,2,3].map(i=>[i?'Ранее · '+i:'Последнее',r.history[i]]):
            [['Последнее',r.last],['Левый поворот',r.left],['Правый поворот',r.right],
            [extra && extra.side==='both'?'Обе стороны':'Другой код',extra]];
        items.forEach((pair,i)=>{
            const y=card(i),e=pair[1];
            cv.text(pair[0],44,y+30,23,white,label);
            cv.text(e?age(s.now-e.time):'—',44,y+55,19,dim,label);
            fit(describe(e),368,y+30,367,22,e?ice:dim);
            const hint=!e?'—':e.key==='controlIndicateDirection'?'Запасное поле BMW':e.reason==='lampOnly'?'Только ритм · нет команды':
                e.reason==='away'?'Управление приостановлено':e.reason==='unknown'||e.reason==='empty'?'Проверьте формат поля':
                e.reason==='off'?'Сигнал отключён':r.i<2?'Код направления':'Код лампы';
            fit(hint,368,y+55,365,19,dim);
            const raw=e?e.raw:'—';
            let split=0;
            while(split<raw.length && split<95 && cv.textWidth(raw.slice(0,split+1),20,label)<790)split++;
            fit(raw.slice(0,split),752,y+30,793,20,white);
            fit(raw.slice(split),752,y+55,793,20,dim);
        });
    }
    const button=(id,x,w,name,fn,active)=>{
        keycap('diag-'+id,x,446,w,60,fn,active);
        cv.text(name,x+w/2,485,24,active?ice:white,mid);
    };
    button('back',22,327,selected?'Все источники':'К настройкам',ui.back,false);
    button('freeze',360,336,ui.frozen?'Продолжить':'Зафиксировать',ui.freeze,true);
    if(!selected)button('clear',707,300,'Сбросить данные',ui.clear,false);
    else button('history',707,300,ui.history?'По сторонам':'История значений',ui.toggle,false);
    if(selected)button('access',1018,560,ui.access?'Значения по сторонам':'Доступ и ошибки',ui.showAccess,ui.access);
    else cv.text(ui.frozen?'На экране снимок · приём данных продолжается':'Нажмите на строку для проверки доступа и ошибок',1570,483,21,dim,right);
}
module.exports={draw,describe,explain};
