'use strict';
const Studio=require('./studio');
const qr=require('./kit/qr');
const {known}=require('./turn-catalog');
const report=require('./turn-report');
const white='#f6f9ff',ice='#61daff',dim='#afc1d5',green='#59e4b7',gold='#ffc468';
const texts={ok:'Каталог MGU прочитан',missing:'Файл каталога не найден',denied:'Нет доступа к каталогу',
    large:'Размер каталога выше 24 МиБ',format:'Формат каталога не распознан',timeout:'Время проверки истекло',error:'Ошибка чтения каталога'};
const access=n=>n==null?'Нет данных':['Нет поля','Описание','','Чтение','','События','','Оба способа'][n];
const kind=['','Направление','Ритм ламп','Возможный сигнал','Аварийка'];
const label={literal:true},mid={literal:true,align:'center'};
function code(cv,state){
    if(!state.code)state.code=qr.encode(Buffer.from(report.encode(state.data,state.frame),'ascii'),{ecl:'M'});
    const q=state.code,step=Math.floor(380/(q.size+8)),size=step*(q.size+8);
    const x=224-Math.floor(size/2),y=242-Math.floor(size/2);
    cv.fillRect(x,y,size,size,'#ffffff');
    for(let b=0;b<q.size;b++)for(let a=0;a<q.size;a++){
        if(!q.get(a,b))continue;
        let end=a+1;
        while(end<q.size && q.get(end,b))end++;
        cv.fillRect(x+(a+4)*step,y+(b+4)*step,(end-a)*step,step,'#000000');
        a=end-1;
    }
}
function draw(cv,ui){
    const state=ui.state,d=state.data,s=state.frame;
    const {keycap}=Studio.keys(cv,ice);
    const button=(id,x,w,name,fn,active)=>{
        keycap('catalog-'+id,x,446,w,60,fn,active);
        cv.text(name,x+w/2,485,23,fn?active?ice:white:'#718197',mid);
    };
    const fit=(str,x,y,w,size,c)=>{
        let t=String(str).replace(/[\x00-\x1f]/g,' ').slice(0,200);
        if(cv.textWidth(t,size,label)>w){
            while(t && cv.textWidth(t+'…',size,label)>w)t=t.slice(0,-1);
            t+='…';
        }
        cv.text(t,x,y,size,c,label);
    };
    cv.roundRect(0,36,1600,484,0,'#060a10');
    button('back',22,377,state.more?'К QR-отчёту':'К диагностике',ui.back,false);
    if(!d){
        cv.text('Проверка каталога MGU',800,218,35,white,mid);
        cv.text('Сравниваем описания сигналов с доступом G32 Light',800,272,25,ice,mid);
        cv.text('Только чтение   ·   до 8 секунд',800,324,21,dim,mid);
        return;
    }
    const ok=d.status==='ok',list=d.candidates;
    const title=texts[d.status]+(d.limited?'  ·  поиск ограничен':'');
    if(state.more){
        const page=state.page, pages=Math.max(1,Math.ceil(list.length/4));
        cv.text('Другие сигналы',30,82,32,white,label);
        fit('Совпадений '+list.length+'   ·   Описания из каталога, без проверки на машине',406,80,1135,22,dim);
        if(!list.length)cv.text(ok?'Других совпадений не найдено':title,800,250,27,ice,mid);
        list.slice(page*4,page*4+4).forEach((item,i)=>{
            const y=108+i*81;
            cv.card(22,y,1556,75,3,[[0,'#17212c'],[1,'#0e151e']]);
            fit(item.iface+'.'+item.name,44,y+30,1060,23,white);
            fit('Совпадение   '+item.member,44,y+58,1060,20,dim);
            fit(kind[item.kind],1140,y+30,400,23,ice);
            fit(item.event?'Событие':access(item.rights),1140,y+58,400,20,dim);
        });
        button('prev',802,254,'Назад',page?()=>ui.move(page-1):null,false);
        cv.text((page+1)+' / '+pages,1189,485,24,white,mid);
        button('next',1323,255,'Далее',page+1<pages?()=>ui.move(page+1):null,false);
        return;
    }
    code(cv,state);
    cv.text('G32 LIGHT   2.9.11',457,81,27,white,label);
    fit(title,757,81,793,24,ok?green:gold);
    const columns=[457,872,1107,1356];
    ['Источник','Каталог MGU','Приложение','Приём'].forEach((t,i)=>cv.text(t,columns[i],127,21,dim,label));
    const rows=s.rows.concat({access:s.vehicle});
    known.forEach(([iface,name],i)=>{
        const y=141+44*i,r=rows[i],a=r.access,live=a.events||a.reads;
        const issue=report.issue(r);
        cv.card(438,y,1130,41,2,[[0,'#16212d'],[1,'#101722']]);
        fit(iface.split('.').pop()+'.'+name,457,y+28,402,21,white);
        fit(access(d.codes[i]),872,y+28,218,21,dim);
        fit(access(d.config[i]),1107,y+28,222,21,ok && d.codes[i]!==d.config[i]?gold:ice);
        fit(live?'Есть данные':['Нет данных','Тайм-аут','Ошибка чтения','Нет подписки','Ошибка службы','Нет связи'][issue],
            1356,y+28,196,21,live?green:issue?gold:dim);
    });
    fit(list.length?'Кандидат   '+list[0].iface+'.'+list[0].name:
        ok?'Других совпадений в каталоге не найдено':'В QR доступны результаты приложения',457,392,1090,21,ice);
    fit((state.fixed?'Зафиксированный кадр. ':'Снимок данных. ')+'Сфотографируйте экран целиком. Отправки в сеть нет.',457,424,1100,20,dim);
    button('refresh',439,418,'Обновить отчёт',ui.refresh,false);
    button('more',875,703,'Другие сигналы  ·  '+(ok?list.length:'—'),ui.more,true);
}
module.exports={draw};
