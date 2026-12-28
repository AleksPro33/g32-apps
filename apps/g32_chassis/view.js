'use strict';
const G=require('./kit/gauges');
const {units,profiles}=require('./reader');
const {compare}=require('./history');
const {WINDOW}=require('./steering');
const tabs=['Обзор','Пневма','Амортизаторы','Рулевое','История','Диагностика','Бездорожье'];
const wheels=['Переднее левое','Переднее правое','Заднее левое','Заднее правое'];
const blue='#74c5ff', aqua='#53dfc5', muted='#a5b6ca', gold='#ffbd60', white='#f3f8ff';
const ok=Number.isFinite;
const speedText=n=>n>0 && n<1?'<1 км/ч':fmt(n,0,' км/ч');
const fmt=(n,d,u)=>ok(n)?(Math.abs(n)<0.5*Math.pow(10,-d)?0:n).toFixed(d).replace('.',',')+(u||''):'—';
const diff=(a,b)=>ok(a)&&ok(b)?a-b:null;
const pad=n=>('0'+n).slice(-2);
function time(at,day) {
    if(!ok(at)) return '—';
    const d=new Date(at);
    return (day?pad(d.getDate())+'.'+pad(d.getMonth()+1)+'  ':'')+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds());
}
// Schematic only. Front wheels stay neutral: EPS pinion angle is not road-wheel angle.
function car(cv,x,y,rear) {
    const poly=(pts,c)=>cv.fill(pts.map(p=>[p[0]+x,p[1]+y]),c);
    const line=(a,b,c,d,w,col)=>cv.line(x+a,y+b,x+c,y+d,w,col);
    const half=[[0,-178],[45,-174],[63,-163],[72,-134],[75,-72],[72,-20],[74,94],[70,153],[60,169],[38,176],[0,178]];
    const mirror=p=>p.map(a=>[-a[0],a[1]]).reverse();
    const shape=half.concat(mirror(half));
    poly(shape,'#293c52');
    cv.polyline(shape.map(p=>[x+p[0],y+p[1]]),2,'#83a3c2');
    for(const dir of [-1,1]) {
        const pts=p=>p.map(v=>[v[0]*dir,v[1]]);
        poly(pts([[7,-165],[48,-161],[61,-136],[57,-88],[43,-105],[19,-119]]),'#374f69');
        poly(pts([[56,-47],[66,-66],[67,100],[54,79]]),'#0a1422');
        poly(pts([[64,-46],[83,-40],[86,-32],[66,-34]]),'#6082a0');
        line(dir*15,-164,dir*50,-159,5,'#c7e9ff');
        line(dir*50,-159,dir*59,-148,4,blue);
        line(dir*21,160,dir*59,155,5,'#ff6166');
        line(dir*56,-149,dir*44,-105,2,'#5d7996');
        line(dir*55,30,dir*69,30,3,'#536e88');
        line(dir*50,100,dir*59,142,2,'#658099');
    }
    const glass=[[0,-98],[46,-92],[61,-79],[48,-35],[0,-40]];
    poly(glass.concat(mirror(glass)),'#091625');
    const back=[[0,102],[45,101],[57,139],[0,144]];
    poly(back.concat(mirror(back)),'#0a1726');
    cv.roundRect(x-45,y-26,90,116,14,'#172a40');
    cv.roundRect(x-41,y-22,82,60,10,'#0a1626');
    cv.line(x-39,y+44,x+39,y+44,2,'#66859b');
    for(const d of [-1,1]) {
        const Y=y+d*109;
        cv.line(x-83,Y,x+83,Y,3,d>0?aqua:blue);
        for(const sign of [-1,1]) {
            const X=x+sign*74, a=d>0 && ok(rear)?Math.max(-0.54,Math.min(0.54,rear*0.19)):0;
            const p=(u,v)=>[X+u*Math.cos(a)-v*Math.sin(a),Y+v*Math.cos(a)+u*Math.sin(a)];
            const body=[p(-11,-28),p(11,-28),p(11,28),p(-11,28),p(-11,-28)];
            cv.fill(body,'#09101a');
            const col=d<0?blue:ok(rear)?aqua:muted;
            cv.polyline(body,3,col);
            [-4,4].forEach(u=>cv.polyline([p(u,-23),p(u,23)],2,'#547087'));
        }
    }
}
function draw(cv,t,s,v,rows,actions) {
    const page=v.page, h=s.height||[], I=s.current||[], set=s.set||[], sensor=s.sensor||[];
    const ex=G.pageBottom(cv)-512, cy=272+ex/2, bottom=512+ex;
    const label=(str,x,y,size,color,align,bold)=>cv.text(String(str),x,y,size,color||white,{align:align||'left',font:bold?'bold':'regular'});
    const num=(str,x,y,size,color,align)=>label(str,x,y,size,color,align,true);
    const panel=(x,y,w,ht)=>{ cv.roundRect(x,y,w,ht,17,'#101c2c'); cv.strokeRoundRect(x,y,w,ht,17,1,'#263950'); };
    const sep=(x,y,w)=>cv.fillRect(x,y,w,1,'#2a3c51');
    const action=(x,w,msg,fn,disabled)=>G.button(cv,t,x,bottom-67,w,56,msg,fn,{key:'p'+page+x,primary:true,busy:!!disabled});
    const ids=s.ids||{}, errors=s.errors||{};
    const seen=units.filter(u=>ids[u]===profiles[u][1]).length;
    const status=s.demo?'ДЕМО':v.review?'Архив':s.reason || (v.fast?(v.hold?'Пауза':'Быстрый режим'):seen?'Блоки  '+seen+' / 4':'Нет данных');
    G.frame(cv,t,tabs,page,[{text:status,reserveText:'Ждём зажигание',color:s.demo||s.reason||!seen?gold:aqua},
        {text:v.review?(v.source+1)+' / 3':speedText(s.speed),reserveText:'999 км/ч',color:blue}]);
    if(page===0) {
        panel(16,54,431,bottom-58); panel(1153,54,431,bottom-58);
        const metric=(x,y,title,value,clr)=>{
            label(title,x,y,24,muted);
            num(value,x,y+58,45,clr);
        };
        metric(44,104,'Давление системы',fmt(s.pressure,2,' бар'),blue);
        sep(44,194+ex/4,373);
        metric(44,237+ex/2,'Температура EHC',fmt(s.temperature,1,' °C'),white);
        sep(44,333+ex*0.75,373);
        metric(44,382+ex,'Перепад спереди  Л − П',fmt(diff(h[0],h[1]),1,' мм'),blue);
        metric(1181,104,'Задняя ось  ·  факт',fmt(s.actual,2,'°'),aqua);
        sep(1181,194+ex/4,373);
        metric(1181,237+ex/2,'Задняя ось  ·  цель',fmt(s.target,2,'°'),white);
        sep(1181,333+ex*0.75,373);
        metric(1181,382+ex,'Перепад сзади  Л − П',fmt(diff(h[2],h[3]),1,' мм'),aqua);
        car(cv,800,cy,s.actual);
        for(let i=0;i<4;i++) {
            const side=i%2?1:-1, front=i<2, x=800+side*230, y=cy+(front?-109:109), col=front?blue:aqua;
            label(side<0?'Слева':'Справа',x,y-33,22,muted,'center');
            num(fmt(h[i],1),x,y+13,42,col,'center');
            label('мм',x,y+45,20,muted,'center');
            cv.line(800+side*100,y,800+side*146,y,2,col);
        }
        label('Высота по датчикам',800,cy-198,21,muted,'center');
        label('Поворот задних колёс показан условно',800,bottom-19,19,muted,'center');
    } else if(page===1 || page===2) {
        const air=page===1;
        panel(16,54,1016,bottom-58);panel(1048,54,536,bottom-58);
        const cols=air?['Колесо','Высота, мм','Датчик']:['Клапан 1','Факт, мА','Цель, мА','Разница'];
        const xx=air?[46,560,982]:[46,514,745,995];
        cols.forEach((c,i)=>label(c,xx[i],106,24,muted,i?'right':'left'));
        wheels.forEach((name,i)=>{
            const y=176+i*(81+ex/4);sep(44,y-48,950);
            label(name,46,y,28,white);
            num(fmt(air?h[i]:I[i],air?1:0),xx[1],y,34,i<2?blue:aqua,'right');
            if(air) label(sensor[i]||'—',xx[2],y,27,sensor[i]==='Исправен'?aqua:sensor[i]?gold:muted,'right');
            else {
                num(fmt(set[i],0),xx[2],y,31,white,'right');
                label(fmt(diff(I[i],set[i]),0),xx[3],y,28,muted,'right');
            }
        });
        label(air?'Показания датчиков не равны клиренсу до земли':'Ток клапана не определяет жёсткость в процентах',46,bottom-28,22,muted);
        label(air?'Пневмосистема  ·  EHC':'Ток первого клапана',1076,106,28,white);
        if(air) {
            num(fmt(s.pressure,2,' бар'),1076,190,50,blue);label('Давление в системе',1076,229,24,muted);
            num(fmt(s.temperature,1,' °C'),1076,cy+63,50,aqua);label('Температура датчика',1076,cy+101,24,muted);
        } else {
            I.length || label('Нет показаний',1076,186,25,muted);
            const max=Math.max(1000,...I.filter(ok),...set.filter(ok));
            I.forEach((n,i)=>{
                const y=170+i*66; cv.roundRect(1076,y,470,11,5,'#263750');
                if(ok(n)) cv.roundRect(1076,y,470*n/max,11,5,i<2?blue:aqua);
                if(ok(set[i])) cv.fillRect(1076+470*set[i]/max-2,y-8,4,27,white);
            });
            label('Белая метка показывает цель',1076,bottom-77,22,muted);
        }
        label(errors.VDP||errors[air?'DC05':'DC75']||(air&&(errors.DC06||errors.D7A4))||(air?'VDP  ·  DC05   DC06   D7A4':v.damperStatus),1076,bottom-28,22,muted);
    } else if(page===3 && v.review) {
        const r=v.review[v.source], isFast=r.source==='fast', isWheel=r.source==='wheels';
        const title=['Общая история','Быстрый режим','Бездорожье'][v.source];
        const p=r.peak, lag=r.last, mid=cy-22;
        const range=r.count?time(r.from,true)+'    —    '+time(r.to,true):'Нет записей';
        num('Итоги  ·  '+title,36,96,31,white);
        label(range,1556,94,23,muted,'right');
        panel(16,123,754,bottom-205);panel(786,123,798,bottom-205);
        const field=(i,name,value,col)=>{
            const y=176+i*(64+ex/4);
            if(i) sep(816,y-40,734);
            label(name,816,y,24,muted);
            num(value,1550,y,26,col||white,'right');
        };
        if(!r.count || r.error) {
            label(r.error||'Нет сохранённых замеров',390,mid+28,28,muted,'center');
            label(v.record?'Откройте нужный режим для записи':'История отключена',1185,mid+28,26,gold,'center');
        } else if(isWheel) {
            label('Максимальный разброс скоростей',48,176,26,muted);
            num(fmt(p && p.spread,2,' км/ч'),48,mid+2,46,blue);
            label(p?'Колёса в '+time(p.at):'Нет полных ответов DSC',48,mid+46,25,white);
            label('Полных ответов  '+r.frames+'     Медиана  '+fmt(r.typical,2,' км/ч'),48,bottom-117,23,muted);
            wheels.forEach((name,i)=>field(i,name,fmt(p && p.wheels[i],2,' км/ч'),i<2?blue:aqua));
        } else {
            label('Задняя ось  ·  пик по модулю',48,176,26,muted);
            num(fmt(p && p.actual,3,'°'),48,mid+2,48,aqua);
            label(p?'Цель  '+fmt(p.target,3,'°')+'     Скорость  '+speedText(p.speed):'Нет пары углов HSR',48,mid+46,25,white);
            label(p?'Время пика  '+time(p.at)+'     Пар углов  '+r.pairs:'Проверьте доступность HSR',48,bottom-117,23,muted);
            field(0,'Пар в движении',String(r.moving),blue);
            field(1,isFast?'Интервал HSR  ·  медиана':'Шаг истории  ·  медиана',fmt(r.intervals,0,' мс'));
            field(2,'Наибольшая цель',fmt(r.maxTarget,3,'°'));
            const info=!isFast?'Нужен быстрый режим':!r.pairs?'Нет данных':r.stationary===r.pairs?'Только стоянка':
                r.isolated?'Разрывы опроса':r.maxTarget<0.2?'Цель ниже 0,2°':'Нет полного перехода';
            field(3,lag?(lag.lagSame?'Один кадр · ':'Отклик в ')+time(lag.at):'Отклик HSR',
                lag?(lag.lagLow?lag.lagLow+'–'+lag.lagHigh:'до '+lag.lagHigh)+' мс':info,lag?aqua:gold);
        }
        action(16,295,'Источник',actions.select);
        action(328,265,'Назад',actions.review);
        const modes=isWheel && r.modes && r.modes.map(i=>['DSC ON','DSC OFF','Старт','','TRACTION'][i]).join(' / ');
        const note=isFast && r.count?'Оценок отклика  '+r.events+'    Разрывов HSR  '+r.gaps:modes||'Данные на момент открытия';
        label(!cv.own?'Выбор — источник, просмотр — назад':note,1552,bottom-30,22,muted,'right');
    } else if(page===3 && v.fast) {
        const run=v.run, now=v.elapsed, left=now-WINDOW;
        const area=bottom-134, half=(area-10)/2;
        const angle=(a,d)=>fmt(a,d,'°');
        const chart=(u,title,k,clr,dec,minimum,y)=>{
            const list=run.lines[u], points=list.filter(r=>r.end>=left && r.end<=now);
            const recent=run.last[u], age=recent?now-recent.end:Infinity;
            const fresh=age<800, prior=!fresh && age<(u==='EPS'?3200:1250);
            const fields=u==='HSR'?['target',k]:[k];
            let max=minimum;
            for(const r of points) for(const key of fields) if(ok(r[key])) max=Math.max(max,Math.abs(r[key]));
            const step=u==='HSR'?(max<=0.5?0.1:0.5):(max<=100?10:50);
            max=Math.ceil(max/step)*step;
            const mid=y+(half+40)/2, h=(half-72)/2;
            const x0=138, x1=1076;
            panel(16,y,1084,half);
            label(title,40,y+36,23,clr,'left',true);
            num(angle(fresh||prior?recent[k]:null,dec),582,y+36,26,prior?muted:white,'right');
            if(prior) label(fmt(age/1000,1,' с назад'),u==='EPS'?636:914,y+36,18,muted,u==='EPS'?'left':'right');
            if(u==='HSR') label('Цель  '+angle(fresh?recent.target:null,2),636,y+36,22,gold);
            label('Пик  '+angle(run.peak[k],dec),1074,y+36,22,white,'right');
            for(const i of [-1,0,1]) {
                const line=mid-h*i;
                cv.line(x0,line,x1,line,1,i?'#263950':'#536981');
                label(i?fmt(i*max,dec):'0',122,line+6,18,muted,'right');
            }
            for(let i=0;i<5;i++) {
                const x=x0+(x1-x0)*i/4;
                cv.line(x,mid-h,x,mid+h,1,'#2a3c51');
            }
            for(const key of fields) {
                const target=key==='target', color=target?gold:clr;
                let prev=null;
                for(const r of points) {
                    if(!ok(r[key])) { prev=null; continue; }
                    const x=x0+(x1-x0)*(r.end-left)/WINDOW, v=mid-h*r[key]/max;
                    if(prev && !r.cut) cv.line(prev.x,prev.y,x,v,target?5:2,color);
                    else cv.circle(x,v,2,color);
                    prev={x,y:v};
                }
                if(prev) cv.circle(prev.x,prev.y,target?5:3,color);
            }
            if(!points.length) label(errors[u]||errors[u==='HSR'?'DB33':'DB57']||s.reason||'Ждём данные',610,mid-10,21,muted,'center');
        };
        chart('EPS','Передняя рейка  ·  шестерня','pinion',blue,1,10,54);
        chart('HSR','Задняя ось  ·  факт','actual',aqua,2,0.2,64+half);
        panel(1114,54,470,area);
        const lag=run.lag;
        label('Задержка HSR  ·  оценка',1140,94,25,white,'left',true);
        num(lag?(lag.low?lag.low+'–'+lag.high:'до '+lag.high)+' мс':'—',1140,151,38,aqua);
        label('От цели до факта  ·  порог ±0,2°',1140,185,21,muted);
        label(lag?(run.same?'Один ответ HSR':'Последний замер')+'  ·  '+Math.floor((now-lag.end)/1000)+' с назад':
            run.pending && run.last.HSR && now-run.last.HSR.end<=1250 && now-run.pending.latest<=1500?'Ждём отклик':
            run.gap || (run.last.HSR && now-run.last.HSR.end>1250)?'Разрыв опроса HSR':'Нет полного перехода',1140,217,20,muted);
        sep(1140,235,414);
        for(const [i,u] of ['EPS','HSR'].entries()) {
            const y=275+i*42, r=run.last[u];
            label('Интервал '+u,1140,y,22,muted);
            label(errors[u]||errors[u==='HSR'?'DB33':'DB57']||fmt(r && now-r.end<(u==='EPS'?3200:1250)?run.period[u]:null,0,' мс'),1556,y,21,white,'right');
        }
        label('HSR за 12 с',1140,359,22,muted);
        label(fmt(run.frequency(now),2,' Гц'),1556,359,22,white,'right');
        label(v.hold?'Пауза':s.reason||v.storage,1140,bottom-104,22,gold);
        label(run.count+' зам.',1556,bottom-104,21,white,'right');
        action(16,310,v.hold?'Продолжить':'Пауза',actions.pause);
        action(346,300,'Новый замер',actions.restart);
        action(666,292,'К рулевому',actions.fast);
        label(cv.own?'Время идёт слева направо':'Выбор — выйти, просмотр — пауза',1556,bottom-30,21,muted,'right');
    } else if(page===3) {
        car(cv,800,cy-24,s.actual);
        [[16,'Передняя рейка  ·  EPS',blue],[966,'Задняя ось  ·  HSR',aqua]].forEach((item,i)=>{
            const x=item[0], col=item[2];
            panel(x,54,618,bottom-58);
            label(item[1],x+30,106,28,col);
            const n=i?s.actual:s.pinion;
            num(fmt(n,2,'°'),x+30,cy-48,68,white);
            label(i?'Фактический угол':'Угол шестерни рейки',x+30,cy,25,muted);
            sep(x+30,cy+34,556);
            const lines=i?[['Цель',fmt(s.target,2,'°')],['Факт − цель',fmt(diff(n,s.target),2,'°')]]:
                [['Состояние датчика',s.quality===3?'Достоверно':s.quality==null?'—':'Код '+s.quality],['Руль  ·  исходный код',fmt(s.raw,0)]];
            lines.forEach((r,j)=>{ label(r[0],x+30,cy+90+j*59,25,muted); num(r[1],x+586,cy+90+j*59,28,col,'right'); });
            label(i?errors.HSR||errors.DB33||'HSR  ·  DB33':errors.EPS||errors.DB57||'EPS  ·  DB57',x+30,bottom-26,20,muted);
        });
        action(647,306,'Быстрый режим',actions.fast);
        action(350,254,'Итоги',actions.review);
        if(!cv.own) {
            label('Выбор · быстрый режим',800,bottom-36,20,muted,'center');
            label('Просмотр · итоги',585,bottom-26,20,blue,'right');
        }
    } else if(page===4 && v.metric===4) {
        const pair=compare(rows);
        panel(16,54,1568,bottom-142);
        label('Высота до и после перерыва',44,105,27,white);
        if(pair.length) {
            [768,1140,1536].forEach((x,i)=>label(i<2?time(pair[i].at,true):'Изменение, мм',x,105,24,muted,'right'));
            wheels.forEach((name,i)=>{
                const y=170+i*58;
                sep(44,y-40,1490);label(name,44,y,26,white);
                const a=pair[0].height[i],b=pair[1].height[i];
                [a,b,b-a].forEach((n,j)=>num(fmt(n,1),[768,1140,1536][j],y,28,[muted,blue,aqua][j],'right'));
            });
        } else {
            label('Пока нет двух замеров при 0 км/ч до и после перерыва от 15 минут',800,cy-24,28,muted,'center');
        }
        label('Сравнивайте на одной площадке при одинаковой загрузке. Изменение высоты само по себе не доказывает утечку.',44,bottom-108,21,muted);
        action(16,308,'Показатель',actions.select);
        label(v.archiveError||(s.demo?'Пример сравнения':'Последняя пара замеров  ·  0 км/ч'),1550,bottom-30,22,muted,'right');
    } else if(page===4) {
        const metrics=[['Высота','мм',wheels],['Задняя ось','°',['Факт','Цель']],['Давление','бар',['EHC']],['Температура','°C',['EHC']]];
        const wheel=v.metric-5, damper=wheel>=0;
        const m=damper?[wheels[wheel]+'  ·  клапан 1','мА',['Факт','Цель']]:metrics[v.metric], colors=[blue,aqua,gold,'#caabff'];
        const end=Math.max(0,rows.length-v.offset), list=rows.slice(Math.max(0,end-60),end);
        const vals=r=>damper?[r.current[wheel],r.set[wheel]]:[r.height||[],[r.actual,r.target],[r.pressure],[r.temperature]][v.metric];
        const data=[].concat(...list.map(vals)).filter(ok);
        panel(16,54,1568,bottom-142);
        label(m[0]+'  ·  '+m[1],44,103,27,white);
        label(list.length?time(list[0].at,true)+'   —   '+time(list[list.length-1].at,true):'Нет записей',1100,103,22,muted,'right');
        const hi=data.length?Math.max(...data):1, lo=data.length?Math.min(...data):0;
        const span=Math.max(0.1,hi-lo), top=hi+span*0.12, base=lo-span*0.12;
        const Y=n=>141+(top-n)/(top-base)*(bottom-269);
        for(let i=0;i<=3;i++) {
            const n=base+(top-base)*i/3, y=Y(n);
            sep(150,y,950); if(data.length) label(fmt(n,2),133,y+7,20,muted,'right');
        }
        if(!data.length) label('Нет измерений для графика',610,cy,27,muted,'center');
        m[2].forEach((title,i)=>{
            const color=colors[i],y=160+i*65;
            label(title,1150,y,22,color);
            num(list.length?fmt(vals(list[list.length-1])[i],damper?0:2):'—',1552,y,23,white,'right');
            let prev;
            list.forEach((r,j)=>{
                const n=vals(r)[i],x=150+948*j/Math.max(1,list.length-1);
                if(!ok(n)) { prev=null; return; }
                if(prev && r.at>prev.at && r.at-prev.at<12000) cv.line(prev.x,prev.y,x,Y(n),3,color);
                cv.circle(x,Y(n),3,color);
                prev={x,y:Y(n),at:r.at};
            });
        });
        if(damper && list.length) {
            label('Скорость в конце',1150,302,22,muted);
            num(speedText(list[list.length-1].speed),1552,302,23,white,'right');
        }
        label('По порядку записи  ·  до 60 точек',150,bottom-101,19,muted);
        action(16,308,'Показатель',actions.select);
        action(344,230,'Раньше',actions.older,end<=60);
        action(594,230,'Позже',actions.newer,!v.offset);
        label(v.archiveError||(!cv.own?'Выбор — показатель, просмотр — период':s.demo?'Пример графика':v.record?'Записей  '+rows.length:'Запись выключена'),1550,bottom-30,22,muted,'right');
    } else if(page===6) {
        const values=s.wheels||[], quality=s.wheelQuality||[];
        const center=524, axisY=cy+8;
        panel(16,54,1016,bottom-58); panel(1048,54,536,bottom-58);
        car(cv,center,axisY,s.actual);
        [0,1,2,3].forEach(i=>{
            const dir=i%2?1:-1, front=i<2, x=center+dir*307, y=axisY+(front?-109:109);
            const col=front?blue:aqua, speed=values[i], q=quality[i];
            const link=ok(speed)?col:muted;
            cv.line(center+dir*104,y,center+dir*155,y,2,link);
            cv.circle(center+dir*155,y,4,link);
            label(wheels[i],x,y-49,24,white,'center');
            num(fmt(speed,2,' км/ч'),x,y+12,44,link,'center');
            label('Высота  '+fmt(h[i],1,' мм'),x,y+54,22,muted,'center');
            if(!ok(speed) && ok(q) && q>=0 && q<=50)
                label(q<10?'Нет сигнала':'Слабый сигнал',x,y+84,19,gold,'center');
        });
        sep(46,axisY+5,338); sep(664,axisY+5,338);
        label('Режим стабилизации',1078,101,24,muted);
        const mode=s.dscMode||'—';
        num(mode,1078,160,mode.length>12?35:46,!s.dscMode?muted:mode==='DSC ON'?aqua:gold);
        sep(1078,187+ex/4,476);
        label('Разница скоростей колёс',1078,230+ex/2,24,muted);
        num(fmt(s.spread,2,' км/ч'),1078,cy+14,43,ok(s.spread)?white:muted);
        sep(1078,316+ex/2,476);
        [['Тяга  ·  ASC',s.ascState],['Курс  ·  FDR',s.fdrState]].forEach((row,i)=>{
            const y=366+ex*0.75+i*49;
            label(row[0],1078,y,24,muted);
            num(row[1]||'—',1554,y,25,row[1]?white:muted,'right');
        });
        sep(1078,bottom-66,476);
        const error=errors.DSC||errors.DBE4||errors.DC6D||errors.DC6E;
        label(s.demo?'Только демонстрация':s.reason||error||v.offroadStatus||'Только чтение',
            1078,bottom-26,21,s.demo||error?gold:muted);
        if(!s.demo && !s.reason && !error && ok(s.wheelHz))
            num(fmt(s.wheelHz,1,' Гц'),1554,bottom-26,22,aqua,'right');
    } else {
        const all=[];
        const complete=units.every(u=>s.scans[u] && s.scans[u].mask===12);
        units.forEach(u=>{ if(s.scans[u]) s.scans[u].value.forEach(d=>all.push([u,d])); });
        const pages=Math.max(1,Math.ceil(all.length/5)); v.codes%=pages;
        panel(16,54,857,bottom-142); panel(888,54,696,bottom-142);
        label('Блок',44,102,23,muted); label('Версия',234,102,23,muted); label('Ошибки  ·  маска 0C',837,102,23,muted,'right');
        units.forEach((u,i)=>{
            const y=166+i*69, scan=s.scans[u];
            sep(44,y-44,790);
            num(u,44,y,29,white);
            label(ids[u]||errors[u]||'—',234,y,24,errors[u]?gold:blue);
            const partial=scan && scan.mask!==12;
            const result=scan && ((partial?'Только '+(scan.mask===4?'04':'08'):time(scan.at))+'    '+scan.value.length+' шт.');
            label(errors[u]&&ids[u]?errors[u]:errors['DTC'+u]||result||'Не читали',837,y,24,partial?gold:scan?aqua:muted,'right');
        });
        label((!complete && all.length?'Неполный скан':'Коды')+'  ·  '+(v.codes+1)+' / '+pages,920,102,24,white);
        label('Статус',1550,102,23,muted,'right');
        all.slice(5*v.codes,5*v.codes+5).forEach((row,i)=>{
            const y=156+i*49;label(row[0],920,y,23,muted);num(row[1].code,1040,y,25,gold);
            label('0x'+row[1].status.toString(16).toUpperCase(),1550,y,24,muted,'right');
        });
        if(!all.length) label(complete?'По маске 0C кодов нет':'Нет полного скана',1236,cy-25,27,complete?muted:gold,'center');
        action(16,300,s.scanning?'Читаем…':'Читать ошибки',actions.scan,s.demo||s.scanning||!s.stopped||s.reason);
        action(330,260,'Ещё коды',actions.select,pages===1);
        action(605,258,'Сверить блоки',actions.reset,s.demo||s.scanning);
        label(s.demo?'Только демонстрация':s.reason||(!s.stopped?'Нужно подтверждение 0 км/ч':cv.own?'Только чтение  ·  без сброса':'Просмотр — читать ошибки, выбор — ещё коды'),1550,bottom-30,22,muted,'right');
    }
}
module.exports={draw,tabs};
