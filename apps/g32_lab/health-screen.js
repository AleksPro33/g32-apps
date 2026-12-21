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
    const digits=f.unit==='В'?3:f.unit==='г'?2:f.unit==='км'&&f.manual?1:f.step<1?2:0;
    return String(+n.toFixed(digits)).replace('.',',')+(f.unit?' '+f.unit:'');
}
const errors={unknown:'Другой профиль',error:'Ошибка чтения',offline:'Нет связи',timeout:'Нет ответа',busy:'Занято',queue:'Нет очереди',
    missing:'Нет подписки',invalid:'Не распознано',partial:'Нет значения',ok:'Нет значения'};
function create(ctx,trips,usable,redraw){
    const s={group:'engine',page:0,key:null,offset:0};
    const diagnostic=()=>['gear','dpf','battery'].includes(s.group);
    const poll=require('./poll').create(ctx,trips,()=>usable()&&!s.key&&diagnostic(),redraw);
    const climate=require('./targets').screen(ctx.dataDir,trips,usable);
    const log=require('./inspection').create(ctx.dataDir,trips.health);
    let epoch=0;
    function cancel(){epoch++;s.hints=false;poll.cancel();log.cancel();climate.cancel();}
    function act(key){
        if(key.startsWith('section-')&&Object.keys(groups).includes(key.slice(8))){
            cancel();
            s.group=key.slice(8);s.key=null;s.page=0;
            if(s.group==='brakes'&&trips.recording()&&trips.refreshBrakes){
                const id=epoch;
                trips.refreshBrakes(()=>id===epoch&&usable()&&!s.key);
            }
            return;
        }
        if((key==='measure'||key==='auto')&&diagnostic()&&!s.key){
            poll.press(s.group==='battery',key==='auto');return;
        }
        poll.cancel();
        if(key==='hints'||key==='backBattery'){s.hints=key==='hints';return;}
        if(s.group==='climate'&&climate.act(key))return;
        if((s.group==='brakes'||s.group==='battery')&&log.act(key))return;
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
    return {s,act,cancel,climate,log,tick:poll.tick,busy:poll.busy,poll:poll.state};
}
function draw(c,app,u){
    const {txt,button,box,title,aqua,muted,blue,orange,ink,hit}=u;
    const h=app.condition,s=h.s,d=app.trips.health(),recording=app.trips.recording();
    const note=d.error||(d.skipped?'Повреждено файлов   '+d.skipped:'');
    title('Состояние   /   '+groups[s.group],note||(!d.loaded?'Чтение архива':
        (recording?'Идёт запись':'Только архив')+'   ·   Интервалов   '+d.rows.length));
    Object.keys(groups).forEach((k,i)=>button('section-'+k,groups[k],40,119+i*56,298,51,k===s.group?'sel':''));
    if(!d.loaded)return;
    if(!s.key&&(h.log.draw(u,date)||s.group==='climate'&&h.climate.draw(u)))return;
    const x=360;
    if(s.hints){
        const items=app.trips.batteryHints();
        box(360,119,1200,312);
        txt('CDS / statusBattery2    ·    Числовые поля за последнюю минуту',385,163,26,aqua,1145);
        if(!items||!items.length)txt(!items?'Нет свежего ответа BMW':'Подходящих полей в ответе нет',385,239,24,muted);
        else items.forEach((v,i)=>{
            txt(v[0],385,214+i*45,23,ink,840);
            txt(String(v[1]),1520,214+i*45,24,blue,260,'right');
        });
        txt('Значения без пересчёта для сверки с ISTA. В историю попадают только проверенные показатели.',385,407,21,muted,1145);
        button('backBattery','Назад к АКБ',360,446,315,61);
        return;
    }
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
    const battery=s.group==='battery',brakes=s.group==='brakes',climate=s.group==='climate';
    const manual=s.group==='gear'||s.group==='dpf'||battery;
    const bg=app.trips.background?app.trips.background():{};
    for(const a of [['Показатель',378],['Последнее',771],['Время замера',1006],['Состояние',1315]])txt(a[0],a[1],142,21,muted);
    list.slice(s.page*5,s.page*5+5).forEach((f,i)=>{
        const y=154+i*56,b=d.recent[f.key],r=b&&b.values[f.key],age=d.age[f.key];
        const fresh=recording&&age!==undefined&&age<=(f.key==='rpm'?3000:f.manual&&(h.poll.auto||bg.automatic&&!bg.external)?65000:15000);
        const state=d.state[f.key];
        if(recording&&f.key==='atfEgs'&&(state==='manual'||state==='compare')){
            const v=h.poll.b1;
            box(x,y,1200,51,'#102337');
            txt('GSZFB1  ·  DA12',378,y+34,24,ink,370);
            txt(v&&!v.error?v.oil+' °C':'—',771,y+34,25,orange,220);
            txt(v?date(v.at):'—',1006,y+34,22,muted,293);
            txt(v?v.error||'Для сверки':'Вручную',1315,y+34,21,orange,230);
            return;
        }
        const info=brakes?'CBS':battery&&f.manual?'OBD':f.manual?(f.group==='gear'?'EGS':'DDE'):'BMW';
        const label=!recording?(r?'Архив':'Нет данных'):fresh?info+'   '+Math.floor(age/1000)+' с назад':
            brakes&&state==='invalid'&&f.unit==='км'?'Нет пробега':
            f.key==='voltage'&&state==='unknown'?'Нет PID 42':
            f.key.startsWith('target')&&state!=='missing'&&h.climate.unverified(f.key)?'Нужна сверка':
            f.key==='atf'&&state==='invalid'?'Нет динамики':
            f.key==='gearNo'&&state==='invalid'?'Нет номера':
            errors[state]||(r?'Архив':f.manual?'По запросу':f.key==='atf'?'Ждём изменения':'Ждём ответ');
        box(x,y,1200,51,i%2?'#0c1c2d':'#102337');
        txt(f.label,378,y+34,24,ink,377);
        const hide=recording&&brakes&&f.unit==='км'&&state==='invalid';
        const warn=brakes&&r&&(f.labels?[1,2,4,6,7,8].includes(r[0]):r[0]<=0);
        txt(r&&!hide?format(f,r[0]):'—',771,y+34,25,warn?orange:fresh?aqua:r?ink:muted,221,'left',fresh);
        txt(r&&!hide?date(b.at+r[3]):'—',1006,y+34,22,muted,293);
        txt(label,1315,y+34,21,errors[state]&&recording?orange:fresh?aqua:muted,200);
        if(r){
            c.polyline([[1529,y+16],[1538,y+25],[1529,y+34]],3,blue);
            hit('metric-'+f.key,x,y,1200,51);
        }
    });
    if(battery){
        box(360,275,1200,148);
        txt('Питание DDE и напряжение на клеммах могут отличаться.',385,315,24,ink,765);
        txt('Ток, температура, SOH и напряжение АКБ вводятся по прибору.',385,358,22,muted,770);
        txt('Заряд и состояние батареи хранятся отдельно.',385,397,22,muted,770);
        button('hints','Поля BMW',1170,283,365,57,'',!recording);
        button('testBattery','Замеры АКБ',1170,351,365,57);
    }
    if(brakes)txt('CBS даёт прогноз по оси. Толщину накладок введите по результатам осмотра.',376,415,23,muted,1160);
    button('record','К записи',360,446,215,61);
    const guide=!recording?(app.trips.running()?'Перезапустите запись':'Начните сбор в «Поездках»'):
        manual?(h.busy()?'Читаем блоки…':h.poll.note||'Авто до выхода с экрана'):'Нажмите на показатель для просмотра истории';
    if(manual&&recording&&(bg.automatic||bg.external)){
        txt(bg.note,600,485,22,bg.external?orange:aqua,910);
    }else if(manual){
        txt(guide,593,485,21,muted,350);
        button('auto',h.poll.auto?'Стоп  ·  '+(h.busy()?'опрос':h.poll.next+' с'):'Авто  ·  60 с',964,446,223,61,
            h.poll.auto?'stop':'',!recording||h.busy()&&!h.poll.auto);
        button('measure',h.busy()&&!h.poll.auto?'Отменить':battery?'Прочитать питание':'Прочитать DDE и EGS',
            1200,446,360,61,h.busy()?'stop':'main',!recording||h.poll.auto);
    }else if(climate){
        button('calibrate','Сверка зон',590,446,245,61,'',!recording);
        txt(recording?'Зоны проверяются по одной':guide,857,485,21,muted,423);
    }else{
        txt(guide,596,485,22,muted,brakes?535:list.length>5?670:952);
        if(brakes)button('inspect','Замеры колодок',1150,446,410,61,'main');
    }
    if(list.length>5)button(s.page?'less':'more',s.page?'Назад   2/2':'Далее   1/2',1300,446,260,61);
}
module.exports={draw,create,format};
