'use strict';
// A display-only sample of the same scenes used by the ambient light controller.
const S=require('./scenes');
const Studio=require('./studio');
const Colour=require('./colour');
const {withAlpha:alpha}=require('./kit/canvas');
const text='#f7f9ff',dim='#b5bfcb',seam='#39414c',red=[255,22,28];
const mid={align:'center',literal:true},right={align:'right',literal:true},label={literal:true};
const names={
    solid:['Постоянный свет','Ровная яркость обеих зон'],
    breathing:['Дыхание','Плавная смена яркости'],
    rainbow:['Радуга','Все оттенки по кругу'],
    fade:['Переливание','Переход между цветами зон'],
    wave:['Цветная волна','Смена цвета по салону']
};
const locations={
    fl:['Driver front door',.24],rl:['Driver rear door',.54],
    fr:['Passenger front door',.24],rr:['Passenger rear door',.54],
    'floor-fl':['Footwell driver front',.215],'floor-rl':['Footwell driver rear',.54],
    'floor-fr':['Footwell passenger front',.215],'floor-rr':['Footwell passenger rear',.54],
    dash:['Dash',.15]
};
// Prefer the bus reported for this module. With no module map, lightAt uses
// the position along the cabin, without assuming bus addresses for a G32.
function lamps(scene,lights,ms,decorLower){
    return id=>{
        const [prefix,y]=locations[id];
        const part=((id==='dash' && decorLower) || id.indexOf('floor-')===0)?'lower':'upper';
        const found=lights.find(l=>l.name && l.name.indexOf(prefix)===0 &&
            (id==='dash' || id.indexOf('floor-')===0 || / (line|top)$/.test(l.name)));
        return S.lightAt(scene,{part,y,bus:found && found.bus},ms);
    };
}
function icon(cv,kind,x,y,l){
    const a=l.upper.rgb,b=l.lower.rgb;
    if(kind==='solid'){
        cv.roundRect(x,y-10,74,6,3,a);
        cv.roundRect(x,y+4,74,6,3,b);
    }else if(kind==='breathing'){
        for(let i=0;i<11;i++){
            const h=7+25*Math.pow(Math.sin(Math.PI*i/10),2);
            cv.roundRect(x+7*i,y-h/2,4,h,2,alpha(a,h/34+.05));
        }
    }else if(kind==='wave'){
        const points=[];
        for(let i=0;i<=24;i++) points.push([x+i*3,y+10*Math.sin(i*Math.PI/12)]);
        cv.polyline(points,9,alpha(a,.2));
        cv.polyline(points.slice(0,13),4,a);
        cv.polyline(points.slice(12),4,b);
    }else{
        const ramp=kind==='fade'?[S.hex(a),S.hex(b)]:['#ff4353','#ffad25','#e8fa51','#16ea83','#22ceff','#575bff','#db4cff'];
        cv.rampRect(x,y-7,74,14,7,ramp);
    }
}
function draw(cv,t,v){
    const {target,keycap}=Studio.keys(cv,t.sel);
    const button=(key,x,y,w,title,fn,active)=>{
        keycap(key,x,y,w,60,fn,active);
        cv.text(title,x+w/2,y+39,24,fn?text:'#8792a0',mid);
    };
    const l=v.look, model=v.model && !v.alerts;
    const alert=v.test, lit=v.lit;
    const showCar=Colour.canShowCar(v.rhd);
    cv.roundRect(0,36,1600,484,0,'#000000');
    if(model){
        v.drawModel();
        cv.text('3D-схема',509,138,31,text,label);
        cv.text('Проведите пальцем',509,179,22,dim,label);
        cv.text('по модели, чтобы',509,207,22,dim,label);
        cv.text('повернуть её',509,235,22,dim,label);
        button('fx-reset',509,273,261,'Сбросить ракурс',v.reset);
    }else{
        let car={look:l,rhd:v.rhd,decorLower:v.decorLower};
        if(!v.alerts) car.lamp=lamps(l,v.lights,v.ms,v.decorLower);
        if(alert==='turnGlow' || alert==='doorRed'){
            const side=alert==='doorRed' && v.rhd?1:-1;
            car.flash=lit?side:0;
            car.dark=lit?0:side;
            car.front=alert==='doorRed'||v.front;
            car.rgb=alert==='doorRed'?red:v.turnRgb;
        }else if(alert==='hazardRed'){
            const pulse={rgb:red,bright:lit?100:15};
            if(v.front){
                car.lamp=id=>id==='fr'||id==='fl'?pulse:id.indexOf('floor-')===0 || (id==='dash' && v.decorLower)?l.lower:l.upper;
            }else car.look={upper:pulse,lower:pulse};
        }
        if(showCar){
            Studio.touring(cv,car);
            cv.text('G32',30,83,32,text,label);
            cv.text('LIGHT',101,83,32,dim,label);
        }else{
            // The fixed illustration is LHD only. Use the existing rotatable
            // model for RHD and draw the alert on the corresponding door lines.
            v.drawModel(x=>{
                const front=x.y<.5, line=/ door (line|top)$/i.test(x.name||'');
                const driver=/^driver /i.test(x.name||'');
                if(alert==='hazardRed' && (!v.front || (line && front))) return {rgb:red,bright:lit?100:15};
                if(line && ((alert==='doorRed' && front && driver) ||
                    (alert==='turnGlow' && (!v.front || front) && driver!==v.rhd))){
                    return {rgb:car.rgb,bright:lit?100:0};
                }
                return l[S.partOf(x)];
            });
        }
    }
    const title=v.alerts?(alert?'Проверка на экране':'Предупреждения'):
        (v.profile?v.profile+'   /   ':v.draft?'Просмотр   /   ':'')+(names[l.kind]||names.solid)[0];
    cv.text(title,784,80,23,v.profile?t.sel:text,right);
    if(v.notice){
        cv.roundRect(18,385,772,50,5,'#0c1118');
        cv.text(v.notice,404,417,20,v.warn?t.warn:dim,mid);
    }
    cv.card(813,41,777,388,0,[[0,'#141a21'],[1,'#070a0e']]);
    if(v.alerts){
        const modes=[
            ['turnGlow','Поворотники',v.front?'Передняя дверь со стороны поворота':'Обе двери со стороны поворота'],
            ['doorRed','Открытая дверь','Красная вспышка на открытой двери'],
            ['hazardRed','Аварийная сигнализация',v.front?'Красный пульс на передних дверях':'Красный пульс по всему салону']
        ];
        modes.forEach(([key,name,detail],i)=>{
            const y=49+i*124, on=v.flags[key],active=alert===key;
            if(i) cv.line(829,y-3,1574,y-3,1,seam);
            const rgb=i?red:v.turnRgb;
            cv.circle(863,y+58,24,alpha(rgb,.19));
            cv.circle(863,y+58,17,rgb);
            cv.text(name,906,y+52,28,text,label);
            cv.text(detail,906,y+84,21,dim,label);
            button('test-'+key,1300,y+29,158,active?'Стоп':'Проверка',()=>v.tryAlert(key),active);
            cv.roundRect(1482,y+40,76,38,19,on?t.sel:'#444c56');
            cv.circle(on?1539:1501,y+59,15,text);
            target('tog-'+key,1468,y+12,107,96,()=>v.toggle(key));
        });
        cv.text('Проверка действует только на экране',402,484,23,dim,mid);
        button('turn-colour',819,446,371,'Цвет и двери поворотника',v.turns);
        button('fx-back',1200,446,379,'К эффектам',v.back,true);
        return;
    }
    S.KINDS.forEach((kind,i)=>{
        const y=45+i*62, active=kind===l.kind && (v.on||v.draft);
        if(active){
            cv.card(820,y,762,60,3,[[0,'#343c47'],[1,'#1c232d']]);
            cv.roundRect(820,y+2,4,56,2,t.sel);
        }
        if(i) cv.line(827,y-1,1576,y-1,1,seam);
        icon(cv,kind,850,y+30,l);
        cv.text(names[kind][0],951,y+39,26,text,label);
        cv.text(names[kind][1],1182,y+38,21,dim,label);
        if(active) cv.polyline([[1530,y+30],[1539,y+39],[1556,y+20]],3,text);
        target('k-'+kind,820,y,762,60,()=>v.choose(kind));
    });
    cv.line(827,355,1576,355,1,seam);
    cv.text('Скорость',845,400,24,dim,label);
    ['Медленно','Обычно','Быстро'].forEach((name,i)=>{
        const x=995+i*195, selected=(l.speed||2)===i+1;
        keycap('sp-'+(i+1),x,365,186,55,()=>v.speed(i+1),selected);
        cv.text(name,x+93,401,23,text,mid);
    });
    if(showCar) button('fx-view',24,446,219,model?'Вид G32':'3D-схема',v.toggleView);
    keycap('fx-colour',253,446,248,60,v.colour);
    cv.circle(289,476,13,l.upper.rgb);cv.circle(311,476,13,l.lower.rgb);
    cv.text('Цвета зон',397,485,24,text,mid);
    if(!v.profile){
        button('car2',511,446,269,'Штатный цвет',v.stock,!v.on && !v.draft);
        button('fx-alerts',819,446,311,'Предупреждения',v.open);
    }else cv.text('Профиль '+v.profile,972,484,24,t.sel,mid);
    button('fx-cancel',1140,446,190,'Отмена',v.draft?v.cancel:null);
    button(v.profile?'done':'fx-apply',1340,446,239,v.profile?'Готово':'Применить',v.draft || v.profile?v.apply:null,!!v.draft);
}
module.exports={draw,lamps,icon,names};
