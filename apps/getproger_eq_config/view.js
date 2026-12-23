'use strict';
const G=require('./kit/gauges');
const M=require('./profile-model');
const S=require('./studio');
const Tabs=require('./tabs');
const Pictures=require('./pictures');
const BMW=require('./bmw');
const bmwArt=[0,3,5,4,1];
const bmwX=i=>35+i*310;
const bg='#0a0c0f', ink='#f4f2ee', gold='#efc58d', pale='#ffe3b5', dim='#abb0b7',
    quiet='#747a83', rule='#32363c', panel='#181b20', cool='#99c9d6', warning='#ffab89';
const title={Studio:'Сцены',Profiles:'Эквалайзер',Scene:'Салон',Surround:'Объём',Memory:'Память',Settings:'Настройки'};
const palette=t=>Object.assign({},t,{bg,text:ink,dim,sel:gold,selText:pale,accent:gold,marker:gold,bar:gold});
const labels={bass:'Бас',treble:'ВЧ',balance:'Баланс',fader:'Перед / зад',surroundLevel:'Уровень'};
M.eqIds.forEach((id,i)=>{const n=M.frequencies[i];labels[id]=n<1000?n+' Гц':(n/1000)+' кГц';});
const tickAt=y=>M.tick((255-y)/9.1);
const levelAt=x=>Math.max(-2,Math.min(2,Math.round((x-1120)/176)));
const position=(x,y)=>({balance:M.tick((x-790)/12),fader:M.tick((246-y)/13.5)});
const value=(s,id)=>id in s.draft?s.draft[id]:s.ticks[id];
const sign=n=>n>0?'+'+n:String(n);
const describe=(bank,v,empty)=>(S.matches(bank,v)||{}).name||empty;
const sceneX=i=>35+i*258;
const slots=['1','2','3','before'];
const which=v=>S.scenes.indexOf(S.matches(S.scenes,v));
function draw(r,t,s,a){
    const tabs=Tabs.entries(s.audioType), targets=[], mix=Object.assign({},s.ticks,s.draft);
    const field=id=>id in s.ticks, draft=id=>id in s.draft, enabled=s.enabled;
    const pending=Object.keys(s.draft).length, controls=Object.keys(s.ticks).length;
    // A live BMW profile occupies the switch's display slot only. The cached
    // layout, the draft and the twelve-value memory bank are not readings.
    const profileName=s.bmw&&BMW.valid(s.bmw.id)?BMW.names[s.bmw.id]:null;
    const countProfile=profileName&&!field('surround')&&!s.blocking&&
        (controls<12||!!s.bmw.guard);
    const count=controls+(countProfile?1:0);
    const native=s.tab==='Studio' && (s.bmw || (s.bmwLayout && {id:null}));
    const pick=!!(native&&native.guard&&enabled&&s.history&&!s.reading&&!pending);
    const complete=M.controls.every(field), axes=field('balance')&&field('fader');
    const ready=p=>enabled&&S.available(p,s.ticks);
    const mode=S.quickMode(s.ticks);
    const liveProfile=mode==='tone' ? S.hk.find(p=>M.controls.every(k=>p.values[k]===s.ticks[k])) :
        mode==='full' && S.matches(S.hk,s.ticks);
    const profile=S.full(mix)&&S.matches(S.hk,mix);
    const genre=profile?profile.name:describe(S.colors,mix,complete?'Вручную':'Неполный EQ');
    const scene=describe(S.scenes,mix,'Нет данных');
    const seat=describe(S.seats,mix,axes?'Вручную':'Нет данных');
    const text=(str,x,y,size,color,align)=>r.text(String(str),x,y,size,color||ink,
        {font:'label',literal:true,align:align||'left'});
    const mid=(str,x,y,size,c)=>text(str,x,y,size,c,'center');
    const right=(str,x,y,size,c)=>text(str,x,y,size,c,'right');
    const line=(x,y,X,Y,c,w)=>r.line(x,y,X,Y,w||1,c||rule);
    const rect=(x,y,w,h,c,rad)=>r.roundRect(x,y,w,h,rad||8,c);
    const border=(x,y,w,h,c,l,rad)=>r.strokeRoundRect(x,y,w,h,rad||8,l||1,c);
    const ring=(x,y,R,c,l)=>r.arc(x,y,R-(l||1),R,0,360,c);
    const hit=(key,x,y,w,h,run,slider)=>targets.push({key,x,y,w,h,run,slider,r:8});
    const empty=(x,y)=>mid(s.reading?'Запрос данных BMW':'Нет доступных регуляторов',x,y,28,dim);
    const check=(x,y,c)=>{line(x-8,y,x-2,y+6,c,3);line(x-2,y+6,x+9,y-7,c,3);};
    function keycap(key,label,x,y,w,active,run,style,h){
        h=h||56;
        const strong=active&&style==='primary', selected=style==='selected', icon=key==='minus'||key==='plus';
        const edge=selected?gold:active?'#454950':'#292c31';
        const c=!active?quiet:strong?'#17130e':selected?pale:ink;
        if(strong)r.card(x,y,w,h,8,[[0,'#ffe2b1'],[1,'#d7aa72']]);
        else {
            rect(x,y,w,h,selected?'#30271e':active?'#1a1e23':'#121519');
            border(x,y,w,h,edge,selected?1.8:1);
        }
        const cx=x+w/2,cy=y+h/2;
        if(icon){
            line(cx-10,cy,cx+10,cy,c,2.7);
            if(key==='plus')line(cx,cy-10,cx,cy+10,c,2.7);
        } else mid(label,cx,cy+8,24,c);
        if(active && run)hit(key,x,y,w,h,run);
    }
    function curve(points,width,c){
        const path=[];
        for(let i=1;i<points.length;i++){
            const l=points[i-1],q=points[i],d=q[1]-l[1];
            // Monotone cubic interpolation through the actual handle positions.
            const slope=(a,b)=>a*b<=0?0:2*a*b/(a+b);
            const left=i===1?d:slope(l[1]-points[i-2][1],d);
            const right=i===points.length-1?d:slope(d,points[i+1][1]-q[1]);
            for(let j=0;j<16;j++){
                const v=j/16,t=1-v;
                path.push([l[0]+(q[0]-l[0])*v,l[1]+d*v*v*(3-2*v)+v*t*(t*left-v*right)]);
            }
        }
        if(points.length>1){path.push(points[points.length-1]);r.polyline(path,width,c);}
    }
    function wave(x,y,w,height,depth){
        for(let j=0;j<depth;j++){
            const points=[];
            for(let k=0;k<=60;k++){
                const f=k/60;
                points.push([x+w*f,y+height*Math.sin(Math.PI*f)*Math.sin(7*f+j*.16)*(1-j*.018)]);
            }
            r.polyline(points,1.3,j===0?gold:'#c2945a54');
        }
    }
    function slider(id,x){
        const current=mix[id], y=255-current*9.1, original=255-s.ticks[id]*9.1;
        const focused=s.editing===id, edited=draft(id)&&current!==s.ticks[id];
        const c=focused?pale:edited?gold:ink;
        if(focused)border(x-50,113,100,291,'#b89563',1.5);
        mid(labels[id],x,141,22,focused?gold:dim);
        line(x,164,x,346,'#55585e',2);
        for(let k=-10;k<=10;k+=5){
            const yy=255-k*9.1,l=k===0?10:5;
            line(x-l,yy,x+l,yy,k===0?'#aaa197':'#686b70',1.2);
        }
        if(current)line(x,255,x,y,gold,3);
        if(edited)r.circle(x+20,original,4.2,cool);
        r.circle(x,y,15,'#07090be6');ring(x,y,13,c,2.4);r.circle(x,y,7.5,c);
        mid(sign(current),x,390,29,c);
        if(enabled)hit('slider-'+id,x-51,113,102,291,()=>a.select(id),id);
    }

    // One contiguous photography pass, also used by the local software renderer.
    r.clear(bg);
    if(s.diag){
        const d=s.diag,n=d.shots.length,result=d.result,offset=d.page*4;
        const pages=Math.max(1,Math.ceil(d.rows().length/4));
        const confirm=d.resetUntil>Date.now();
        const time=at=>new Date(at).toTimeString().slice(0,8);
        const steps=['Исходный профиль','Другой профиль','Снова исходный'];
        const help=[
            ['Оставьте исходный профиль BMW.','Запомните его название.'],
            ['Выберите другой профиль в BMW.','Остальные настройки не меняйте.'],
            ['Верните первый профиль в BMW.','Снимите показания ещё раз.'],
            ['Сравнение завершено.','Повторите для проверки связи.']
        ][n];
        text('Диагностика профилей',36,87,32,ink);
        text('Только чтение   /   На стоянке',37,122,22,gold);
        line(494,58,494,400);
        steps.forEach((v,i)=>{
            const y=147+i*62;
            rect(35,y,431,54,i===n?'#31271e':panel);
            text(String(i+1),52,y+35,23,i===n?gold:dim);
            text(v,88,y+35,23,i===n?pale:ink);
            right(d.shots[i]?time(d.shots[i].at):i===n?'сейчас':'—',449,y+35,21,d.shots[i]?cool:dim);
        });
        help.forEach((v,i)=>text(v,36,365+i*31,22,i?dim:ink));
        text(d.probe?'Проверка источников EQ':d.details?'Ошибки чтения':n===3?'Вернулись к исходному значению · '+result.candidates:n===2?'Различия двух снимков':'Сравнение параметров',526,88,30);
        right('Снимки  '+n+' / 3',1564,86,22,gold);
        line(525,109,1564,109);
        const xcol=[944,1100,1255];
        if(d.details||d.probe){
            text(d.probe?'Статус':'Снимок',546,146,22,dim);
            text('Источник',694,146,22,dim);
            text(d.probe?'Результат':'Причина',980,146,22,dim);
        }else{
            text('Параметр',528,146,22,dim);
            ['До','Смена','Возврат'].forEach((v,i)=>mid(v,xcol[i],146,22,dim));
            right('Результат',1559,146,22,dim);
        }
        d.rows().slice(offset,offset+4).forEach((row,i)=>{
            const y=159+i*49,c=row.rank===0?cool:row.rank===1?gold:warning;
            rect(525,y,1039,45,i%2?bg:panel);
            if(d.details||d.probe){
                if(d.probe)text(row.ok?'Есть ответ':'Ошибка',546,y+31,22,row.ok?cool:warning);
                else text(row.shot,552,y+31,24,gold);
                text(row.source+(row.source.indexOf('car:')===0?' · доп. EQ':''),694,y+31,23);
                text(row.reason,980,y+31,row.reason.length>38?18:22,row.ok?ink:warning);
                return;
            }
            text(row.id,538,y+31,24);
            row.values.forEach((v,j)=>mid(v,xcol[j],y+31,23,v==='?'||v==='ошибка'?warning:ink));
            right(row.label,1550,y+31,22,c);
        });
        if(!d.rows().length)mid(n<2?'Для сравнения нужны два снимка':'Значения совпадают',1044,263,26,dim);
        const numeric=result.candidates+result.changed;
        const issues=result.issues.length;
        keycap('diag-probe',d.probe?'К снимкам':'Проверить EQ',525,354,212,!s.reading,a.checkEQ,d.probe?'selected':'',56);
        if(d.probe)text('Разовая проверка · снимки не изменены',760,391,21,dim);
        else{
            if(issues)keycap('diag-errors',d.details?'Сравнение':'Ошибки · '+issues,752,354,206,!s.reading,a.diagDetails,d.details?'selected':'',56);
            const summary=n<2?'Снимки хранятся в приложении':'Изменений '+numeric+'  ·  Пропусков '+result.gaps;
            text(d.details?'Доп. EQ · служба эквалайзера':summary,issues?975:758,391,20,dim);
        }
        if(pages>1){
            keycap('diag-prev','',1300,354,74,d.page>0,()=>a.diagPage(offset/4-1),'',56);
            mid((d.page+1)+' / '+pages,1432,390,21,dim);
            keycap('diag-next','',1490,354,74,d.page+1<pages,()=>a.diagPage(offset/4+1),'',56);
            [-1,1].forEach(dir=>{
                const x=1432+dir*95,c=d.page+dir<0||d.page+dir>=pages?quiet:ink;
                line(x-5*dir,372,x+5*dir,382,c,3);
                line(x-5*dir,392,x+5*dir,382,c,3);
            });
        }
        line(35,418,1565,418);
        keycap('diag-back','Назад',35,437,177,true,a.closeDiag,'',64);
        const status=s.reading?'Чтение BMW…':confirm?'Стереть только эту серию снимков?':d.message||
            (d.probe?'Проверка завершена':n===3?'Сравнивайте строки «Вернулось»':'Профиль выбирается в меню BMW');
        text(status,239,476,status.length>54?18:22,d.message||confirm?warning:dim);
        keycap('diag-reset',confirm?'Подтвердить':'Новая серия',932,437,246,n>0&&!s.reading,a.resetDiag,'',64);
        keycap('diag-shot',n===3?'Серия готова':'Сделать снимок '+(n+1),1195,437,369,n<3&&!s.reading,()=>a.capture(n),'primary',64);
        r.targets=targets;s.targets=targets;
        G.frame(r,palette(t),tabs.map(k=>title[k]),tabs.indexOf(s.tab),[]);
        return;
    }
    const photos=s.photos!==false;
    if(photos){
        if(native)bmwArt.forEach((id,i)=>Pictures.paint(r,id,bmwX(i),139,290,258));
        else if(s.tab==='Studio')S.scenes.forEach((p,i)=>Pictures.paint(r,i,sceneX(i),139,240,258));
        if(s.tab==='Scene'&&axes)Pictures.paint(r,6,638,43,304,371);
        if(s.tab==='Surround')Pictures.paint(r,7,229,113,226,226);
        if(s.tab==='Memory')slots.forEach((k,i)=>{
            const v=s.slots&&s.slots[k];
            if(v&&which(v)>=0)Pictures.paint(r,which(v),38,117+i*75,64,64);
        });
        if(s.tab==='Settings')Pictures.paint(r,7,87,105,218,218);
    }
    if(s.tab==='Studio'){
        const toneReady=!pending&&mode&&!!s.slots&&(mode!=='tone'||!!s.toneSlots);
        const quick=enabled&&!s.reading&&toneReady;
        const lit=quick || (native ? toneReady&&!s.blocking : s.reading);
        text(native?'Тембр · EQ':mode==='tone'?'Только тембр':'Профили звука',35,79,27,gold);
        text(pending?'Меняем звук…':!mode?'Мало данных':!s.slots||mode==='tone'&&!s.toneSlots?'Нет памяти':mode==='tone'&&!native?'9 регуляторов':'В одно касание',36,108,20,dim);
        S.hk.forEach((p,i)=>{
            const x=248+i*259,on=liveProfile===p;
            const color=on?pale:lit?ink:quiet;
            rect(x,53,246,69,on?'#31271e':'#171b20',10);
            border(x,53,246,69,on?gold:'#41474e',on?2:1,10);
            if(on){r.circle(x+28,87,14,gold);check(x+28,87,bg);}
            else M.eqIds.slice(0,5).forEach((id,j)=>{
                const h=7+(p.values[id]+2)*3;
                line(x+17+j*5,87-h/2,x+17+j*5,87+h/2,lit?gold:quiet,3);
            });
            mid(p.name,x+143,96,25,color);
            if(quick)hit('hk-'+i,x,53,246,69,()=>a.quick(p,mode));
        });
        line(1040,62,1040,113,'#514639');
        if(native){
            const prev=s.previous;
            const canReturn=pick&&BMW.valid(prev)&&!(Date.now()<s.undoUntil);
            keycap('bmw-undo-'+native.id+'-'+prev,BMW.valid(prev)?'Вернуть «'+BMW.names[prev]+'»':'Нет предыдущего профиля',
                1064,54,501,BMW.valid(prev)&&native.guard&&!s.blocking&&!pending,
                canReturn?()=>a.chooseProfile(prev,native,true):null,'',67);
            BMW.names.forEach((name,i)=>{
                const x=bmwX(i),on=native.id===i,selected=s.switching===i;
                if(!photos)wave(x+20,221,250,18+i*6,10);
                r.gradientRect(x,139,290,258,[[0,'#080a0b45'],[.36,'#080a0b00'],[.77,'#080a0bdc'],[1,'#080a0bff']]);
                border(x,139,290,258,on?gold:selected?cool:'#ffffff37',on||selected?3:1,5);
                if(on){r.circle(x+255,172,17,pale);check(x+255,172,bg);}
                text(name,x+17,343,30,on?pale:selected?cool:ink);
                text(on?'Активен в BMW':selected?'Переключаем…':'Профиль BMW',
                    x+18,377,21,on?gold:selected?cool:dim);
                if(pick && !on)hit('bmw-'+i,x,139,290,258,()=>a.chooseProfile(i,native));
            });
        }else{
        keycap('space-only','Только объём',1064,60,250,!s.writing&&field('surround'),()=>a.voiced(false),field('surround')&&!s.voiced?'selected':'');
        keycap('with-eq','Объём + EQ',1325,60,240,!s.writing&&complete&&field('surround'),()=>a.voiced(true),field('surround')&&s.voiced?'selected':'');
        S.scenes.forEach((p,i)=>{
            const x=sceneX(i), on=scene===p.name, available=S.available(p,s.ticks)&&(!s.voiced||complete);
            const selected=on&&(profile||!s.voiced||S.matches([S.tones[i]],mix));
            if(!photos)wave(x+10,222,220,18+i*6,10);
            r.gradientRect(x,139,240,258,[[0,'#080a0b0c'],[.40,'#080a0b00'],[.74,'#080a0bdc'],[1,'#080a0bff']]);
            if(!available)r.fillRect(x,139,240,258,'#090b0dbc');
            if(selected){
                border(x-2,137,244,262,gold,3,3);
                r.circle(x+209,170,17,pale);check(x+209,170,bg);
            }else border(x,139,240,258,'#ffffff27',1,2);
            text(p.name,x+16,345,33,selected?pale:available?ink:dim);
            text(available?p.hint:'Недоступно',x+17,377,20,selected?gold:'#c2c3c4');
            if(available&&enabled)hit('scene-'+i,x,139,240,258,()=>a.scene(i));
        });
        }
    }else if(s.tab==='Profiles'){
        const page=s.page, max=s.profiles?4:1, old=page>1;
        text(old?'Архив EQ':'Жанры',36,94,34);
        right((page+1)+'   /   '+(max+1),411,93,22,dim);
        const items=old?s.names.slice((page-2)*6,(page-1)*6):S.genres.slice(page*6,page*6+6);
        items.forEach((p,j)=>{
            const name=old?p.replace('Custom ','Свой '):p.name;
            keycap('profile-'+(page*6+j),name,35+(j%2)*195,115+Math.floor(j/2)*73,183,
                enabled&&complete,()=>old?a.legacyProfile(p):a.commit(p.values),!old&&name===genre?'selected':'',60);
        });
        keycap('prev','Назад',35,343,183,page>0,()=>a.page(page-1));
        keycap('next','Далее',230,343,183,page<max,()=>a.page(page+1));
        line(446,65,446,398);
        const ids=M.controls.filter(field);
        text(genre,480,94,34,gold);
        right('Регуляторы   '+ids.length+' / 9',1558,91,21,dim);
        if(!ids.length)empty(1000,250);
        const gap=Math.min(196,978/Math.max(1,ids.length-1));
        const X=i=>1025+gap*(i-(ids.length-1)/2);
        if(complete){
            for(let j=-2;j<=2;j++)line(491,255+j*45.5,1557,255+j*45.5,j?'#20242a':'#43464b',1);
            const points=ids.map((id,i)=>[X(i),255-mix[id]*9.1]).slice(1,-1);
            for(const x of [X(.5),X(7.5)])line(x,163,x,347,'#34373c');
            curve(points,11,'#302922');curve(points,6,'#5e4930');curve(points,2.5,gold);
        }
        ids.forEach((id,i)=>slider(id,X(i)));
    }else if(s.tab==='Scene'){
        text('Фокус в салоне',36,94,35);
        S.seats.forEach((p,i)=>{
            const y=108+i*60,on=seat===p.name;
            if(on){rect(35,y,405,54,'#2c251d');rect(35,y+7,4,40,gold,2);check(407,y+27,gold);}
            else line(49,y+55,434,y+55,'#25282d');
            text(p.name,60,y+36,26,on?pale:ready(p)?ink:quiet);
            if(ready(p))hit('seat-'+i,35,y,405,54,()=>a.commit(p.values));
        });
        if(axes){
            if(!photos)for(const x of [677,821])for(const y of [146,277])border(x,y,82,89,quiet,2,20);
            mid('Л',574,253,23,dim);mid('П',1006,253,23,dim);
            line(631,246,949,246,'#ffefcc5a');line(790,92,790,392,'#ffefcc5a');
            const dot=(v,live)=>{
                const x=790+v.balance*12,y=246-v.fader*13.5;
                if(live){r.circle(x,y,10,'#090c0e');r.circle(x,y,6,cool);return;}
                r.circle(x,y,51,'#ffc07520');ring(x,y,48,'#ffcc7c68',1.5);
                r.circle(x,y,31,'#ffb55335');ring(x,y,26,pale,1.8);
                r.circle(x,y,15,bg);r.circle(x,y,10,pale);
            };
            dot(mix,false);
            if(mix.balance!==s.ticks.balance||mix.fader!==s.ticks.fader)dot(s.ticks,true);
            if(enabled)hit('map',637,52,306,354,()=>a.select('balance'),'map');
        }else empty(790,230);
        line(1086,65,1086,398);
        mid(seat,1323,94,32,gold);
        if(field('balance'))slider('balance',1218);
        if(field('fader'))slider('fader',1430);
    }else if(s.tab==='Surround'){
        const on=mix.surround, level=mix.surroundLevel;
        if(!photos){ring(342,226,110,gold,2);r.circle(342,226,36,gold);}
        for(let i=0;i<5;i++){
            const R=123+i*13,active=on&&level>=i-2;
            ring(342,226,R,active?'#e7b97e72':'#373b404d',active?2:1);
            if(active)for(const angle of [90,270])r.arc(342,226,R-3,R,angle-19,angle+19,gold);
        }
        if(!field('surround')&&!field('surroundLevel'))mid(s.surroundReason||'Нет доступных регуляторов',1100,230,25,dim);
        else{
            text('Объёмный звук',703,115,41);
            text(s.bmw?'Профиль BMW · '+BMW.names[s.bmw.id]:field('surround')?(on?'Включён':'Выключен'):(s.surroundReason||'Нет данных'),705,165,field('surround')?27:23,on||s.bmw?gold:dim);
            if(field('surround'))keycap('surround',on?'Выключить':'Включить',1320,82,233,enabled,a.toggleSurround,on?'selected':'primary',64);
            line(705,195,1553,195);
            if(field('surroundLevel')){
                text('Интенсивность',705,244,25,dim);
                right(on?scene:'Сохранённый уровень',1549,244,25,gold);
                line(768,302,1472,302,'#484b51',5);
                if(on&&level>-2)line(768,302,1120+level*176,302,gold,5);
                for(let i=-2;i<=2;i++){
                    const x=1120+i*176;
                    r.circle(x,302,7,'#a5a6a8');
                    if(draft('surroundLevel')&&i===s.ticks.surroundLevel)r.circle(x,279,5,cool);
                    mid(sign(i),x,364,27,i===level?pale:dim);
                }
                const cx=1120+level*176;
                r.circle(cx,302,24,bg);ring(cx,302,21,gold,3);r.circle(cx,302,13,pale);
                if(enabled)hit('slider-surroundLevel',707,260,824,125,()=>a.select('surroundLevel'),'surroundLevel');
            }
        }
    }else if(s.tab==='Memory'){
        const ok=enabled&&!!mode&&!!s.slots;
        text('Память',36,94,35);
        ['Тембр','Сцена','Фокус'].forEach((n,j)=>text(n,297+j*192,93,22,gold));
        const memoryHint=profileName?'M1–M3 · 12 настроек без профиля BMW':'Отдельная память · 12 без переключателя Surround';
        right(!mode?'Недостаточно данных BMW':mode==='tone'?memoryHint:'Выбор сразу меняет звук в BMW',1564,91,22,mode?dim:warning);
        slots.forEach((k,i)=>{
            const v=s.slots&&s.slots[k],y=117+i*75,armed=s.arm&&s.arm.key===k?s.arm:null;
            line(35,y-5,1565,y-5);
            if(!v||!photos||which(v)<0)ring(70,y+32,20,quiet,1.5);
            text(i<3?'M'+k:'До записи',128,y+42,i<3?30:23,i<3?gold:cool);
            const names=[S.colors,S.scenes,S.seats].map(bank=>v?describe(bank,v,'Вручную'):'');
            if(v){
                if(mode==='tone')names[1]='Уровень '+sign(v.surroundLevel);
                const saved=S.matches(S.hk,v);
                if(saved)names[0]=saved.name;
                names.forEach((n,j)=>text(n,297+j*192,y+41,25,j?dim:ink));
                const points=M.controls.map((id,j)=>[875+j*20,y+32-2.5*v[id]]);
                line(870,y+32,1040,y+32,rule,1);curve(points,2,gold);
            }else text('Свободно',297,y+41,24,quiet);
            keycap('load-'+k,i<3?'Включить':'Восстановить',1082,y+5,213,ok&&v,()=>a.recall(k,mode,v));
            if(i===3 && s.toneSlots && s.toneSlots.before)
                keycap('restore-tone','Вернуть тембр',1310,y+5,255,enabled&&mode&&s.slots&&!pending&&!s.reading,()=>a.restoreTone(mode));
            if(i<3)keycap('save-'+k,armed?'Подтвердить':'Сохранить',1310,y+5,255,ok&&!s.reading,()=>a.save(k,mode,armed),armed?'primary':'');
        });
    }else{
        if(!photos)wave(46,195,296,52,12);
        keycap('diagnostic','Диагностика профилей',34,334,335,!pending&&!s.writing,a.openDiag,'selected',65);
        line(393,65,393,398);
        text('Вид панели',455,98,37);
        right('Настройки звука применяются сразу',1550,94,22,dim);
        ['extended','stereo'].forEach((key,i)=>{
            const y=126+i*136,on=s.audioType===key;
            rect(455,y,1094,115,on?'#25211c':panel,10);
            border(455,y,1094,115,on?'#ac8c63':rule,on?1.8:1,10);
            ring(505,y+57,15,on?gold:quiet,2);if(on)r.circle(505,y+57,8,gold);
            text(i?'Только салон':'Все разделы',554,y+47,30,on?pale:ink);
            text(i?'Быстрый доступ к балансу, фейдеру и карте мест':'Сцены, эквалайзер, салон, объёмный звук и память',554,y+86,23,dim);
            if(!s.writing)hit(key,455,y,1094,115,()=>a.audioType(key));
        });
    }
    line(35,418,1565,418,'#3b3e42');
    const state=count?'BMW  ·  '+count+' из 13  ·  '+s.age+' с'+(s.errors?'  ·  ошибки чтения '+s.errors:''):
        s.reading?'Чтение BMW':'Нет показаний BMW';
    const hint=native&&(!profileName?'Нет свежих данных о профиле BMW':!native.guard?'Неполные данные. Смена профиля недоступна':
        !s.history?'Память возврата недоступна':pending?'Меняем тембр…':
        'Коснитесь карточки, чтобы сменить профиль BMW');
    const note=s.blocking?'Проверьте привязки':s.note||hint||(!s.slots?'Память недоступна':
        !count?'Проверьте соединение с аудиосистемой':mode==='tone'&&s.tab==='Studio'?'Профили меняют только тембр. Сцена и фокус сохраняются.':count<13?'Часть функций недоступна':
        profileName?'Прочитаны 12 настроек и профиль BMW':!complete?seat:genre+'   /   '+scene+'   /   '+seat);
    r.circle(44,449,5,!count||s.errors?warning:cool);
    text(state,62,456,20,dim);
    if(native && BMW.valid(native.id))text('В BMW  ·  '+BMW.names[native.id],532,456,22,gold);
    text(pending&&!s.writing?'Отпустите для изменения звука':note,37,495,22,s.error||s.blocking?warning:ink);
    if(s.editing&&field(s.editing)){
        const id=s.editing;
        const canStep=enabled||s.stepId===id;
        keycap('minus','',590,441,76,canStep,()=>a.step(id,-1));
        mid(labels[id]+'  '+sign(mix[id]),782,478,22,ink);
        keycap('plus','',896,441,76,canStep,()=>a.step(id,1));
    }
    const canRefresh=!s.reading&&!s.writing;
    keycap('refresh','Обновить',1391,438,174,native||canRefresh,canRefresh?a.refresh:null,'',63);
    const snapshot=s.undo;
    keycap('undo','Вернуть',1124,438,245,enabled&&!pending&&!!snapshot,()=>a.undo(snapshot),'primary',63);
    r.targets=targets;s.targets=targets;
    G.frame(r,palette(t),tabs.map(k=>title[k]),tabs.indexOf(s.tab),[]);
}
module.exports={draw,value,tickAt,levelAt,position,palette};
