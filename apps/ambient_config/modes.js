'use strict';
// Presets are preview data. Only an explicit confirmation installs one in mode_*.
const {withAlpha:alpha}=require('./kit/canvas');
const Studio=require('./studio');
const Colour=require('./colour');
const Effects=require('./effects');
const S=require('./scenes');
const styles={
    sport:    ['#ff4a42',[255,27,42],95,[255,87,9],75,'solid',2],
    comfort:  ['#ffb762',[255,158,56],74,[255,214,155],48,'solid',2],
    eco:      ['#36e8ac',[0,245,153],70,[0,201,213],52,'breathing',1],
    adaptive: ['#b490ff',[171,72,255],88,[31,119,255],73,'fade',2],
    hybrid:   ['#43ddcb',[0,221,167],75,[50,139,255],55,'solid',2],
    electric: ['#69bcff',[31,151,255],80,[0,221,247],60,'solid',2]
};
const accent=id=>styles[id][0];
function preset(id){
    const [,a,upper,b,lower,kind,speed]=styles[id];
    return {kind,speed,upper:{rgb:a.slice(),bright:upper},lower:{rgb:b.slice(),bright:lower}};
}
const text='#f7f9ff',dim='#b5bfcb',seam='#39414c';
const label={literal:true},mid={align:'center',literal:true},right={align:'right',literal:true};
const effects={solid:'Постоянный свет',breathing:'Дыхание',rainbow:'Радуга',fade:'Переливание',wave:'Цветная волна'};

