'use strict';
const {groups,channels,status,value}=require('./button-light');
const qr=require('./kit/qr');
const state={loading:'Читаем каталог MGU…',missing:'Каталог не найден',denied:'Нет доступа к каталогу',format:'Формат неизвестен',
    large:'Каталог слишком большой',timeout:'MGU не ответил за 8 с',error:'Ошибка чтения каталога'};
const hints=['Кнопки, руль, переключатели','Регулятор и подсветка приборов','Цвет, RGB и оттенок','День и ночь, цвет панели'];
const rights=r=>r.access==='M'?'Метод':[['R','Чтение'],['E','События'],['W','Запись']].filter(p=>r.access.includes(p[0])).map(p=>p[1]).join(' / ')||'Описание';
function draw(c,lights,ui){
    const {txt,box,button,title,hit,ink,muted,blue,aqua,orange}=ui;
    const s=lights.s,d=s.cat,ok=d.state==='ok',count=ok?d.counts:[];
    const note=ok?(d.limited?'Частичная проверка':'Проверено')+'  ·  '+d.scanned+' полей и методов':state[d.state];
    function back(){button('back','Назад',38,432,275,68);}
    function arrow(x,y){c.polyline([[x-6,y-10],[x+4,y],[x-6,y+10]],3,aqua);}
    function pager(current,total){
        button('prev','Ранее',880,432,225,68,null,current===0);
        txt((current+1)+' / '+total,1219,475,26,ink,196,'center');
        button('next','Далее',1338,432,224,68,'sel',current>=total-1);
    }
    function reading(i){
        const r=s.live[i];
        return !r?'Пауза':r.value==null?status[r.state]:value(i,r.value);
    }
    if(s.mode==='qr'){
        if(!s.code)s.code=qr.encode(Buffer.from(s.pages[s.index],'utf8'),{ecl:'M'});
        const q=s.code,k=Math.floor(444/(q.size+8)),n=k*(q.size+8);
        const x=268-Math.floor(n/2),y=278-Math.floor(n/2);
        c.fillRect(x,y,n,n,'#ffffff');
        for(let j=0;j<q.size;j++)for(let i=0;i<q.size;i++){
            if(!q.get(i,j))continue;
            let end=i+1;
            while(end<q.size&&q.get(end,j))end++;
            c.fillRect(x+k*(4+i),y+k*(4+j),(end-i)*k,k,'#000000');i=end-1;
        }
        const detail=s.detail||s.cat.rows[s.index-1];
        txt('Подсветка кнопок   /   QR-отчёт',548,107,38,ink,990,'left',true);
        txt(detail?'Описание сигнала':'Сводка проверки',548,163,28,aqua,980);
        txt(detail?detail.name:note,548,216,31,ink,975,'left',true);
        txt(detail?rights(detail):'Первый код содержит результаты и ручные отметки.',548,268,25,muted,980);
        txt('На стоянке сфотографируйте код целиком.',548,341,26,ink,980);
        txt('Снимок зафиксирован. Автоматической отправки нет.',548,378,23,muted,980);
        button('back','Вернуться',548,432,292,68);
        pager(s.index,s.pages.length);
    }else if(s.mode==='visual'){
        title('Климат   /   сравнение на стоянке','Общий режим MGU   ·   '+reading(0));
        const comparison=j=>s.notes.some(row=>row[j]==='?')?'нужны обе отметки':
            s.notes[0][j]===s.notes[1][j]?'цвет совпал':'цвет различается';
        txt('По вашим отметкам   /   дисплей — '+comparison(0)+'   ·   клавиши — '+comparison(1),42,147,25,muted,1500);
        ['День','Ночь'].forEach((caption,i)=>{
            const x=38+774*i;
            box(x,172,751,236);
            txt(caption,x+24,214,31,i?blue:orange,540,'left',true);
            ['Цифры','Клавиши'].forEach((label,j)=>{
                const y=232+80*j;
                txt(label,x+24,y+39,26,ink,158);
                ['Белые','Оранжевые','Не знаю'].forEach((name,b)=>{
                    const val='WO?'[b];
                    button('mark'+i+j+val,name,x+179+b*186,y,177,62,s.notes[i][j]===val?'sel':null);
                });
            });
        });
        back();button('reset','Сбросить отметки и счётчики',340,432,745,68);
        button('report','QR-отчёт',1112,432,450,68,'main',d.state==='loading');
    }else if(s.mode==='detail'){
        const r=s.detail;
        title('Описание в каталоге',rights(r));
        box(38,124,1524,282);
        [r.iface,r.name,'Тип   /   '+(r.type||'не указан'),'Совпадения   /   '+(r.hits.join(' · ')||'в названии'),
            'Значения   /   '+(r.values.join(' · ')||'не перечислены')].forEach((v,i)=>txt(v,65,161+46*i,i===1?29:24,i===1?aqua:ink,1466,'left',i===1));
        txt('Права указаны по описанию MGU. Команды не выполнялись. Поддержка RGB не установлена.',65,385,23,orange,1466);
        back();button('report','QR этого сигнала',1060,432,502,68,'main');
    }else if(s.mode==='list'){
        const rows=lights.filtered();
        title('Каталог   /   '+groups[s.group],rows.length+' совпадений'+(d.limited?'   ·   частично':''));
        rows.slice(s.offset,s.offset+4).forEach((r,i)=>{
            const y=119+i*75;
            box(38,y,1524,69);hit('item'+i,38,y,1524,69);
            txt(r.name,59,y+30,26,ink,1040,'left',true);
            txt(r.iface,59,y+56,21,muted,1040);
            txt(rights(r),1494,y+43,23,aqua,370,'right');
            arrow(1528,y+34);
        });
        back();txt('Описание само по себе не подтверждает доступ.',350,475,22,muted,490);
        pager(Math.floor(s.offset/4),Math.ceil(rows.length/4));
    }else{
        title('Подсветка кнопок',note);
        txt('Совпадения в каталоге MGU',42,145,25,muted,680);
        txt('Показания автомобиля',982,145,25,muted,440);
        txt('Изменений',1542,145,21,muted,153,'right');
        groups.forEach((g,i)=>{
            const x=38+461*(i%2),y=163+117*Math.floor(i/2);
            const enabled=ok&&d.rows.some(r=>r.bits&(1<<i));
            box(x,y,447,105,enabled?'#103744':'#102337');
            if(enabled)hit('group'+i,x,y,447,105);
            txt(g,x+21,y+43,28,ink,305,'left',true);
            txt(hints[i],x+21,y+81,21,muted,401);
            txt(ok?String(count[i]):'—',x+394,y+45,31,enabled?aqua:muted,87,'right',true);
            if(enabled)arrow(x+419,y+35);
        });
        channels.forEach((ch,i)=>{
            const y=163+i*77,r=s.live[i];
            box(966,y,596,68);
            txt(ch[2],985,y+42,24,ink,210);
            txt(reading(i),1360,y+42,25,r&&r.value!=null?aqua:muted,236,'center',true);
            txt(r&&r.value!=null?String(r.changes):'—',1528,y+42,25,blue,75,'right');
        });
        txt('На стоянке измените яркость колёсиком. Справа показан свет салона. Поддержка RGB у клавиш не подтверждена.',42,418,22,muted,1510);
        button('refresh','Обновить',38,439,396,63,null,d.state==='loading');
        button('visual','Сравнить день и ночь',451,439,652,63,'sel');
        button('report','QR-отчёт',1120,439,442,63,'main',d.state==='loading');
    }
}
module.exports={draw};
