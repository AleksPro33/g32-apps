'use strict';
// A saved look can be auditioned without ever setting it on the car.
const Studio=require('./studio');
const Colour=require('./colour');
const Effects=require('./effects');
const {withAlpha:alpha}=require('./kit/canvas');
const {FAVS}=require('./control');
const gold='#ffc568',white='#f6f9ff',dim='#b5bfcb',line='#39414c',red='#ff635c';
const label={literal:true},mid={align:'center',literal:true},right={align:'right',literal:true};
const number=i=>'0'+(i+1);
const title=l=>(Effects.names[l.kind]||['Мой свет'])[0];
const speed=l=>l.kind==='solid'?'':(['','Низкая','Обычная','Высокая'][l.speed]||'Обычная');
function star(cv,x,y,r){
    const points=[];
    for(let i=0;i<=10;i++){
        const a=i*Math.PI/5,d=i%2?r*.51:r;
        points.push([x+d*Math.sin(a),y-d*Math.cos(a)]);
    }
    cv.polyline(points,r*.23,alpha(gold,.13));
    cv.polyline(points,r*.07+1.4,gold);
}
function draw(cv,t,v){
    const {list,mine,scene,index,action}=v;
    const full=list.length===FAVS,empty=!list.length,replace=action==='replace';
    const {target,keycap}=Studio.keys(cv,gold);
    const button=(key,x,w,name,fn,colour)=>{
        Studio.keys(cv,colour||gold).keycap(key,x,446,w,60,fn,!!colour);
        cv.text(name,x+w/2,485,24,white,mid);
    };
    const zones=(l,y)=>{
        [l.upper,l.lower].forEach((a,i)=>{
            const x=1276+i*139;
            cv.circle(x,y,18,alpha(a.rgb,.22));
            cv.circle(x,y,12,a.rgb);
            cv.text(a.bright+'%',x+24,y+8,23,white,label);
        });
    };
    cv.roundRect(0,36,1600,484,0,'#000000');
    if(Colour.canShowCar(v.rhd)){
        Studio.touring(cv,{look:scene,decorLower:v.decorLower,
            lamp:Effects.lamps(scene,v.lights,v.ms,v.decorLower)});
    }else v.drawModel();
    cv.text('G32',30,83,32,white,label);
    cv.text('LIGHT',101,83,32,dim,label);
    const status=empty||replace?'Мой свет':(v.current?'Мой свет':'Просмотр')+'   /   '+number(index);
    cv.text(status,782,81,28,gold,right);
    cv.card(813,41,777,388,0,[[0,'#141a21'],[1,'#070a0e']]);
    if(v.notice){
        cv.roundRect(22,391,762,43,4,'#10151c');
        cv.text(v.notice,403,420,21,dim,mid);
    }
    function caption(x,y,l){
        Effects.icon(cv,l.kind,x,y,l);
        cv.text(title(l),x+98,y+9,25,white,label);
        if(speed(l))cv.text('Скорость   '+speed(l).toLowerCase(),x+98,y+38,21,dim,label);
    }
    if(action){
        const c=replace?gold:red;
        cv.text(replace?'Заменить первый вариант?':'Удалить вариант '+number(index)+'?',851,109,32,white,label);
        cv.text(replace?'Все шесть мест заняты. Новый вариант станет шестым.':
            'Подсветка салона останется без изменений.',852,150,23,dim,label);
        const info=(y,name,l)=>{
            cv.line(849,y,1551,y,1,line);
            cv.text(name,853,y+33,21,dim,label);
            caption(853,y+68,l);
            zones(l,y+68);
        };
        info(176,replace?'Сейчас в избранном   /   01':'Выбранный вариант',replace?list[0]:list[index]);
        if(replace)info(294,'Мой свет   /   новая запись',mine);
        else cv.text('Останется в избранном   '+(list.length-1)+' из '+FAVS,853,378,23,dim,label);
        caption(37,speed(scene)?462:478,scene);
        button('fav-cancel',819,367,'Отмена',v.cancel);
        button('fav-confirm',1199,383,replace?'Заменить':'Удалить',v.confirm,c);
        return;
    }
    if(empty){
        const x=1202;
        star(cv,x,158,51);
        cv.text('Здесь пока пусто',x,270,33,white,mid);
        cv.text('Сохраните цвета, яркость и эффект салона.',x,322,24,dim,mid);
        cv.text('В избранном есть место для шести вариантов.',x,359,22,dim,mid);
    }else{
        star(cv,853,65,13);
        cv.text('Избранное',881,74,25,white,label);
        cv.text(list.length+' из '+FAVS,1043,74,23,dim,label);
        cv.text('Верх',1298,73,21,dim,mid);
        cv.text('Низ',1437,73,21,dim,mid);
        list.forEach((l,i)=>{
            const y=89+56*i,cy=y+28,selected=index===i;
            cv.line(828,y-1,1575,y-1,1,line);
            if(selected){
                cv.card(820,y,762,55,2,[[0,alpha(gold,.23)],[1,alpha(gold,.07)]]);
                cv.roundRect(820,y+1,4,53,2,gold);
            }
            cv.text(number(i),856,cy+8,23,selected?gold:dim,mid);
            Effects.icon(cv,l.kind,896,cy,l);
            cv.text(title(l),998,cy+9,25,selected?gold:white,label);
            zones(l,cy);
            if(i===v.active)cv.polyline([[1532,cy],[1541,cy+9],[1557,cy-10]],3,gold);
            else if(selected)cv.polyline([[1537,cy-9],[1546,cy],[1537,cy+9]],3,gold);
            target('fav-'+i,820,y,762,55,()=>v.select(i));
        });
        if(!full){
            const y=89+list.length*56;
            cv.line(828,y-1,1575,y-1,1,line);
            cv.text('Свободных мест   '+(FAVS-list.length),852,y+39,22,dim,label);
        }
    }
    if(empty){
        caption(37,speed(mine)?462:478,mine);
        zonesAtLeft(mine);
    }else{
        if(speed(scene)){
            cv.text('Скорость эффекта',32,468,20,dim,label);
            cv.text(speed(scene),32,497,24,white,label);
        }else cv.text('Постоянный свет',32,485,23,dim,label);
        button('fav-delete',263,204,'Удалить',v.remove);
        if(v.current){
            cv.roundRect(480,446,300,60,4,alpha(gold,.10));
            cv.text('Выбран для салона',630,485,23,gold,mid);
        }else button('fav-apply',480,300,'Применить',v.apply,gold);
    }
    function zonesAtLeft(l){
        [l.upper,l.lower].forEach((a,i)=>{
            const x=529+i*140;
            cv.circle(x,477,12,a.rgb);
            cv.text(a.bright+'%',x+23,485,23,white,label);
        });
    }
    keycap('fav-save',819,446,763,60,v.save,empty);
    cv.line(846,476,870,476,3,gold);
    cv.line(858,464,858,488,3,gold);
    cv.text('Сохранить мой свет',897,485,25,white,label);
    if(full){
        cv.circle(1276,476,12,mine.upper.rgb);
        cv.circle(1310,476,12,mine.lower.rgb);
        cv.text('Вместо 01',1544,484,22,gold,right);
    }
    else if(!empty)zones(mine,476);
}
module.exports={draw,gold};
