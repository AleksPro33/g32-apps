'use strict';
const {asOf}=require('./suite-catalog');
const time=t=>[t.getHours(),t.getMinutes(),t.getSeconds()].map(x=>('0'+x).slice(-2)).join(':');
function draw(c,s,ui){
    const {txt,box,button,title,ink,muted,blue,aqua,orange}=ui;
    const v=s.suite.state,rows=v.rows;
    const apps=rows.filter(x=>x.kind==='app'),tools=rows.filter(x=>x.kind==='tool');
    const read=rows.filter(x=>x.current).length;
    const overview=v.group==='overview';
    title('Моя G32   /   630d xDrive',v.busy?'Чтение версий…':'Версии на диске   ·   '+(v.at?time(new Date(v.at)):'Нет данных'));
    [['overview','Сводка'],['tool','Службы   '+tools.length],['app','Программы   '+apps.length],['updates','Обновления']].forEach((a,i)=>{
        button(a[0],a[1],40,124+77*i,276,65,v.group===a[0]?'sel':'');
    });
    button('reload','Перечитать',40,446,276,65,'main',v.busy);
    if(overview){
        const snap=s.trips.snapshot(),ages=snap.ageMs.filter(x=>x!==null);
        const channels=require('./passive').channels.length;
        const issues=rows.filter(x=>x.low).length,unknown=rows.filter(x=>x.unknown&&!x.low).length;
        const lower=rows.filter(x=>x.diff!==null&&x.diff<0&&x.source!=='снимок').length;
        const tile=(i,label,val,note,col)=>{
            const x=342+i%3*410,y=i<3?124:287;
            box(x,y,398,150);
            txt(label,x+21,y+35,23,muted,355);
            txt(val,x+21,y+84,32,col||ink,355,'left',true);
            txt(note,x+21,y+126,22,muted,355);
        };
        tile(0,'Версии на ГУ',v.busy?'Чтение…':read+' из '+rows.length,read?'Ниже версии G32 / ID7   '+lower:'Нет прочитанных версий',read?aqua:muted);
        tile(1,'Зависимости пакетов',issues?'Ниже минимума   '+issues:unknown?'Нет полной сверки':'Минимум соблюдён',
            'Без полной проверки   '+unknown,issues?orange:unknown?muted:aqua);
        tile(2,'Сбор сигналов BMW',snap.running?'Каналы   '+ages.length+' / '+channels:snap.locked?'Заблокирован':'Выключен',
            snap.running?(ages.length?'Последний ответ   '+Math.floor(Math.min.apply(null,ages)/1000)+' с назад':'Ждём ответ'):'Записей   '+snap.all.length,snap.running?blue:ink);
        tile(3,'Comfort   /   4UR',v.ambient,'Статус подсветки до 3 с',v.ambient==='Данные устарели'?orange:ink);
        tile(4,'Uplink',v.links.uplink,v.links.source);
        const vpn=v.links.vpn.split(' · ');
        tile(5,'Tailscale',vpn.length>1?vpn[vpn.length-2]:vpn[0],vpn.length>1?'Соединение не проверено':'Статус сокета');
        button('trips','К сбору данных',341,451,306,60);
        button('health','История состояния',665,451,343,60);
        txt('Сбор включается отдельно',1560,489,22,muted,527,'right');
        return;
    }
    const list=s.suite.list(),updates=v.group==='updates';
    if(updates&&!list.length){
        box(340,124,1220,313);
        txt(v.busy?'Чтение версий…':read?'Среди прочитанных версий нет отставаний от сборки':'Пока нечего сравнивать',370,225,32,ink,1150);
        txt('Проверено '+read+' из '+rows.length+'. Доступность обновлений проверьте в MGU Store.',370,296,25,muted,1150);
        return;
    }
    for(const a of [['Компонент',350],['На ГУ',658],['Ориентир',810],['Сравнение',1050],['Зависимости',1280]])txt(a[0],a[1],143,21,muted);
    list.slice(v.page*5,v.page*5+5).forEach((r,i)=>{
        const y=156+i*57;
        box(340,y,1220,52,i%2?'#0c1c2d':'#102337');
        txt(r.name,354,y+34,23,ink,282);
        txt(r.current||'—',658,y+34,24,ink,140);
        txt(r.version+'  '+r.source,810,y+34,22,blue,224);
        txt(r.status,1050,y+34,22,r.diff===0?aqua:r.diff<0?orange:muted,208);
        txt(r.dependency,1280,y+34,21,r.low?orange:muted,261);
    });
    txt(updates?'Сравнение со сборкой   ·   установка через MGU Store':'Снимок от '+asOf.split('-').reverse().join('.')+'   ·   G32 и ID7 из сборки',344,490,21,muted,680);
    button('prev','Назад',1030,452,190,58,'',!v.page);
    txt((v.page+1)+' / '+Math.ceil(list.length/5),1294,491,24,ink,122,'center');
    button('next','Далее',1370,452,190,58,'',(v.page+1)*5>=list.length);
}
module.exports={draw};
