'use strict';
// Display-only preview. No lamp writers, timers or subscriptions of its own.
const Studio = require('./studio');
const Colour = require('./colour');
const {withAlpha:alpha} = require('./kit/canvas');
const {hex} = require('./scenes');
const ring = {cx:942,cy:158,r:72,R:103};
const text='#f7f9ff', dim='#b5bfcb', seam='#3b434e';
const mid={align:'center',literal:true}, right={align:'right',literal:true}, label={literal:true};
const half=330;

function phase(input) {
    const {enabled,sync,shift,timing,manual,elapsed,applied,frame}=input;
    const live=timing && timing.side;
    let side=0, lit=false, source='Ожидание поворота';
    if(!enabled) source='Мигание выключено';
    else if(live==='both') source='Аварийная сигнализация';
    else if(live){
        side=live==='left'?-1:1;
        const measured=timing.source && (timing.count>=2 || timing.toggles);
        source=!sync?'Собственный ритм':!measured?'Расчётный ритм':
            timing.source==='repeat'?'По повторным сигналам':'По вспышкам ламп';
        if(timing.stalkIndex!=null)source=measured&&sync?'Рычаг · по лампам':'Рычаг · расчётный ритм';
        // Use the actual controller phase for the applied settings. For unsaved
        // changes, illustrate the draft relative to the last observed edge.
        if(applied!==undefined) lit=applied;
        else if(!sync && frame!==undefined) lit=frame;
        else {
            const period=sync?timing.period:2*half;
            const offset=sync?Math.max(-period/3,Math.min(period/3,shift)):0;
            const age=timing.clock.now()-timing.rise-offset;
            lit=age>=0 && age%period<period/2;
            if(sync && timing.fall!==null && age<period && age>=timing.fall-timing.rise) lit=false;
        }
    } else {
        const age=elapsed-(sync?shift:0);
        if(manual && age<6*half){
            side=manual;
            lit=age>=0 && Math.floor(age/half)%2===0;
        }
        if(!sync) source='Собственный ритм';
    }
    const test=!!side && !live;
    return {side,lit,source,test,key:[side,lit,source,test].join('/')};
}

