'use strict';
const {DURATIONS}=require('./strobe');
const V=require('./exterior');
const {ice,white,gold,dim,label,mid}=V;
function select(cv,seconds,set){
    cv.text('Длительность',26,356,22,white,label);
    DURATIONS.forEach((s,i)=>V.choice(cv,'strobe-time-'+s,188+i*91,323,84,49,
        s+' с',()=>set(s),s===seconds,false,ice));
}
function message(note){
    if(!note)return '';
    const match=/^Strobe done \((\d+) s\)$/.exec(note);
    if(match)return 'Стробоскоп выключен по таймеру · '+match[1]+' с';
    if(note==='Strobe stopped')return 'Стробоскоп остановлен';
    if(note==='Strobe starting...')return 'Подготовка фар…';
    if(/^Strobe on/.test(note))return 'Стробоскоп работает';
    return note;
}
function clock(ms){
    const sec=Math.ceil(ms/1000);
    return '00:'+(sec<10?'0':'')+sec;
}
function active(cv,t,timer,options,lever,hold,stop){
    const ending=timer.stopping||timer.left<=0;
    const c=ending?dim:timer.left<=3000?gold:ice;
    const x=896,y=234,r=149;
    cv.arc(x,y,r-9,r,0,360,'#2b363f');
    if(timer.left>0&&!timer.stopping)cv.arc(x,y,r-9,r,0,360*timer.left/timer.total,c);
    cv.text(ending?'Завершение':'Осталось',x,190,25,dim,mid);
    cv.text(clock(timer.left),x,264,75,c,mid);
    cv.text('из '+timer.total/1000+' с',x,311,23,white,mid);
    const row=(v,title,detail,colour)=>{
        cv.text(title,1123,v,21,dim,label);
        cv.text(detail,1123,v+37,28,colour||white,label);
    };
    row(101,'Рисунок',({police:'Сериями',both:'Вместе',alternate:'По очереди'})[timer.pattern||options.pattern]);
    cv.line(1123,170,1541,170,1,V.seam);
    row(213,'Способ запуска',timer.fromLever?'С рычага':'С экрана',white);
    cv.line(1123,282,1541,282,1,V.seam);
    row(326,'Ручная остановка',lever?'Кнопка или рычаг от '+hold:'Кнопка «Стоп»');
    V.action(cv,t,'strobe-go',664,448,920,'Стоп',stop,true,false);
}
module.exports={select,message,active};
