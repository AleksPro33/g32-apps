'use strict';
// A display adapter for the kit's existing settings sheet. Values, confirmation
// timers, history, controller actions and writes remain owned by the kit.
const Studio=require('./studio');
const {withAlpha:alpha}=require('./kit/canvas');
const {t:translate}=require('./kit/i18n');
const fonts=require('./kit/fonts');
const ice='#60d9ff',red='#ff655e',white='#f6f9ff',dim='#b6c0cd',line='#39414c';
const label={literal:true},mid={align:'center',literal:true},right={align:'right',literal:true};
const groups=['Салон','Двери','Фары','Система'];
const fields={
    decorWith:[0,'Декор панели и дверей','Цвет декоративных полос'],
    nightDim:[0,'Приглушать ночью','Уменьшать яркость вдвое'],
    dayOff:[0,'Выключать днём','По сигналу автомобиля'],
    keep:[0,'Мой свет при запуске','Возвращать сохранённые цвета'],
    doorCar:[1,'Штатный сигнал двери','Предупреждение BMW при открытии'],
    footwellDoor:[1,'Белый свет в ногах','При открытии двери'],
    footwellCar:[1,'Штатный свет в ногах','Всегда отдавать управление BMW'],
    blinkBoth:[1,'Обе полосы в двери','Для поворотника и открытой двери'],
    strobe:[2,'Стробоскоп и «Волна огней»','Показывать дополнительные вкладки'],
    stealth:[2,'Скрытый режим фар','Только для стоянки'],
    strobeLeverDriving:[2,'Режим рычага «В дороге»','Только для закрытой площадки'],
    drive:[3,'Расположение руля','Сторона водителя на схеме'],
    layout:[3,'Компоновка экрана','Режим отображения в iDrive'],
    history:[3,'История настроек',''],
    log:[3,'Журнал в QR-кодах','Для диагностики приложения'],
    stop:[0,'Остановить управление','Для всех приложений комплекта']
};
const options={
    decorWith:[['Верхняя зона','В цвет верхней подсветки'],['Нижняя зона','В цвет нижней подсветки']],
    drive:[['Левый руль','Водитель слева'],['Правый руль','Водитель справа']],
    layout:[['Во весь экран','Полноэкранный интерфейс G32 Light'],['Стандарт','Штатная компоновка iDrive']]
};
function keyOf(s){
    if(s.key)return s.key;
    const name=s.extra && s.extra.label;
    return name==='Stop all'?'stop':name==='Settings history'?'history':name==='QR log'?'log':'other';
}
function icon(r,k,x,y,c){
    const path=(p,w=2.6)=>r.polyline(p.map(([a,b])=>[a+x,b+y]),w,c);
    const ring=(a,b,d)=>r.arc(x+a,y+b,d-2.5,d,0,360,c);
    const box=(a,b,w,h)=>r.strokeRoundRect(x+a,y+b,w,h,3,2.4,c);
    if(k==='stop'){ring(0,0,18);r.roundRect(x-7,y-7,14,14,2,c);}
    else if(k==='decorWith'||k==='blinkBoth'){
        path([[-19,2],[-5,-7],[19,-7]],3);
        path([[-19,12],[-5,3],[19,3]],3);
    }else if(k==='nightDim'){
        r.circle(x-2,y,16,c);r.circle(x+4,y-6,14,'#141a21');
    }else if(k==='dayOff'){
        ring(0,0,10);
        for(let i=0;i<8;i++){const a=i*Math.PI/4,b=Math.cos(a),d=Math.sin(a);path([[13*b,13*d],[19*b,19*d]]);}
    }else if(k==='keep'){
        r.arc(x,y,14,17,40,320,c);path([[0,-19],[0,-1]],3.5);
    }else if(k==='doorCar'){
        path([[-17,14],[-17,-2],[-6,-15],[16,-15],[16,14],[-17,14]]);
        path([[-16,-2],[16,-2]]);path([[5,5],[11,5]]);
    }else if(k==='footwellDoor'||k==='footwellCar'){
        path([[-14,-17],[-14,-2],[-8,4],[12,4],[17,11],[-12,11],[-18,6]]);
        path([[-10,17],[16,17]],2);path([[1,-15],[6,-8]]);path([[11,-17],[16,-10]]);
    }else if(k==='drive'){
        ring(0,0,18);ring(0,1,6);path([[-16,-4],[-5,0]]);path([[16,-4],[5,0]]);path([[0,6],[0,16]]);
    }else if(k==='layout'){
        box(-19,-12,38,24);path([[-9,17],[9,17]]);path([[6,-10],[6,10]],2);
    }else if(k==='history'||k==='other'){
        r.arc(x,y,14,17,-52,245,c);path([[-18,-14],[-16,-5],[-7,-6]]);path([[0,-10],[0,1],[8,6]]);
    }else if(k==='log'){
        for(const [a,b] of [[-16,-16],[3,-16],[-16,3]]){box(a,b,13,13);r.circle(x+a+6.5,y+b+6.5,2,c);}
        path([[3,4],[10,4],[10,10],[16,10],[16,16]]);r.circle(x+4,y+15,2,c);
    }else{
        path([[-1,-13],[9,-14],[17,-9],[17,9],[9,14],[-1,13],[-4,0],[-1,-13]]);
        for(let a=-9;a<10;a+=9)path([[-9,a],[-20,a+3]]);
    }
}
function model(r,t,s,group,open){
    const look=saved(s);
    const lower=s.get('decorWith')==='lower',rhd=s.get('drive')==='rhd';
    const door=group===1, foot=s.get('footwellCar')||door&&s.get('footwellDoor');
    const floor=foot?{rgb:[242,247,255],bright:78}:look.lower;
    const lamp=id=>id==='dash'?(lower?look.lower:look.upper):
        id.indexOf('floor-')===0?floor:id==='fl'&&door&&(s.get('doorRed')||s.get('doorCar'))?{rgb:[255,25,24],bright:100}:look.upper;
    if(!rhd && fonts.has('g32cabin'))Studio.touring(r,{look,decorLower:lower,lamp});
    else require('./carview').drawCarView(r,t,{x:157,y:74,w:480,h:340},require('./lin').sample(),
        l=>l.part==='upper'?look.upper:floor,{rhd});
    r.text('G32',30,83,32,white,label);
    r.text('LIGHT',101,83,32,dim,label);
    r.text(open?fields[open][1]:door?'Пример   /   дверь открыта':group===2?'Внешний свет':'Мой свет',782,81,26,ice,right);
}
function saved(s){
    const raw=s.get('look');
    return raw&&raw.upper&&raw.lower&&Array.isArray(raw.upper.rgb)&&Array.isArray(raw.lower.rgb)
        ?raw:require('./control').DEFAULT_LOOK;
}
function install(sh,settings,entries,version){
    const base=sh.draw,scroll=sh.scroll,release=sh.release,choose=sh.choose;
    const roadLocked=()=>!settings.get('strobeLeverDriving') &&
        (!settings.canEnableRoad || !settings.canEnableRoad());
    sh.choose=function(){
        const entry=!this.open&&!this.child&&!this.group&&entries(null)[this.focus];
        if(entry&&entry.key==='strobeLeverDriving'&&roadLocked())return null;
        return choose.call(this);
    };
    const sections=()=>entries(null).map(e=>(fields[keyOf(e)]||[3])[0]);
    const current=g=>g[Math.max(0,sh.focus)]||0;
    let drag=0,moved=false;
    function select(n){
        const i=sections().indexOf(n);
        if(i!==-1){sh.focus=i;sh.controller=false;}
    }
    sh.scroll=function(dy){
        if(this.child && this.child.title!=='Settings history')return scroll.call(this,dy);
        if(this.open||moved)return;
        drag+=dy;
        if(Math.abs(drag)>=35){
            if(this.child){
                const h=this.child;
                h.focus=Math.max(1,Math.min(h.rows().length-1,1+5*(Math.floor(Math.max(0,h.focus-1)/5)+Math.sign(drag))));
                h.controller=false;
            }else select(current(sections())+Math.sign(drag));
            moved=true;
        }
    };
    sh.release=function(){
        drag=0;moved=false;
        if(this.child)return release.call(this);
    };
    sh.draw=function(r,t){
        if(this.child)return base.call(this,r,Object.assign({},t,{lightView:{history,log}}));
        if(this.group)return base.call(this,r,t);
        const all=entries(null),rows=this.rows(),g=sections();
        const open=this.open&&this.open.key;
        if((open&&!options[open]) || g.some(n=>g.filter(a=>a===n).length>5))return base.call(this,r,t);
        this.focus=Math.min(this.focus,all.length-1);
        const group=current(g),focus=open?this.sub:this.focus;
        const targets=[],hit=(key,x,y,w,h,act)=>targets.push({key,x,y,w,h,act});
        const button=(key,x,w,name,active,fn)=>{
            Studio.keys(r,ice).keycap(key,x,446,w,60,null,active);
            r.text(name,x+w/2,485,24,white,mid);hit(key,x,446,w,60,fn);
        };
        r.clear('#000000');
        model(r,t,settings,group,open);
        if(open){
            r.text('Выбор сохраняется сразу',32,485,23,dim,label);
        }else groups.forEach((name,n)=>button('group-'+n,24+n*192,181,name,n===group,()=>select(n)));
        r.card(813,41,777,388,0,[[0,'#141a21'],[1,'#070a0e']]);
        const ids=rows.map((_,i)=>i).filter(i=>open||g[i]===group);
        const height=ids.length===5?77:ids.length===4?96:101;
        ids.forEach((i,j)=>{
            const row=rows[i],key=open||keyOf(all[i]),selected=this.controller&&focus===i;
            const y=43+j*height,cy=y+Math.floor(height/2);
            const c=key==='stop'?red:ice;
            const armed=key==='stop'&&row.value==='Press again to stop every app';
            const resume=key==='stop'&&/^On \(from /.test(row.value);
            if(selected||armed){
                r.card(820,y,762,height-2,3,[[0,alpha(c,.25)],[1,alpha(c,.08)]]);
                r.roundRect(820,y+2,4,height-5,2,c);
            }
            if(j)r.line(830,y-1,1574,y-1,1,line);
            const meta=fields[key]||[3,translate(row.label),translate(row.value||'')];
            let title=meta[1],hint=meta[2];
            if(open)[title,hint]=options[open][i];
            if(key==='stop'){
                if(armed){title='Остановить управление везде?';hint='Для всех приложений. Повторите в течение 5 с.';}
                else if(resume){title='Возобновить управление';hint='Команды всех приложений приостановлены';}
            }
            if(key==='history')hint=translate(row.value);
            if(key==='strobeLeverDriving'&&roadLocked())hint='Для включения нужна скорость 0 км/ч';
            if(key==='footwellDoor'&&settings.get('footwellCar'))hint='Сейчас светом в ногах управляет BMW';
            if(key==='decorWith'&&open)r.circle(863,cy,14,saved(settings)[i?'lower':'upper'].rgb);
            else icon(r,key,864,cy,c);
            r.text(title,906,cy-3,26,key==='stop'?red:selected||open&&row.on?ice:white,label);
            r.text(hint,906,cy+24,21,dim,label);
            if(open){
                r.arc(1522,cy,15,18,0,360,row.on?ice:dim);
                if(row.on)r.circle(1522,cy,9,ice);
            }else if(row.kind==='toggle'){
                r.text(row.on?'Вкл.':'Выкл.',1457,cy+8,22,dim,right);
                r.roundRect(1482,cy-19,76,38,19,row.on?ice:'#454d58');
                r.circle(row.on?1539:1501,cy,15,white);
            }else if(key==='stop'){
                r.text(armed?'Повторить':resume?'Включить':'Стоп',1555,cy+8,23,red,right);
            }else{
                if(all[i].key)r.text(row.value,1508,cy+8,23,white,right);
                r.polyline([[1540,cy-10],[1550,cy],[1540,cy+10]],3,dim);
            }
            hit(open?'value-'+i:key,820,y,762,height-1,()=>{
                if(open)this.sub=i;else this.focus=i;
                return this.choose();
            });
        });
        if(open||group===2){
            const y=43+height*ids.length;
            r.line(830,y,1574,y,1,line);
            const help=open?{
                decorWith:['Источник цвета','Для панели и дверей используется одна зона.'],
                drive:['Схема автомобиля','Выбор определяет сторону водительской двери.'],
                layout:['Интерфейс iDrive','В стандартном виде меню рисует система BMW.']
            }[open]:['Дополнительные функции','Вспышки фар допустимы только на закрытой территории.'];
            r.text(help[0],850,y+40,23,open?ice:'#ffc568',label);
            r.text(help[1],850,y+70,21,dim,label);
        }
        r.text('G32 Light   /   '+version,837,483,22,dim,label);
        button('back',1310,272,open?'Назад':'Готово',this.controller&&focus===-1,()=>this.back());
        return targets;
    };
}
function history(r,sh,rows,note){
    const count=rows.length-1,offset=Math.floor(Math.max(0,sh.focus-1)/5)*5;
    const targets=[],focus=i=>sh.controller&&sh.focus===i;
    const choose=i=>{sh.focus=i;return sh.choose();};
    r.clear('#000000');
    r.text('G32',30,83,32,white,label);
    r.text('LIGHT',101,83,32,dim,label);
    icon(r,'history',51,146,ice);
    r.text('История настроек',90,156,32,white,label);
    const armed=rows.slice(offset+1,offset+6).some(row=>row.color);
    const help=armed?['Вернуть все настройки','к состоянию до изменения?','Нажмите строку ещё раз.']:
        note?(/^Back to how/.test(note)?['Настройки восстановлены.','Вернуться можно через историю.']:['Эти настройки уже действуют.']):
        count?['Новые записи показаны первыми.','Возврат затрагивает все настройки','и сохраняется в истории.']:['Здесь пока нет изменений.'];
    help.forEach((s,i)=>r.text(s,33,213+32*i,23,armed?red:dim,label));
    const button=(key,x,y,w,name,selected,act)=>{
        Studio.keys(r,ice).keycap(key,x,y,w,60,null,selected);
        r.text(name,x+w/2,y+39,24,white,mid);targets.push({key,x,y,w,h:60,act});
    };
    const mine=rows[0].on;
    button('filter',26,321,462,'Только мои изменения     '+(mine?'Вкл.':'Выкл.'),focus(0)||mine,()=>choose(0));
    button('back',26,446,462,'Назад',focus(-1),()=>'close');
    r.card(514,42,1073,464,0,[[0,'#141a21'],[1,'#070a0e']]);
    if(!count)r.text(mine?'Нет ваших изменений':'История пуста',1050,284,28,dim,mid);
    rows.slice(offset+1,offset+6).forEach((row,j)=>{
        const i=offset+j+1,y=45+j*81,c=row.color?red:ice;
        if(j)r.line(533,y-1,1562,y-1,1,line);
        if(focus(i)||row.color){
            r.roundRect(520,y,1058,79,2,alpha(c,.14));
            r.roundRect(520,y,4,79,2,c);
        }
        const split=row.label.indexOf('   ');
        let text=row.label.slice(split+3);
        const full=text;
        while(text.length&&r.textWidth(text,23,label)>768)text=text.slice(0,-1);
        r.text(row.label.slice(0,split),547,y+29,20,dim,label);
        r.text(text+(text===full?'':'...'),547,y+60,23,white,label);
        r.text(row.color?'Подтвердить':'Вернуть',1548,y+50,23,c,right);
        targets.push({key:'change-'+i,x:520,y,w:1058,h:79,act:()=>choose(i)});
    });
    if(count){
        r.text((offset+1)+' – '+Math.min(offset+5,count)+'   из   '+count,549,487,21,dim,label);
        if(count>5)r.text('Листайте вверх или вниз',1548,487,21,dim,right);
    }
    return targets;
}
function log(r,st,buttons,x,w){
    const targets=[],step=(w-14)/2;
    r.card(x,47,w,222,2,[[0,'#141a21'],[1,'#070a0e']]);
    icon(r,'log',x+44,93,ice);
    r.text('Журнал в QR-кодах',x+83,104,32,white,label);
    r.text('Страница   '+(st.page+1)+' из '+st.list.length,x+w-28,102,24,ice,right);
    r.text('Новые записи находятся на первой странице.',x+28,157,24,white,label);
    r.text('В журнале могут быть личные данные. Проверьте их перед передачей снимков.',x+28,196,22,dim,label);
    r.text(st.size==='large'?'Крупный код легче считать. В нём помещается меньше строк.':'Если код трудно считать, выберите крупный размер.',x+28,235,22,dim,label);
    const names=['Предыдущая страница','Следующая страница',translate(buttons[2].label()),'Обновить','Назад'];
    buttons.forEach((b,i)=>{
        const bx=i===4?x:x+(i%2)*(step+14),by=286+Math.floor(i/2)*79,bw=i===4?w:step;
        const edge=i===0&&st.page===0 || i===1&&st.page===st.list.length-1;
        Studio.keys(r,ice).keycap(b.id,bx,by,bw,62,null,st.focus===i&&(!edge||st.list.length>1));
        r.text(names[i],bx+bw/2,by+40,24,edge?'#97a3b2':white,mid);
        targets.push({key:b.id,x:bx,y:by,w:bw,h:62,act:()=>{st.focus=i;return b.run();}});
    });
    return targets;
}
module.exports={install,log};
