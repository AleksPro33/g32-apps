'use strict';
const {names,fields,order,results,transitions}=require('./experiment');
const menu=['Проверка','Каталог','Журнал','Поездки','Моя G32','Состояние','Подсветка кнопок'];
const groups=['Сиденья','Климат','Свет','Движение','Кузов','Прочее'];
const ink='#eff6ff',muted='#a3b8cf',dim='#829ab4',aqua='#54e4cf',orange='#ffc578',blue='#6db6ff';
const tones=[blue,'#b19bff',aqua,orange],bg='#08131f',panel='#102337',border='#233a51';
const reason={stopped:'Завершён вручную',done:'Все шаги пройдены',hidden:'Экран закрыт',timeout:'Лимит времени',full:'Память заполнена',panic:'Остановлен',interrupted:'Запись прервана'};
const status={waiting:'Ожидание',missing:'Нет поля',listening:'Нет ответа',readOnly:'Запрос',failed:'Ошибка чтения',offline:'Нет связи',timeout:'Нет ответа',bad:'Не распознано',stale:'Устарело'};
const errors={denied:'Нет доступа',missing:'Файл не найден',format:'Неизвестный формат',error:'Ошибка чтения',large:'Превышен лимит'};
const pad=n=>('0'+n).slice(-2);
const clock=t=>pad(Math.floor(t/60000))+':'+pad(Math.floor(t/1000)%60);
const pair=r=>r.pair==='rear'?'Задний ряд':'Передний ряд';
const sideLabel=side=>side==='L'?'Слева':side==='R'?'Справа':'Пауза';
function draw(c,s,act) {
    c.clear(bg);
    function txt(label,x,y,size,color,width,align,bold){
        const opts={font:bold?'bold':'label',literal:true,align:align||'left'};
        let str=String(label);
        const w=c.textWidth(str,size,opts);
        if(width&&w>width){
            size=Math.max(18,Math.floor(size*width/w));
            if(c.textWidth(str,size,opts)>width){
                const max=Math.floor(width*str.length/c.textWidth(str,size,opts));
                str=str.slice(0,Math.max(1,max-3))+'...';
                while(str.length>4&&c.textWidth(str,size,opts)>width)str=str.slice(0,-4)+'...';
            }
        }
        c.text(str,x,y,size,color||ink,opts);
    }
    function hit(key,x,y,w,h){c.target(x,y,w,h,()=>act(key),key,10);}
    function box(x,y,w,h,col){c.roundRect(x,y,w,h,12,col||panel);}
    function button(key,label,x,y,w,h,style,disabled){
        const primary=style==='main',sel=style==='sel';
        const color=disabled?'#688099':primary?bg:sel?aqua:style==='stop'?'#ffaf9f':ink;
        box(x,y,w,h,disabled?'#192c40':primary?aqua:sel?'#143d46':style==='stop'?'#362935':'#1d364d');
        if(sel)c.strokeRoundRect(x+1,y+1,w-2,h-2,11,2,'#349f9e');
        txt(label,x+w/2,y+h/2+9,26,color,w-24,'center',primary);
        if(!disabled)hit(key,x,y,w,h);
    }
    function title(label,note) {
        c.polyline([[39,86],[49,86],[56,67],[66,98],[77,74],[83,86],[95,86]],4,aqua);
        txt(label,113,96,36,ink,840,'left',true);
        if(note)txt(note,1560,93,24,muted,580,'right');
    }
    // A trace starts at the first response. Gaps stay blank, never interpolated.
    function chart(rec,rows,x,y,w,h,step) {
        const from=step?step.from:rows?Math.max(0,rec.elapsed-30000):0;
        const to=step?step.to:rows?Math.max(10000,rec.elapsed):rec.elapsed;
        const left=x+275,right=x+w-126,unit=(right-left)/Math.max(1,to-from);
        const height=(h-34)/4;
        const entries=step?rec.trace.slice(step.first,step.last):rec.trace;
        box(x,y,w,h);
        for(let m=0;m<=4;m++){
            const cx=left+(right-left)*m/4;
            c.line(cx,y+14,cx,y+h-38,1.3,border);
            txt(clock(from+(to-from)*m/4),cx,y+h-10,18,dim,82,'center');
        }
        names.forEach((name,i)=>{
            const top=y+height*i,bottom=top+height-13,dy=(height-30)/3,tone=tones[i];
            if(i)c.fillRect(x+16,top,w-32,1,border);
            c.circle(x+26,top+height/2,5,tone);
            txt(name,x+44,top+height/2-3,24,ink,210);
            const r=rows&&rows[i];
            let v=step?step.base[i]:null,px=left;
            const yOf=a=>bottom-dy*a;
            function drawTo(end){
                if(v!==null&&end>px)c.line(px,yOf(v),end,yOf(v),3.7,tone);
            }
            entries.forEach(ev=>{
                if(ev[1]!==i||ev[0]>to)return;
                if(ev[0]<from){v=ev[2];return;}
                const end=left+(ev[0]-from)*unit;
                drawTo(end);
                if(v!==null&&ev[2]!==null)c.line(end,yOf(v),end,yOf(ev[2]),3.7,tone);
                v=ev[2];px=end;
            });
            const end=Math.min(right,left+(rec.elapsed-from)*unit);
            drawTo(end);
            if(v!==null)c.circle(end,yOf(v),5,tone);
            const value=r?r.value:v;
            const line=r?(r.value===null?status[r.status]||'Нет ответа':
                (r.source==='event'?'Событие':'Чтение')+'  '+((rec.elapsed-r.at)/1000).toFixed(1).replace('.',',')+' с'):
                step&&!step.good[i]?'Нет подтверждения':fields[i].replace('statusSeatHeating','Канал ');
            txt(line,x+44,top+height/2+22,19,muted,218);
            txt(value===null?'-':value,x+w-78,top+height/2+12,36,value===null?dim:tone,36,'center',true);
            for(let j=0;j<3;j++)c.roundRect(x+w-52+j*9,top+height/2+10-8*j,6,9+j*8,2,j<value?tone:'#314b63');
        });
    }
    function home(){
        title('Подогрев сидений','Автоматический поиск   /   4 канала');
        box(39,123,878,372);
        txt('Проверка каналов',70,178,34,ink,600,'left',true);
        txt('Сравним реакции слева и справа на выбранном ряду.',70,219,24,muted,807);
        const tips=[
            ['Выберите ряд','Поставьте автомобиль на стоянку в P.'],
            ['Следуйте подсказкам','Используйте только штатные кнопки подогрева.'],
            ['Сверьте результат','Три повтора с каждой стороны и одна пауза.']
        ];
        tips.forEach((t,i)=>{
            const y=260+i*76;
            c.circle(94,y+22,22,'#1b4352');
            txt(i+1,94,y+31,24,aqua,40,'center',true);
            txt(t[0],136,y+17,25,ink,730);
            txt(t[1],136,y+46,21,muted,730);
        });
        box(937,123,623,372);
        txt('Ряд для проверки',968,174,26,ink,530);
        button('front','Передний',968,197,271,60,s.pair==='front'?'sel':'');
        button('rear','Задний',1251,197,278,60,s.pair==='rear'?'sel':'');
        txt(s.trips.busy()?'Сначала остановите запись поездок.':'Проверка идёт, пока открыт этот экран.',968,306,23,ink,560);
        txt('Храним на устройстве до 20 опытов.',968,341,22,muted,560);
        if(s.trips.busy())button('trips','К записи поездок',968,394,561,72,'main');
        else button('start','Запросить уровни подогрева',968,394,561,72,'main',s.manualClosing);
    }
    function run(e){
        const p=e.current,n=e.rec.steps.length,side=order[n],quiet=side==='-';
        title('Подогрев сидений','');
        c.circle(1294,84,7,e.ready()?aqua:orange);
        txt((e.ready()?'Проверка   ':'Нет данных   ')+clock(e.time),1560,92,24,ink,234,'right');
        txt('Нажмите на график для проверки связи',952,92,22,muted,412,'right');
        chart(e.rec,e.rows,39,120,946,378);
        e.rows.forEach((r,i)=>hit('channel'+i,39,120+86*i,946,85));
        box(1003,120,558,378);
        const x=1029, mid=1282;
        if(s.channel!==null){
            const i=s.channel,r=e.rows[i],info=s.info(i);
            const service={online:'На связи',offline:'Нет связи',error:'Ошибка'};
            const sub={pending:'Ожидание',skipped:'Пропущена',failed:'Ошибка',ok:'Принята'};
            const age=t=>t===null?'-':((e.time-t)/1000).toFixed(1).replace('.',',')+' с';
            txt(fields[i],x,165,27,tones[i],500);
            const lines=[
                ['Служба',service[info.service]||'Нет подтверждения'],
                ['Подписка',sub[info.subscription]||'Нет подтверждения'],
                ['Чтений   /   Событий',r.reads+'   /   '+r.events],
                ['С последнего ответа',age(r.at)],
                ['С изменения ступени',age(r.changed)]];
            lines.forEach((row,k)=>{
                txt(row[0],x,215+k*40,22,muted,253);
                txt(row[1],1535,215+k*40,23,ink,248,'right');
            });
            if(info.getter)button('read','Обновить уровни',x,417,238,58,'',e.time<s.readAfter);
            else if(!e.current)button('reconnect','Подключиться',x,417,238,58,'',e.time<s.readAfter);
            button('back','К опыту',1280,417,255,58,'main');
            return;
        }
        txt(pair(e.rec),x,161,23,aqua,310);
        txt('Шаг '+(n+1)+' из 7',1535,161,22,muted,185,'right');
        for(let i=0;i<7;i++)c.roundRect(x+i*73,182,65,6,3,i<n?aqua:i===n?ink:'#324c65');
        const head=(text)=>txt(text,x,236,30,ink,500,'left',true);
        const hint=(text,y)=>txt(text,x,y,23,muted,501);
        const seat=side==='L'?'слева':'справа';
        const i=quiet&&e.rows[e.target()].value!==null?e.target()+1:e.target();
        const position=['водителя','пассажира','сзади слева','сзади справа'][i];
        const row=e.rows[i];
        if(!p&&!e.ready()){
            const info=s.info(i),read=info.getter&&info.service!=='offline'&&info.service!=='error';
            const event=info.subscription==='ok'&&!read&&info.service!=='offline'&&info.service!=='error';
            head('Нет данных · '+names[i]);
            hint(event?'На стоянке нажмите кнопку подогрева':read?'Запросите уровень подогрева':status[row.status]||'Машина не ответила.',274);
            hint(event||read?position+'. Дождитесь числа слева.':'Проверьте связь с автомобилем.',306);
            button(read?'read':'reconnect',e.time<s.readAfter?'Ждём ответ от BMW':read?'Запросить уровень':'Подключиться заново',x,335,506,64,'main',e.time<s.readAfter);
            button('stop','Завершить проверку',x,419,506,56,'stop');
            return;
        }
        if(p&&!e.intact()){
            head('Пропал сигнал');
            hint('Данные этого шага неполные.',274);
            hint('Верните исходную ступень и повторите.',306);
            button('retry','Повторить шаг',x,335,506,64,'main');
            button('stop','Завершить проверку',x,419,506,56,'stop');
            return;
        }
        if(s.check){
            const delay=Math.max(0,Math.ceil((s.checkAt+3000-e.time)/1000));
            head(quiet?'Контрольная пауза':'Сверка с кнопкой');
            if(quiet){
                hint('Если ничего не нажимали,',274);
                hint('сохраните контрольный интервал.',304);
                button('choosex',delay?'Проверка   '+delay+' с':'Подтвердить паузу',x,335,506,64,'main',delay>0);
            }else{
                hint('Сколько делений загорелось',274);
                hint('после первого нажатия '+seat+'?',304);
                if(delay)txt('Проверка   '+delay+' с',mid,377,26,aqua,470,'center');
                else for(let j=0;j<4;j++)button('choose'+j,j,x+j*129,335,119,64,'main');
            }
        }else if(!p){
            head(quiet?'Контрольная пауза':'Проверка '+seat);
            hint(quiet?'Проверим, меняются ли уровни сами.':names[i]+'  /  Исходная ступень   '+row.value,277);
            hint(quiet?'Не нажимайте кнопки 5 секунд.':'Сначала нажмите «Начать шаг».',308);
            button('mark',quiet?'Начать паузу':'Начать шаг',x,335,506,64,'main');
        }else{
            head(quiet?'Не нажимайте кнопки':'Подогрев · '+names[i]);
            hint(quiet?'Наблюдаем за изменениями.':'Нажмите штатную кнопку. Запомните уровень.',276);
            hint(quiet?'Вернёмся к проверке после паузы.':'Верните ступень '+p.base[i]+'. Сейчас   '+row.value,307);
            const wait=Math.max(0,Math.ceil(((quiet?5000:1000)-e.time+p.from)/1000));
            button('review',wait?'Наблюдение   '+wait+' с':quiet?'Закончить паузу':'Сверить ступень',x,335,506,64,'main',!e.canConfirm());
        }
        if(p)button('retry','Повторить',x,419,226,56);
        button('stop','Завершить',p?1266:x,419,p?269:506,56,'stop');
    }
    function catalog(){
        const info=s.cat;
        title('Каталог BMW',s.loading?'Чтение каталога':!info?'':info.state==='ok'?
            'Интерфейсов   '+info.interfaces+'     /     Полей   '+info.rows.length:errors[info.state]);
        if(!info||s.loading){txt('Читаем локальный каталог...',44,237,27,muted,750);return;}
        if(info.state!=='ok'||!info.rows.length){
            box(40,123,1520,370);
            txt(info.state==='ok'?'В каталоге нет полей для чтения':'Не удалось прочитать каталог BMW',80,215,34,ink,1320,'left',true);
            txt('Список появится, когда Lab прочитает каталог с головного устройства.',80,268,24,muted,1340);
            button('refresh','Прочитать каталог заново',80,350,525,71,'main');
            return;
        }
        const rows=s.groups[s.group],idx=s.offset;
        groups.forEach((g,i)=>{
            const y=122+i*63,on=i===s.group;
            box(40,y,310,55,on?'#11404a':panel);
            txt(g,63,y+36,24,on?aqua:ink,193);
            txt(s.groups[i].length,327,y+36,23,on?aqua:muted,85,'right');
            hit('group'+i,40,y,310,55);
        });
        if(s.detail){
            const d=s.detail;
            box(370,122,1190,305);
            txt('Поле',400,167,21,muted,300);
            txt(d.name,400,210,29,ink,1120);
            txt('Интерфейс',400,254,21,muted,300);
            txt(d.iface,400,295,26,ink,1120);
            txt((d.read?'Чтение':'Без чтения')+'     /     '+(d.notify?'События':'Без событий'),400,353,24,blue,1050);
            txt(d.allowed?'Поле входит в профиль. Проверьте ответы на карте сигналов.':'Lab не может запросить это поле с текущими правами.',400,391,23,d.allowed?aqua:orange,1110);
            button('back','К списку',370,441,315,55);
            if(d.allowed)button('observe','Проверить приём',1133,441,427,55,'main');
            return;
        }
        txt('Поле',393,149,21,muted,330);
        txt('Интерфейс',915,149,21,muted,270);
        txt('Чтение',1215,149,21,muted,103,'center');
        txt('События',1342,149,21,muted,118,'center');
        txt('В профиле',1491,149,21,muted,130,'center');
        if(!rows.length)txt('В этой группе нет доступных полей',395,280,26,muted,980);
        rows.slice(idx,idx+5).forEach((r,i)=>{
            const y=163+54*i;
            box(370,y,1190,50,i%2?'#0c1c2d':panel);
            txt(r.name,394,y+33,23,ink,500);
            txt(r.iface.split('.').pop(),915,y+33,22,muted,217);
            [r.read,r.notify,r.allowed].forEach((ok,j)=>{
                const x=[1215,1342,1491][j];
                if(ok)c.polyline([[x-10,y+25],[x-3,y+32],[x+10,y+17]],3.5,j===2?aqua:blue);
                else c.line(x-7,y+25,x+7,y+25,2,dim);
            });
            hit('row'+i,370,y,1190,50);
        });
        button('refresh','Обновить',370,444,206,52);
        txt('Страница   '+(1+idx/5)+' из '+Math.max(1,Math.ceil(rows.length/5)),604,479,23,ink,292);
        button('move-50','-10',930,444,109,52,'',idx===0);
        button('move-5','Назад',1050,444,184,52,'',idx===0);
        button('move5','Далее',1245,444,184,52,'',idx+5>=rows.length);
        button('move50','+10',1440,444,120,52,'',idx+5>=rows.length);
    }
    function summary(rec,x,w) {
        const rr=results(rec);
        const mid=x+w-534, end=x+w-20;
        ['Имя сигнала','Слева','Справа','Пауза','Вывод'].forEach((a,i)=>{
            txt(a,[x+22,mid,mid+112,mid+218,end][i],148,21,muted,195,i===0?'left':i===4?'right':'center');
        });
        rr.forEach((r,i)=>{
            const y=160+66*i;
            box(x,y,w,61,r.side?'#103438':panel);
            c.circle(x+24,y+31,5,tones[i]);
            txt(fields[i],x+45,y+39,24,ink,w-652);
            const num=count=>r.l.missing||rec.state!=='done'?'-':count+' / 3';
            txt(num(r.l.own),mid,y+39,23,r.l.pass?aqua:ink,84,'center');
            txt(num(r.r.own),mid+112,y+39,23,r.r.pass?aqua:ink,84,'center');
            txt(r.l.quiet===null?'-':r.l.quiet?'Тихо':'Фон',mid+218,y+39,22,r.l.quiet===false?orange:muted,100,'center');
            txt(r.reason,end,y+39,23,r.side?aqua:muted,242,'right');
        });
    }
    function result(rec){
        title('Результат поиска',pair(rec)+'    /    '+reason[rec.state]+'    /    '+clock(rec.elapsed));
        if(!rec.trace.length){
            txt('Автомобиль не передал уровни подогрева',43,221,31,ink,1290);
            txt('Пустой опыт не сохранён. Проверьте связь и повторите запрос на стоянке.',43,273,24,muted,1460);
            button('again','Запросить заново',43,375,410,67,'main',s.manualClosing||s.trips.busy());
            button('reset','Выбрать ряд',475,375,366,67);
            return;
        }
        summary(rec,40,1520);
        txt(rec.state==='done'?'Совпадения требуют повторной проверки.':'Неполный опыт. Данные доступны в журнале.',43,478,23,muted,788);
        button('summary','Открыть журнал',895,443,313,56);
        button('reset','Новый опыт',1223,443,337,56,'main');
    }
    function history(){
        const items=s.history.list(),i=s.selected,start=4*Math.floor(i/4),r=items[i];
        title('Журнал опытов',items.length+' из 20   /   На устройстве');
        if(!r){
            txt('Пока нет записей',42,228,34,ink,740);
            txt('На стоянке проверьте подогрев. Изменения в пути ищите в «Поездках».',42,278,25,muted,1440);
            button('new','Проверить подогрев',42,355,414,68,'main');
            return;
        }
        items.slice(start,start+4).forEach((it,k)=>{
            const y=123+79*k,on=it===r;
            box(40,y,397,72,on?'#153e48':panel);
            txt('Опыт '+it.id+'   /   '+pair(it),62,y+30,22,on?aqua:ink,350);
            txt(clock(it.elapsed)+'      '+it.steps.length+' из 7    '+(it.state==='done'?'Готово':'Не завершён'),62,y+58,20,muted,355);
            hit('item'+(start+k),40,y,397,72);
        });
        button('newer','Новее',40,447,194,50,'',!start);
        button('older','Старее',245,447,192,50,'',start+4>=items.length);
        if(s.step===-1){
            summary(r,456,1105);
            txt(reason[r.state],473,480,22,muted,394);
            button('trace','График',884,445,190,54);
            button('details','По шагам',1086,445,217,54,'',!r.steps.length);
            button('new','Новый опыт',1315,445,245,54,'main');
        }else{
            const p=r.steps[s.step];
            const caption=p?'Шаг '+(s.step+1)+'   /   '+sideLabel(p.side)+(p.side==='-'?'':'   /   Отмечена ступень '+p.choice):
                'Полная запись   /   '+reason[r.state];
            txt(caption,464,149,24,ink,1040);
            chart(r,null,456,166,1105,266,p);
            button('totals','К итогам',456,446,240,52);
            if(p){
                txt(clock(p.from)+'   -   '+clock(p.to),729,480,23,muted,300);
                button('prev','Назад',1140,446,199,52,'',s.step===0);
                button('next','Далее',1351,446,209,52,'',s.step===r.steps.length-1);
            }else if(r.steps.length)button('details','По шагам',1300,446,260,52);
        }
    }
    if(s.panic)title('Приём остановлен','');
    else if(s.page===6)require('./button-screen').draw(c,s.lights,{txt,box,button,title,hit,ink,muted,blue,aqua,orange});
    else if(s.page===5)require('./health-screen').draw(c,s,{txt,box,button,title,hit,ink,muted,blue,aqua,orange});
    else if(s.page===4)require('./suite-screen').draw(c,s,{txt,box,button,title,ink,muted,blue,aqua,orange});
    else if(s.page===1)catalog();
    else if(s.page===2)history();
    else if(s.page===3)require('./trip-screen').draw(c,s,{txt,box,button,title,clock,ink,muted,blue,aqua,orange});
    else if(s.session)run(s.session);
    else if(s.result)result(s.result);
    else home();
    if(s.history.warning()&&s.page<3){
        c.fillRect(22,42,1550,69,'#3b2621');
        txt(s.history.warning(),45,89,25,orange,1490);
    }
}
module.exports={draw,menu,groups};