function symbol(cv,id,x,y){
    const c=accent(id);
    const line=(pts,w=3,ink=c)=>cv.polyline(pts.map(([a,b])=>[x+a,y+b]),w,ink);
    if(id==='sport'){
        for(let i=0;i<3;i++){
            const l=-21+13*i;
            line([[l,-14],[l+11,0],[l,14]],5,alpha(c,.45+i*.27));
        }
    }else if(id==='comfort'){
        cv.arc(x,y+3,11,14,-90,90,c);
        for(let i=0;i<3;i++) cv.line(x-20+i*4,y+4+i*6,x+20-i*4,y+4+i*6,2.5,c);
        for(let i=-1;i<=1;i++) cv.line(x+i*14,y-14+3*Math.abs(i),x+i*18,y-20+4*Math.abs(i),2.5,c);
    }else if(id==='eco' || id==='hybrid'){
        line([[-12,12],[-15,5],[-14,-3],[-9,-10],[0,-14],[16,-17],[15,-4],[12,5],[6,11],[-3,14],[-12,12]]);
        line([[-19,19],[7,-7]],2.5);
    }else if(id==='electric'){
        line([[5,-19],[-11,3],[0,3],[-5,19],[12,-3],[1,-3],[5,-19]]);
    }else{
        cv.circle(x,y,5,c);
        cv.arc(x,y,12,15,-52,128,c);
        cv.arc(x,y,12,15,145,288,alpha(c,.6));
        cv.arc(x,y,19,21,24,90,c);
        cv.arc(x,y,19,21,204,270,c);
    }
}
function draw(cv,t,v){
    const id=v.selected, row=v.rows.find(r=>r.id===id);
    const c=accent(id), name=row.name;
    const {target,keycap}=Studio.keys(cv,c);
    const demo=!!v.draft, scene=demo?v.draft.look:row.look;
    const shown=scene || {kind:'solid',upper:{rgb:[157,168,181],bright:26},lower:{rgb:[157,168,181],bright:15}};
    const button=(key,x,w,title,fn,active)=>{
        keycap(key,x,446,w,60,fn,active);
        cv.text(title,x+w/2,485,24,text,mid);
    };
    cv.roundRect(0,36,1600,484,0,'#000000');
    if(Colour.canShowCar(v.rhd)){
        Studio.touring(cv,{look:shown,decorLower:v.decorLower,
            lamp:Effects.lamps(shown,v.lights,v.ms,v.decorLower),
            pick:!demo?part=>v.edit(0,part):null});
    }else v.drawModel(shown);
    cv.text('G32',30,83,32,text,label);
    cv.text('LIGHT',101,83,32,dim,label);
    cv.text((demo?'Просмотр   /   ':'')+name.toUpperCase(),782,81,28,c,right);
    const note=v.conflict?(v.reason||'Светом управляет Comfort')+' · просмотр':
        v.unknownSpeed && !demo && !v.offline?'Скорость неизвестна · цвет салона сохранён':
        v.cabin && !demo && !v.offline?(v.manual?'Цвет салона':'Штатный свет BMW')+' до начала движения':
        !scene?'Штатный свет BMW. Цвет на схеме условный.':
        !v.flags.follow?'Автосмена выключена. Показан выбранный профиль.':
        v.offline?'Нет данных от подсветки. Показан пример.':null;
    if(note){
        cv.roundRect(22,391,762,43,4,'#10151c');
        cv.text(note,403,420,21,v.conflict?t.warn:dim,mid);
    }
    if(demo){
        button('mode-cancel',24,190,'Отмена',v.cancel);
        cv.text(v.draft.title,377,484,22,dim,mid);
        button('mode-apply',546,234,'Применить',v.apply,true);
    }else{
        button('mode-preset',24,204,'Стиль '+name,v.preview,true);
        button(id+'-any',238,164,'Цвета зон',()=>v.edit(0,'all'));
        button(id+'-anim',412,154,'Эффект',()=>v.edit(1,'all'));
        button(id+'-orig',576,204,row.stock?'Цвет салона':'Штатный цвет',v.original);
    }
    cv.card(813,41,777,388,0,[[0,'#141a21'],[1,'#070a0e']]);
    v.rows.forEach((r,i)=>{
        const y=45+i*76, active=id===r.id, ink=accent(r.id);
        const look=active && demo?scene:r.look;
        if(active){
            cv.card(820,y,762,74,3,[[0,alpha(ink,.23)],[1,alpha(ink,.08)]]);
            cv.roundRect(820,y+2,4,70,2,ink);
        }
        if(i) cv.line(829,y-1,1575,y-1,1,seam);
        symbol(cv,r.id,867,y+37);
        cv.text(r.name.toUpperCase(),912,y+46,27,active?ink:text,label);
        const source=active && demo?'Предпросмотр':r.stock?'Штатный цвет BMW':
            !r.custom?'Как в салоне':effects[r.look.kind]||'Свой свет';
        cv.text(source,1095,y+45,22,active?text:dim,label);
        if(look){
            [look.upper,look.lower].forEach((spec,j)=>{
                const x=1320+108*j;
                cv.circle(x,y+37,17,alpha(spec.rgb,.24));
                cv.circle(x,y+37,12,spec.rgb);
                cv.text(spec.bright+'%',x+24,y+45,22,text,label);
            });
        }
        if(active)cv.polyline([[1538,y+28],[1547,y+37],[1538,y+46]],3,ink);
        target('mode-'+r.id,820,y,762,74,()=>v.select(r.id));
    });
    cv.line(827,349,1576,349,1,seam);
    cv.text('Свет по режиму езды',842,398,26,text,label);
    if(v.current)cv.text('В автомобиле   '+v.current,1349,396,20,dim,right);
    const on=v.flags.follow;
    cv.text(on?'Вкл.':'Выкл.',1457,397,23,dim,right);
    cv.roundRect(1482,371,76,38,19,on?c:'#444c56');
    cv.circle(on?1539:1501,390,15,text);
    target('tog-follow',825,354,754,73,()=>v.toggle('follow'));
    [['welcome','Приветствие'],['sportPulse','Импульс Sport'],['flashAlerts','Вспышка Redline']].forEach(([key,title],i)=>{
        const x=819+256*i, enabled=v.flags[key];
        keycap('tog-'+key,x,446,246,60,()=>v.toggle(key));
        cv.circle(x+24,476,7,enabled?c:'#667180');
        cv.text(title,x+45,484,22,enabled?text:dim,label);
    });
}
module.exports={draw,accent,preset};