function draw(cv,t,v){
    const {keycap,target}=Studio.keys(cv,t.sel);
    const {side,lit,test,source}=v.phase;
    const rgb=v.rgb;
    const detail=Colour.canShowCar(v.rhd);
    cv.roundRect(0,36,1600,484,0,'#000000');
    const car={look:v.look,rhd:v.rhd,decorLower:v.decorLower,front:v.front,rgb,
        flash:lit?side:0,dark:lit?0:side};
    if(detail){
        Studio.touring(cv,car);
        cv.text('G32',30,83,32,text,label);
        cv.text('LIGHT',101,83,32,dim,label);
    }else Studio.cabin(cv,car);
    const sideText=side<0?'Левый поворот':'Правый поворот';
    const title=!v.enabled?'Обычная подсветка':side?sideText:'Предпросмотр';
    const bright=rgb[0]*.3+rgb[1]*.59+rgb[2]*.11>95;
    cv.text(title,784,80,24,lit && bright?rgb:dim,right);
    for(const dir of [-1,1]){
        const x=detail?(dir<0?24:576):(dir<0?14:487), y=detail?446:231;
        const on=dir===side, a=x+(dir<0?44:160), b=y+30;
        const usable=v.enabled && !v.live;
        Studio.keys(cv,rgb).keycap(dir<0?'turn-left':'turn-right',x,y,204,60,usable?()=>v.demo(dir):null,on);
        const ink=on && lit && bright?rgb:usable||on?text:'#79838f';
        cv.line(a-17,b,a+17,b,3,ink);
        cv.polyline([[a+dir*5,b-12],[a+dir*17,b],[a+dir*5,b+12]],3,ink);
        cv.text(dir<0?'Левый':'Правый',x+102-dir*19,y+39,26,usable||on?text:'#79838f',mid);
    }
    const caption=!v.enabled?'Проверка отключена':test?'Тест на экране':v.live?'Сигнал автомобиля':'Проверка на экране';
    const dx=detail?242:456,dy=detail?446:306,dw=detail?316:270;
    keycap('turn-diagnostics',dx,dy,dw,60,v.diagnostics,false);
    cv.text('Диагностика',dx+dw/2,dy+25,23,'#61daff',mid);
    cv.text(caption,dx+dw/2,dy+49,18,dim,mid);
    cv.card(813,41,777,388,0,[[0,'#141a21'],[1,'#070a0e']]);
    Colour.drawWheel(cv,ring,[{rgb}],v.name);
    cv.circle(ring.cx,ring.cy,64,alpha(rgb,.10));
    cv.circle(ring.cx,ring.cy-16,24,alpha(rgb,.22));
    cv.circle(ring.cx,ring.cy-16,18,rgb);
    cv.text(hex(rgb).toUpperCase(),ring.cx,ring.cy+32,22,text,mid);
    for(const sign of [-1,1]){
        const x=sign<0?821:1011;
        keycap(sign<0?'h-':'h+',x,256,52,48,()=>v.hue(sign*15));
        cv.polyline([[x+26-sign*5,270],[x+26+sign*5,280],[x+26-sign*5,290]],3,text);
    }
    function toggle(x,y,on){
        cv.roundRect(x,y-18,76,36,18,on?t.sel:'#414953');
        cv.circle(x+(on?57:19),y,14,text);
    }
    cv.text('Мигание дверей',1085,88,28,text,label);
    cv.text(v.enabled?'Вкл.':'Выкл.',1466,86,22,dim,right);
    toggle(1486,78,v.enabled);
    target('turn-glow',1076,46,502,63,v.toggle);
    cv.line(1083,111,1570,111,1,seam);
    v.quick.forEach(([name,paint],i)=>{
        const x=1081+i%5*99,y=115+Math.floor(i/5)*56;
        const selected=hex(rgb)===hex(paint);
        cv.roundRect(x+5,y+5,84,45,5,alpha(paint,selected ? .25 : .08));
        cv.roundRect(x+15,y+15,64,25,4,paint);
        if(selected) cv.strokeRoundRect(x+4,y+4,86,47,5,2,text);
        target('turn-'+name,x,y,94,55,()=>v.paint(paint));
    });
    function button(key,x,y,w,h,title,fn,selected,size){
        keycap(key,x,y,w,h,fn,selected);
        cv.text(title,x+w/2,y+h/2+size*.34,size,fn?text:'#7a8490',mid);
    }
    button('turn-front',1083,237,230,62,'Только передние',()=>v.doors(true),v.front,23);
    button('turn-all',1323,237,248,62,'Передние и задние',()=>v.doors(false),!v.front,23);
    cv.line(827,317,1577,317,1,seam);
    cv.text('Синхронизация',840,366,26,text,label);
    toggle(1065,357,v.sync);
    cv.text(test && v.sync?'Тестовый ритм':source,840,404,21,dim,label);
    target('turn-sync',827,326,329,96,v.toggleSync);
    cv.line(1162,335,1162,412,1,seam);
    if(v.sync){
        button('turn-earlier',1181,344,126,60,'Раньше',v.shift>-200?()=>v.adjust(-25):null,false,23);
        cv.text((v.shift>0?'+':'')+v.shift+' мс',1376,383,25,text,mid);
        button('turn-later',1444,344,126,60,'Позже',v.shift<200?()=>v.adjust(25):null,false,23);
    }else{
        cv.text('Без привязки к вспышкам',1368,367,24,text,mid);
        cv.text('Поправка времени не применяется',1368,398,19,dim,mid);
    }
    button('turn-cancel',819,446,371,60,'Отмена',v.cancel,false,25);
    button('turn-save',1200,446,379,60,'Сохранить',v.save,true,25);
}
module.exports={draw,phase,ring};
