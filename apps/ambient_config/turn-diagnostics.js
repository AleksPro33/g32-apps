'use strict';
const Studio=require('./studio');
const ice='#61daff', white='#f6f9ff', green='#59e4b7', dim='#afc1d5', gold='#ffc468', red='#ff817d';
const label={literal:true},mid={literal:true,align:'center'},right={literal:true,align:'right'};
const sides={left:'Левый',right:'Правый',both:'Обе стороны'};
const service={online:'Доступна',offline:'Недоступна',error:'Ошибка службы',unknown:'Нет подтверждения'};
const subscription={ok:'Вызов выполнен',pending:'Вызов начат',failed:'Ошибка вызова',
    skipped:'Пропущен',unknown:'Нет сведений'};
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
    if(s.side)return (s.stalks.some(r=>r.active)?'Рычаг · ':'Сейчас · ')+sides[s.side];
    if(s.stalks.some(r=>r.left||r.right))return 'Получен сигнал рычага · см. «Подписки Light»';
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
    const scan=s.fields,all=ui.explore==='all';
    const heading=ui.subscriptions?'Подписки Light':ui.path?'Параметр BMW':ui.explore?(all?'Все поля света':'Поиск изменений'):
        selected?selected.field:'Диагностика поворотников';
    const stats='Полей '+scan.all.length+'   ·   Со значением '+scan.seen+'   ·   Изменились '+scan.changed.length;
    cv.text(heading,30,79,31,white,label);
    fit(ui.subscriptions?'Вызов подписки и получение события проверяются отдельно':ui.explore?stats+(scan.limited?'   ·   Список ограничен':''):selected?(selected.i<2?'Направление поворота':'Ритм ламп')+'   /   '+status[selected.status]:explain(s),
        497,77,820,24,s.side?green:ice);
    cv.circle(1362,68,6,ui.frozen?gold:green);
    cv.text(ui.frozen?'Кадр зафиксирован':'Наблюдение',1381,76,21,ui.frozen?gold:green,label);
    const title=(x,v)=>cv.text(v,x,123,20,dim,label);
    const card=i=>{
        const y=137+i*73;
        cv.card(22,y,1556,69,3,[[0,'#17212c'],[1,'#0e151e']]);
        return y;
    };
    const button=(id,x,w,name,fn,active)=>{
        keycap('diag-'+id,x,446,w,60,fn,active);
        cv.text(name,x+w/2,485,24,!fn?'#78889a':active?ice:white,mid);
    };
    if(ui.subscriptions){
        title(44,'Источник BMW');title(428,'Служба Light');title(725,'Подписка');
        title(1040,'События');title(1210,'Первое событие');
        s.rows.slice(0,2).forEach((r,i)=>{
            const a=r.access,e=a.firstEvent,y=137+i*99;
            const online=a.service==='online',ok=a.subscription==='ok';
            cv.card(22,y,1556,95,4,[[0,'#1a2636'],[1,'#0e151e']]);
            fit(r.field,44,y+41,365,23,white);
            fit(service[a.service]||service.unknown,428,y+41,280,23,online?green:a.service==='error'?red:gold);
            fit(subscription[a.subscription]||subscription.unknown,725,y+41,300,23,ok?ice:a.subscription==='failed'?red:gold);
            fit(String(a.events),1040,y+41,150,26,a.events?green:gold);
            fit(e?describe(e):'Нет событий',1210,y+41,340,23,e?green:dim);
            fit('Чтений '+a.reads+'   ·   '+(e?age(s.now-e.time):'—'),1210,y+78,340,20,dim);
            const hint=a.error || (e?e.key+' = '+e.code:a.subscription==='skipped'?'Вызов подписки пропущен для этого поля':
                ok?'Вызов завершён. BMW пока не прислала событие.':'Получение событий пока не подтверждено');
            fit(hint,44,y+78,1130,21,a.error?red:e?ice:dim);
        });
        s.stalks.forEach((r,i)=>{
            const x=22+782*i;
            cv.card(x,335,774,94,4,[[0,r.active?'#104858':'#142c3c'],[1,'#0e151e']]);
            fit(i?'Рычаг · Complete':'Рычаг · основной',x+21,369,285,23,white);
            fit(subscription[r.subscription],x+317,369,257,21,r.subscription==='failed'?red:ice);
            fit('Событий '+r.events,x+585,369,174,20,r.events?green:dim);
            fit('Левый  '+(r.left?'получен':'—'),x+21,407,216,21,r.left?green:dim);
            fit('Правый  '+(r.right?'получен':'—'),x+250,407,229,21,r.right?green:dim);
            fit(r.active?'Управляет подсветкой':r.invalid?'Есть другие коды':'',x+483,407,280,19,r.active?green:gold);
        });
        button('back',22,360,'К источникам',ui.back,false);
        button('freeze',394,384,ui.frozen?'Продолжить':'Зафиксировать',ui.freeze,false);
        button('clear',790,354,'Сбросить данные',ui.clear,false);
        button('catalog',1156,422,'Каталог и QR',ui.catalog,true);
        return;
    }
    if(ui.explore){
        const rows=all?scan.all:scan.changed;
        const pages=Math.max(1,Math.ceil(rows.length/4)), page=Math.min(ui.page,pages-1);
        const detail=ui.path && scan.all.find(r=>r.path===ui.path);
        const val=x=>x===undefined?'—':x;
        const split=(str,x,y,w,c)=>{
            let a=0,b=str.length+1;
            while(a+1<b){const m=(a+b)>>1;if(cv.textWidth(str.slice(0,m),21,label)<w)a=m;else b=m;}
            fit(str.slice(0,a),x,y+29,w,21,c);
            if(a<str.length)fit(str.slice(a),x,y+55,w,21,dim);
        };
        if(detail){
            title(44,'Путь и значения');
            fit('Изменений '+detail.count+'    ·    Возвратов к исходному '+detail.returns,410,123,1110,21,dim);
            const values=[['Поле BMW',detail.path],['Исходное',val(detail.first)],
                ['Предыдущее',val(detail.previous)],['Последнее',val(detail.last)]];
            values.forEach((v,i)=>{
                const y=card(i);
                cv.text(v[0],44,y+41,23,white,label);
                split(v[1],314,y,1220,i===3?green:ice);
            });
        }else if(!rows.length){
            cv.text(all?'Нет доступных описаний и значений':scan.seen?'Изменений пока нет':'Ждём значения BMW',800,223,32,white,mid);
            cv.text(all?'Поля появятся после ответа автомобиля':'На стоянке включите поворотник и выключите его',800,280,25,ice,mid);
            cv.text('Поиск идёт автоматически. Экранные пробы не учитываются.',800,331,21,dim,mid);
        }else{
            title(44,'Поле BMW');title(811,'Было');title(1080,'Сейчас');title(1350,'Изменений');
            rows.slice(page*4,page*4+4).forEach((r,i)=>{
                const y=card(i),k=r.path.indexOf('.',r.path.indexOf('.')+1);
                target('diag-field-'+i,22,y,1556,69,()=>ui.inspect(r.path));
                fit(k<0?r.path:r.path.slice(k+1),44,y+29,743,23,white);
                fit(k<0?(r.access||'Данные BMW'):r.path.slice(0,k),44,y+55,743,18,dim);
                fit(val(r.previous===undefined?r.first:r.previous),811,y+41,245,21,dim);
                fit(r.seen?r.last:'Нет данных',1080,y+41,245,21,r.seen?ice:dim);
                fit(String(r.count),1350,y+29,159,23,r.count?green:dim);
                fit(r.returns?'Возвратов '+r.returns:r.seen?'Наблюдение':'По схеме',1350,y+55,173,18,dim);
                cv.polyline([[1540,y+26],[1549,y+34],[1540,y+42]],3,dim);
            });
        }
        button('back',22,237,detail?'К списку':'К источникам',ui.back,false);
        button('freeze',270,282,ui.frozen?'Продолжить':'Зафиксировать',ui.freeze,true);
        if(!detail){
            button('filter',563,310,all?'Только изменения':'Все поля света',()=>ui.openFields(all?'changes':'all'),false);
            button('prev',884,205,'Назад',page>0?()=>ui.move(page-1):null,false);
            cv.text((page+1)+' / '+pages,1227,485,24,white,mid);
            button('next',1367,211,'Далее',page+1<pages?()=>ui.move(page+1):null,false);
        }else fit('Изменение само по себе не подтверждает направление поворота',600,484,960,22,dim);
        return;
    }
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
            (selected.i<2?(subscription[a.subscription]||subscription.unknown)+'  ·  Служба Light  /  '+(service[a.service]||service.unknown):
            a.events?'Получены уведомления BMW':a.notifier?'Уведомления предусмотрены конфигурацией':'В описании поля нет уведомлений'),!!a.error);
        line(1,'Прямое чтение','Чтений '+a.reads+(selected.i>=2?'  ·  до 3000 мс':''),a.readError ||
            (!a.getter?'В описании поля нет чтения':a.available===false?'Сервис недоступен':
            a.reads?'Получен ответ BMW':'Ожидание ответа BMW'),!!a.readError);
        line(2,selected.i<2?'Направление':'Ритм ламп','Последнее значение',
            selected.last?selected.last.key+' = '+selected.last.code:
            selected.i<2?'Проверяем activeFunctionIndicateDirection и controlIndicateDirection':'Без направления лампы не запускают мигание');
        line(3,'Vehicle2 · проверка','Чтений '+v.reads+'  ·  Событий '+v.events,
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
    if(selected){
        button('back',22,327,'Все источники',ui.back,false);
        button('freeze',360,336,ui.frozen?'Продолжить':'Зафиксировать',ui.freeze,true);
        button('history',707,300,ui.history?'По сторонам':'История значений',ui.toggle,false);
        button('access',1018,560,ui.access?'Значения по сторонам':'Доступ и ошибки',ui.showAccess,ui.access);
    }else{
        button('back',22,199,'К настройкам',ui.back,false);
        button('freeze',230,222,ui.frozen?'Продолжить':'Зафиксировать',ui.freeze,false);
        button('clear',461,153,'Сбросить',ui.clear,false);
        button('all',623,153,'Все поля',()=>ui.openFields('all'),false);
        button('search',785,243,'Изменения · '+scan.changed.length,()=>ui.openFields('changes'),false);
        button('subscriptions',1037,273,'Подписки Light',ui.showSubscriptions,true);
        button('catalog',1319,259,'Каталог и QR',ui.catalog,true);
    }
}
module.exports={draw,describe,explain};
