'use strict';
const {fields,groups,byKey}=require('./health');
const pad=n=>('0'+n).slice(-2);
function date(ms,short){
    const t=new Date(ms);
    return pad(t.getDate())+'.'+pad(t.getMonth()+1)+(short?'':'.'+t.getFullYear())+'  '+
        pad(t.getHours())+':'+pad(t.getMinutes())+(short?'':':'+pad(t.getSeconds()));
}
function format(f,n){
    if(f.labels)return f.labels[n];
    const digits=f.unit==='г'?2:f.unit==='км'&&f.manual?1:f.step<1?2:0;
    return String(+n.toFixed(digits)).replace('.',',')+(f.unit?' '+f.unit:'');
}
const errors={unknown:'Другой профиль',error:'Ошибка чтения',offline:'Нет связи',timeout:'Нет ответа',
    missing:'Нет подписки',invalid:'Не распознано',partial:'Нет значения',ok:'Нет значения'};
function create(ctx,trips,usable,redraw){
    const s={group:'engine',page:0,key:null,offset:0,note:''};
    const diagnostic=()=>s.group==='gear'||s.group==='dpf';
    const allowed=()=>usable()&&!s.key&&diagnostic()&&trips.recording();
    const reader=require('./health-diag').create(ctx,allowed,result=>{
        if(!allowed())return;
        if(!trips.diagnostic(result))s.note='Запись остановлена';
        else{
            const label=x=>x==='ok'?'получено':x==='partial'?'частично':errors[x]||'нет данных';
            s.note='DDE · '+label(result.dde)+'     EGS · '+label(result.egs);
        }
        redraw();
    });
    function cancel(){reader.cancel();s.note='';}
    function act(key){
        if(key==='measure'){
            if(reader.busy()){cancel();s.note='Чтение отменено';}
            else if(allowed()){s.note='';reader.start();}
            return;
        }
        if(reader.busy())cancel();
        if(key.startsWith('section-')&&Object.keys(groups).includes(key.slice(8))){
            s.group=key.slice(8);s.key=null;s.page=0;s.note='';
        }
        if(key==='more'||key==='less')s.page=key==='more'?1:0;
        if(key==='all')s.key=null;
        if(key.startsWith('metric-')&&byKey[key.slice(7)]){
            s.key=key.slice(7);s.offset=0;
        }
        if(key==='earlier')s.offset++;
        if(key==='later')s.offset=Math.max(0,s.offset-1);
        if(key==='older10')s.offset+=10;
        if(key==='newest')s.offset=0;
    }
    return {s,act,cancel,busy:reader.busy};
}
function draw(c,app,u){
    const {txt,button,box,title,aqua,muted,blue,orange,ink,hit}=u;
    const h=app.condition,s=h.s,d=app.trips.health(),recording=app.trips.recording();
    const note=d.error||(d.skipped?'Повреждено файлов   '+d.skipped:'');
    title('Состояние   /   '+groups[s.group],note||(!d.loaded?'Чтение архива':
        (recording?'Идёт запись':'Только архив')+'   ·   Интервалов   '+d.rows.length));
    Object.keys(groups).forEach((k,i)=>button('section-'+k,groups[k],40,119+i*66,298,58,k===s.group?'sel':''));
    if(!d.loaded)return;
    const x=360;
    if(s.key){
        const f=byKey[s.key],rows=d.rows.filter(b=>b.values[f.key]);
        if(!rows.length){button('all','Назад',x,440,260,65);return;}
        s.offset=Math.min(s.offset,rows.length-1);
        const b=rows[s.offset],r=b.values[f.key];
        box(x,119,1200,95);
        txt(f.label,385,157,25,muted,405);
        txt(format(f,r[0]),385,198,33,aqua,405,'left',true);
        txt('Последний ответ в интервале',805,157,21,muted,344);
        txt(date(b.at+r[3]),805,195,26,ink,365);
        txt('Ответов   '+r[4],1200,157,23,muted,330);
        txt(f.labels?'Изменений   '+r[5]:'Мин.  '+format(f,r[1])+'     Макс.  '+format(f,r[2]),1200,195,22,ink,337);
        box(x,223,1200,208);
        const start=Math.floor(s.offset/10)*10;
        const series=rows.slice(start,start+10).reverse();
        const lo=Math.min.apply(null,series.map(v=>v.values[f.key][1]));
        const hi=Math.max.apply(null,series.map(v=>v.values[f.key][2]));
        const y=n=>hi===lo?337:372-(n-lo)*72/(hi-lo);
        txt('Интервалы по порядку   ·   '+(f.labels?'последнее состояние':'последнее значение и диапазон'),385,257,22,muted,910);
        txt((s.offset+1)+' из '+rows.length,1532,257,21,blue,230,'right');
        for(let i=0;i<series.length;i++){
            const item=series[i],v=item.values[f.key],cx=428+117*i,on=item===b;
            const col=on?aqua:blue;
            if(on)box(cx-54,265,108,155,'#154045');
            txt(format(f,v[0]),cx,291,20,col,104,'center',on);
            if(!f.labels)c.fillRect(cx-2,y(v[2]),4,Math.max(1,y(v[1])-y(v[2])),col);
            c.circle(cx,y(v[0]),on?7:5,col);
            txt(date(item.at+v[3],true),cx,407,18,on?ink:muted,111,'center');
        }
        button('all','К списку',360,444,220,63);
        button('older10','На 10 раньше',593,444,235,63,'',s.offset+10>=rows.length);
        button('earlier','Раньше',841,444,214,63,'',s.offset+1>=rows.length);
        button('later','Позже',1068,444,210,63,'',s.offset===0);
        button('newest','К последнему',1291,444,269,63,'',s.offset===0);
        return;
    }
    const list=fields.filter(f=>f.group===s.group);
    const manual=s.group==='gear'||s.group==='dpf';
    for(const a of [['Показатель',378],['Последнее',771],['Время замера',1006],['Состояние',1315]])txt(a[0],a[1],142,21,muted);
    list.slice(s.page*5,s.page*5+5).forEach((f,i)=>{
        const y=154+i*56,b=d.recent[f.key],r=b&&b.values[f.key],age=d.age[f.key];
        const fresh=recording&&age!==undefined&&age<=(f.key==='rpm'?3000:15000);
        const state=d.state[f.key];
        const info=f.manual?(f.group==='gear'?'EGS':'DDE'):'BMW';
        const label=!recording?(r?'Архив':'Нет данных'):fresh?info+'   '+Math.floor(age/1000)+' с назад':
            f.key==='atf'&&state==='invalid'?'Нет динамики':
            f.key==='gearNo'&&state==='invalid'?'Нет номера':
            errors[state]||(r?'Архив':f.manual?'По запросу':f.key==='atf'?'Ждём изменения':'Ждём ответ');
        box(x,y,1200,51,i%2?'#0c1c2d':'#102337');
        txt(f.label,378,y+34,24,ink,377);
        txt(r?format(f,r[0]):'—',771,y+34,25,fresh?aqua:r?ink:muted,221,'left',fresh);
        txt(r?date(b.at+r[3]):'—',1006,y+34,22,muted,293);
        txt(label,1315,y+34,21,errors[state]&&recording?orange:fresh?aqua:muted,200);
        if(r){
            c.polyline([[1529,y+16],[1538,y+25],[1529,y+34]],3,blue);
            hit('metric-'+f.key,x,y,1200,51);
        }
    });
    if(list.length<4){
        if(s.group==='battery'&&d.recent.soc12){
            const v=d.recent.soc12.values.soc12;
            box(360,216,1200,110);
            txt('Последний интервал',381,255,23,muted,380);
            txt('Мин.   '+v[1]+' %      Макс.   '+v[2]+' %',1535,255,24,ink,570,'right');
            box(384,278,1148,16,'#243b51');
            if(v[0]>0)box(384,278,1148*v[0]/100,16,blue);
        }
        const lines=s.group==='battery'?['Заряд по сигналу АКБ 12 В. Ток и напряжение не измеряются.',
            'Откройте строку с показанием, чтобы сравнить интервалы.']:
            ['Режимы двух зон и наружная температура. Для обогрева откройте «Сиденья».'];
        lines.forEach((v,i)=>txt(v,383,360+i*38,23,muted,1140));
    }
    button('record','К записи',360,446,215,61);
    const guide=!recording?(app.trips.running()?'Остановите прежнюю запись и начните новую':'Выберите срок и начните сбор в «Поездках»'):
        manual?(h.busy()?'Читаем блоки…':h.s.note||'Разовое чтение на стоянке'):'Нажмите на показатель для просмотра истории';
    txt(guide,600,485,22,muted,manual?577:list.length>5?670:952);
    if(manual)button('measure',h.busy()?'Отменить':'Прочитать DDE и EGS',1195,446,365,61,h.busy()?'stop':'main',!recording);
    if(list.length>5)button(s.page?'less':'more',s.page?'Назад   2/2':'Далее   1/2',1300,446,260,61);
}
module.exports={draw,create,format};
