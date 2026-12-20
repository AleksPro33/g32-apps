'use strict';
const {DURATIONS}=require('./strobe');
const V=require('./exterior');
const {ice,white,gold,dim,label,mid}=V;
const styles={police:'Пульс',both:'В унисон',alternate:'Маятник'};
const flashes={50:'Мгновенная',60:'Короткая',80:'Средняя',100:'Долгая',150:'Затяжная'};
const levels=[['1000','Спокойно'],['500','Бодро'],['333','Резко'],['250','Дерзко'],['0','На пределе']];
function tempo(cv,timed,o,set){
    const items=timed?levels:[['slow','Спокойно'],['normal','Бодро'],['fast','Дерзко']];
    const cell=710/items.length;
    items.forEach(([value,title],i)=>{
        const x=867+i*cell, w=cell-8;
        const selected=value===(timed?String(o.every):o.rate);
        V.choice(cv,(timed?'every-':'rate-')+value,x,114,w,48,title,
            ()=>set(timed?'strobeEvery':'strobeRate',value),selected);
        // A graduated bar makes the slow-to-fast order clear even without numbers.
        const span=items.length*12-3;
        for(let j=0;j<items.length;j++)cv.roundRect(x+(w-span)/2+j*12,154,9,3,1,
            j>i?'#43505e':selected?ice:'#a7bacd');
    });
}
function pulseHint(o){
    const order={
        lbr:'Левая фара, обе, правая, затем снова обе.',
        lrb:'Левая, правая, обе. Затем правая, левая, обе.',
        lr:'Сначала левая фара, затем правая. Без совместных вспышек.'
    };
    return order[o.order];
}
function showHint(strobe){
    if(!strobe||!strobe.kind)return 'Отдельный режим на 15 секунд. Доступен на стоянке после подключения фар.';
    if(strobe.kind==='fn')return 'На стоянке 15 секунд по очереди мигают фары, поворотники и задние фонари.';
    if(strobe.head)return 'На стоянке 15 секунд по очереди загораются левая и правая фары.';
    return 'На стоянке наружные огни мигают 15 секунд по программе автомобиля.';
}
function select(cv,seconds,set){
    cv.text('Время работы',26,343,21,white,label);
    cv.text('стробоскопа',26,367,21,white,label);
    DURATIONS.forEach((s,i)=>V.choice(cv,'strobe-time-'+s,188+i*91,323,84,49,
        s+' с',()=>set(s),s===seconds,false,ice));
}
function message(note){
    if(!note)return '';
    if(/fresh vehicle speed/i.test(note))return 'Нет свежих данных о скорости';
    if(/standing still/i.test(note))return 'Нет подтверждения стоянки';
    const match=/^Strobe done \((\d+) s\)$/.exec(note);
    if(match)return 'Стробоскоп выключен по таймеру · '+match[1]+' с';
    if(note==='Strobe stopped')return 'Стробоскоп остановлен';
    if(note==='Strobe starting...')return 'Подготовка фар…';
    if(/^Strobe on/.test(note))return 'Стробоскоп работает';
    if(note==='Light show starting...')return 'Подготовка «Волны огней»…';
    if(/^Light show on/.test(note))return 'Идёт «Волна огней»';
    if(/^Light show done/.test(note))return '«Волна огней» завершена';
    if(note==='Light show stopped')return '«Волна огней» остановлена';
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
    row(101,'Стиль мигания',styles[timer.pattern||options.pattern]);
    cv.line(1123,170,1541,170,1,V.seam);
    row(213,'Способ запуска',timer.fromLever?'С рычага':'С экрана',white);
    cv.line(1123,282,1541,282,1,V.seam);
    row(326,'Ручная остановка',lever?'Кнопка или рычаг от '+hold:'Кнопка «Стоп»');
    V.action(cv,t,'strobe-go',664,448,920,'Стоп',stop,true,false);
}
module.exports={select,message,active,styles,flashes,tempo,pulseHint,showHint};
