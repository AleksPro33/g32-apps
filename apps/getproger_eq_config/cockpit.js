'use strict';
// Logical pixels. The full-screen renderer owns the iDrive status strip and rotary tab focus.
const Tabs=require('./tabs'), BMW=require('./bmw'), S=require('./studio');
const M=require('./profile-model'), Pictures=require('./pictures');
const blue='#2078ff',ice='#8bd4ff',green='#00d494',gold='#dec08a',dim='#869cb8',
    white='#eef4fc',soft='#bdcee5',amber='#ffad44',muted='#53637b',rule='#8bd4ff26';
const names={Studio:'Сцены',Tone:'Тембр',Cabin:'Салон',Health:'Диагностика',Scene:'Салон',Settings:'Настройки'};
const descriptions=['Чистая мониторная сцена без реверберации','Объёмная акустика симфонического зала',
    'Эффект присутствия в центре живого выступления','Расширенный пространственный объём для видео',
    'Мягкое расслабляющее звучание по всему салону'];
const bands=M.eqIds.concat(['bass','treble']);
const labels=['100 ГЦ','200 ГЦ','500 ГЦ','1 КГЦ','2 КГЦ','5 КГЦ','10 КГЦ','БАС','ВЫСОКИЕ'];
const presets=[
    {name:'Премиум G32',values:{eq100:3,eq200:2,eq500:0,eq1k:1,eq2k:2,eq5k:3,eq10k:4,bass:3,treble:2}},
    S.genres.find(p=>p.name==='Вокал'),
    {name:'Глубокий бас',values:S.toneValues(S.hk[1].values)}
];
const sign=n=>Number.isInteger(n)?(n>0?'+'+n:String(n)):'—';
const track={top:198,bottom:383};
const center=(track.top+track.bottom)/2, spacing=(track.bottom-track.top)/20;
const tickAt=y=>M.tick((center-y)/spacing);
const valid=s=>s.bmw && BMW.valid(s.bmw.id);
function backdrop(r,s,hero){
    if(s.photos!==false){
        Pictures.paint(r,8,0,0,1600,520);
        if(hero===1)Pictures.paint(r,9,50,46,792,445);
        if(hero===2)Pictures.paint(r,10,391,40,818,460);
    }else{
        r.gradientRect(0,0,1600,520,[[0,'#03060d'],[.7,'#06142e'],[1,'#02131b']]);
        if(hero){
            const x=hero===1?448:800;
            for(let i=0;i<11;i++)r.arc(x,268,62+i*13,63+i*13,0,360,i%2?rule:'#2078ff44');
            r.circle(x,268,12,ice);
        }
    }
}
function controls(r,targets){
    const text=(str,x,y,size,c,align,spacing,font)=>r.text(String(str),x,y,size,c||white,
        {literal:true,font:font||'label',align:align||'left',spacing:spacing||0});
    const hit=(key,x,y,w,h,run,slider,track)=>{if(run)targets.push({key,x,y,w,h,run,slider,track,r:2});};
    function action(key,label,x,y,w,run,selected,h){
        h=h||44;
        r.gradientRect(x,y,w,h,selected?[[0,'#2078ff4a'],[1,'#0a3ca81a']]:[[0,'#ffffff0d'],[1,'#ffffff02']]);
        r.fillRect(x,y+h-2,w,2,selected?blue:run||key==='refresh'?'#8bd4ff50':rule);
        const fg=selected?white:(run||key==='refresh')?soft:muted;
        if(key==='minus'||key==='plus'){
            // The ID7 font atlas does not include U+2212.
            const cx=x+w/2,cy=y+h/2;
            r.line(cx-10,cy,cx+10,cy,2.4,fg);
            if(key==='plus')r.line(cx,cy-10,cx,cy+10,2.4,fg);
        }else text(label.toUpperCase(),x+w/2,y+h/2+6,16,fg,'center',1);
        hit(key,x,y,w,h,run);
    }
    return {text,hit,action};
}
function header(r,s,a,targets,main){
    const {text,hit}=controls(r,targets),tabs=Tabs.entries(s.audioType);
    const sel=Tabs.index(s.audioType,s.tab), titles=tabs.map(k=>names[k]);
    const info={tabs:titles,sel,badges:[]};
    if(r.chrome)r.chrome.tabs=info;
    else {
        r.tabInfo=info;r.tabRects=[];
        const xs=tabs.length===2?[36,146]:[36,131,222,314];
        tabs.forEach((key,i)=>{
            const x=xs[i],selected=sel===i;
            const w=text(names[key].toUpperCase(),x,33,18,selected?white:dim,'left',1.3)||names[key].length*11;
            if(selected){
                r.gradientRect(x-7,33,w+14,18,[[0,'#2078ff00'],[.52,'#2078ff2b'],[1,'#2078ff00']]);
                r.fillRect(x,42,w*.55,2,blue);r.fillRect(x+w*.55,42,w*.45,2,green);
            }
            const width=i+1<xs.length?xs[i+1]-x:w+28;
            r.tabRects.push({i,x:x-14,y:0,w:width,h:52});
            if(r.own)hit('tab'+i,x-14,0,width,52,()=>a.tab(i));
        });
    }
    if(!s.diag && s.audioType==='extended'){
        const shortcuts=[['Memory','ПАМЯТЬ  M1–M3',490,159],['Settings','НАСТРОЙКИ',656,128]];
        shortcuts.forEach(([key,label,x,w])=>{
            text(label,x+w/2,32,15,s.tab===key?gold:dim,'center',1.1);
            hit('open-'+key,x,2,w,48,!s.writing&&(()=>a.open(key)));
        });
        if(main){
            const state=main.count?main.count+' из 13'+(s.age&&!s.errors?'  ·  '+s.age+' с':''):s.reading?'Чтение BMW':'Нет показаний BMW';
            text(state+(s.errors?'  ·  ошибки чтения '+s.errors:''),794,32,15,s.errors||!main.count?amber:dim);
            const undo=s.undo;
            if(undo){
                text('ОТМЕНИТЬ',1083,32,15,gold,'center',1);
                hit('undo',1030,2,108,48,s.enabled&&!main.pending&&(()=>a.undo(undo)));
            }
        }
    }
    text(s.bmwLayout||s.bmw?'688 HARMAN KARDON  ·  B&W MENU':'688 HARMAN KARDON',1398,32,14,gold,'right',.9);
    text('ЗВУК 1.0.4',1490,32,15,gold,'right',1);
    for(let i=0;i<74;i++){
        const color=i<37?'#2078ff':'#00d494';
        const opacity=Math.min(210,Math.min(i+1,74-i)*10);
        r.fillRect(60+i*20,518,20,2,color+opacity.toString(16).padStart(2,'0'));
    }
}
function draw(r,s,a,targets,data){
    const {count,pending,mode,mix,complete}=data;
    const {text,hit,action}=controls(r,targets);
    const studio=s.tab==='Studio', cabin=s.tab==='Cabin';
    backdrop(r,s,studio?1:cabin?2:0);
    header(r,s,a,targets,data);
    const profile=s.bmw, name=valid(s)?BMW.names[profile.id]:null;
    const prev=s.previous, hasPrevious=BMW.valid(prev);
    const ready=s.enabled&&!s.reading&&!pending;
    const pick=ready&&name&&profile.guard&&s.history;
    const prior=pick&&hasPrevious&&!(Date.now()<s.undoUntil)&&(()=>a.chooseProfile(prev,profile,true));
    const priorKey='bmw-undo-'+(name?profile.id:'x')+'-'+prev;
    const open=tab=>!s.writing&&(()=>a.open(tab));
    const refresh=!s.reading&&!s.writing&&a.refresh;
    const status=s.blocking?'Проверьте привязки':s.note||(
        !count?'Нет показаний BMW':count<13?'Часть функций недоступна':'');
    if(studio){
        text('ПРОФИЛИ ЗВУЧАНИЯ BMW  ·  ОДНО КАСАНИЕ',914,104,15,gold,'left',1.65);
        text(s.writing?'ПЕРЕКЛЮЧЕНИЕ':name?'ПОДТВЕРЖДЕНО BMW':'НЕТ ПРОФИЛЯ',1554,104,15,name?green:amber,'right',1);
        r.fillRect(914,119,640,1,'#00d49455');
        BMW.names.forEach((label,i)=>{
            const y=134+i*79, active=!!name&&profile.id===i, waiting=s.switching===i;
            if(active||waiting){
                const c=waiting?blue:gold;
                for(let j=0;j<40;j++)r.fillRect(914+16*j,y,16,66,c+Math.round(54*(1-j/40)).toString(16).padStart(2,'0'));
                r.fillRect(914,y,3,66,c);
            }
            r.fillRect(914,y+65,640,1,rule);
            text(label,932,y+30,23,active?white:soft);
            text(descriptions[i],932,y+52,16,dim);
            text(waiting?'ОЖИДАНИЕ':active?'АКТИВЕН':'sink:1:37='+i,1536,y+38,16,waiting?ice:active?gold:dim,'right',1.2);
            if(pick&&!active)hit('bmw-'+i,914,y,640,66,()=>a.chooseProfile(i,profile));
        });
        const issue=!name?'Нет свежих данных о профиле BMW':!profile.guard?'Неполные данные. Смена профиля недоступна':
            !s.history?'Память возврата недоступна':'';
        const message=s.blocking||s.note?status:issue;
        if(message)text(message,46,78,19,s.error||issue||s.blocking?amber:ice);
        if(hasPrevious)action(priorKey,'Вернуть «'+BMW.names[prev]+'»',44,466,286,prior);
        action('refresh','Обновить',724,466,140,refresh);
    }else if(s.tab==='Tone'){
        text('ЭКВАЛАЙЗЕР  ·  HARMAN KARDON (688)',46,106,16,gold,'left',1.7);
        text((name?'Профиль «'+name+'»':'Тембр')+'   ·   Интенсивность объёма '+sign(mix.surroundLevel),46,131,17,dim);
        presets.forEach((p,i)=>{
            const x=[1060,1244,1368][i],w=[172,112,186][i];
            action('tone-'+i,p.name,x,89,w,ready&&complete&&(()=>a.commit(p.values)),!!S.matches([p],mix));
        });
        bands.forEach((id,i)=>{
            const x=140+165*i,v=mix[id],live=Number.isInteger(v),y=center-v*spacing;
            text(sign(v),x,180,23,live?ice:muted,'center');
            r.roundRect(x-3,track.top,6,track.bottom-track.top,3,'#ffffff19');
            if(live){
                if(y<track.bottom){
                    r.fillRect(x-8,y,16,track.bottom-y,'#2078ff19');
                    r.gradientRect(x-3,y,6,track.bottom-y,[[0,gold],[1,blue]]);
                }
                r.circle(x,y,18,'#8bd4ff20');r.circle(x,y,12,'#8bd4ff42');
                r.roundRect(x-9,y-6,18,12,4,white);
                hit('slider-'+id,x-57,152,114,264,s.enabled&&(()=>a.select(id)),id,track);
            }
            text(labels[i],x,410,15,s.editing===id?gold:dim,'center',1.6);
        });
        action('open-Profiles','Жанры и архив EQ',46,461,223,open('Profiles'));
        if(s.editing&&bands.includes(s.editing)&&s.editing in mix){
            const id=s.editing, step=s.enabled||s.stepId===id;
            action('minus','−',548,89,86,step&&(()=>a.step(id,-1)));
            text(labels[bands.indexOf(id)]+'   '+sign(mix[id]),722,117,19,white,'center');
            action('plus','+',810,89,86,step&&(()=>a.step(id,1)));
        }
        S.hk.forEach((p,i)=>action('hk-'+i,p.name,307+i*174,461,163,
            ready&&mode&&s.slots&&(mode!=='tone'||s.toneSlots)&&(()=>a.quick(p,mode)),
            !!mode&&!!S.matches([mode==='tone'?{values:S.toneValues(p.values)}:p],mix)));
        action('refresh','Обновить',1414,461,140,refresh);
        if(status)text(status,856,489,17,s.error?amber:ice);
    }else if(cabin){
        const seat=S.matches(S.seats,mix);
        const axes=Number.isInteger(mix.balance)&&Number.isInteger(mix.fader);
        r.line(56,106,40,186,3,blue);
        text('ФОКУС СЦЕНЫ',68,119,15,gold,'left',1.8);
        text(!axes?'Нет показаний':!seat?'Вручную':seat===S.seats[0]?'Центр салона':seat.name,64,162,43,white);
        text('Баланс '+sign(mix.balance)+'  ·  Фейдер '+sign(mix.fader)+(mix.fader>0?' вперёд':mix.fader<0?' назад':''),64,188,17,dim);
        r.fillRect(46,216,332,1,rule);
        text('ИНТЕНСИВНОСТЬ ОБЪЁМА',64,256,15,dim,'left',1.6);
        text(sign(mix.surroundLevel),64,307,58,gold);
        action('open-Scene','Баланс и фейдер',46,348,213,open('Scene'));
        action('open-Surround','Объёмный звук',46,405,213,open('Surround'));
        [1,0].forEach((i,j)=>action('seat-'+i,j?'Все места':'Водитель',1004+j*155,434,141,
            s.enabled&&axes&&(()=>a.commit(S.seats[i].values)),seat===S.seats[i]));
        action(priorKey,'Вернуть профиль',1314,434,240,prior);
        if(hasPrevious)text('К профилю «'+BMW.names[prev]+'»',1554,408,17,dim,'right');
        if(status)text(status,46,496,18,s.error?amber:ice);
        action('refresh','Обновить',1414,78,140,refresh);
    }else{
        text('ДИАГНОСТИКА АУДИОИНТЕРФЕЙСА   ·   '+(count?count+' ИЗ 13 РЕГУЛЯТОРОВ':'НЕТ ПОКАЗАНИЙ'),46,106,15,gold,'left',1.7);
        text('УСИЛИТЕЛЬ   ·   688 HARMAN KARDON',1554,106,15,dim,'right',1.7);
        r.fillRect(46,123,1508,1,'#8bd4ff4d');
        const n=M.controls.filter(k=>k in s.ticks).length;
        const sw='surround' in s.ticks?(s.ticks.surround?'Включён':'Выключен'):
            /нет в списке/.test(s.surroundReason)?'Отсутствует в списке выхода 1':s.surroundReason||'Нет показаний';
        const rows=[
            ['sink:1:37','Штатный профиль звука BMW',name?profile.id+' ('+name+')':'Нет показаний',name?green:dim],
            ['sink:1:15','Интенсивность объёмного звука',sign(mix.surroundLevel)+(mix.surroundLevel===0?' (центр шкалы)':''),ice],
            ['sink:1:14','Переключатель Surround',sw,'surround' in s.ticks?green:amber],
            ['Эквалайзер 9 полос','Доступные регуляторы тембра',n+' из 9',n===9?green:amber]
        ];
        rows.forEach(([key,desc,val,c],i)=>{
            const y=165+i*70;
            text(key,58,y,22,ice,'left',.4);text(desc,296,y,21,white);text(val,1542,y,20,c,'right');
            r.fillRect(46,y+28,1508,1,rule);
        });
        text(status||(name?'Прочитаны 12 настроек и профиль BMW':'Профиль BMW не определён'),46,472,19,s.error?amber:dim);
        action('diagnostic','Сравнение снимков и EQ',1050,445,313,!s.writing&&!pending&&a.openDiag);
        action('refresh','Обновить',1380,445,174,refresh);
    }
    r.targets=targets;s.targets=targets;
}
// Identify exact tone matches even when the slot has no Surround switch.
function toneName(v){
    const p=S.matches(presets,v)||S.hk.find(q=>M.controls.every(k=>q.values[k]===v[k]));
    return p&&p.name;
}
module.exports={draw,header,tickAt,toneName};
