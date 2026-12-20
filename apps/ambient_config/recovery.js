'use strict';
// Deliberately independent of the app, custom atlases, settings and lamp controllers.
const white='#f5f8ff',dim='#b6c1ce',ice='#67dbff',red='#ff6965',amber='#ffca74',green='#62e3b2';
const label={literal:true},mid={align:'center',literal:true};
function lines(r,text,x,y,w,max,size,colour){
    let s=String(text||'').replace(/\s+/g,' ').trim().slice(0,800);
    for(let i=0;s&&i<max;i++){
        let n=Math.min(104,s.length);
        while(n>0&&r.textWidth(s.slice(0,n)+'...',size,label)>w)n--;
        if(n<s.length&&i<max-1){
            const split=s.lastIndexOf(' ',n);
            if(split>n/2)n=split;
        }
        r.text(s.slice(0,n)+(n<s.length&&i===max-1?'...':''),x,y+i*(size+7),size,colour,label);
        s=s.slice(n).trim();
    }
}
function glyph(r,k,x,y,c){
    const path=ps=>r.polyline(ps.map(([a,b])=>[a+x,b+y]),3,c);
    if(k==='try'){
        r.arc(x,y,15,18,-48,255,c);
        path([[-19,-16],[-16,-3],[-4,-6]]);
    }else if(k==='reset'){
        for(let i=-1;i<=1;i++){
            const cx=x+(i?i*8:4);
            r.line(x-18,y+i*13,x+18,y+i*13,2,c);
            r.circle(cx,y+i*13,5,c);
        }
    }else if(k==='qr'){
        for(const [a,b] of [[-16,-16],[3,-16],[-16,3]]){
            r.strokeRoundRect(x+a,y+b,13,13,2,2,c);
            r.circle(x+a+6,y+b+6,2,c);
        }
        path([[4,4],[12,4],[12,11],[17,11],[17,17]]);
    }else{
        path([[0,-24],[21,-16],[21,1],[16,13],[0,24],[-16,13],[-21,1],[-21,-16],[0,-24]]);
        r.line(x,y-11,x,y+3,3,c);r.circle(x,y+10,2.4,c);
    }
}
function draw(r,{last,fails,setting,time,stage,note,armed,actions,focus,controller}){
    const done=/^Settings reset/.test(note),retry=/^Starting normally/.test(note);
    const c=done?green:armed?red:retry?ice:amber;
    r.clear('#000000');
    r.text('G32',30,86,32,white,label);
    r.text('LIGHT',101,86,32,dim,label);
    glyph(r,'status',60,155,c);
    r.text(done?'Настройки сброшены':retry?'Повторный запуск':armed?'Подтвердите сброс':'Безопасный режим',110,166,35,c,label);
    r.text('Неудачных запусков подряд   '+fails,34,223,24,white,label);
    r.line(32,249,764,249,1,'#39414c');
    for(const [x,w,k,v] of [[34,219,'Этап',stage],[267,196,'Время',time],[482,288,'Параметр',setting]]){
        r.text(k,x,286,20,dim,label);
        lines(r,v,x,320,w,1,24,white);
    }
    r.line(32,348,764,348,1,'#39414c');
    r.text('Сообщение при сбое',34,387,21,dim,label);
    lines(r,last.error||'Приложение остановилось без сообщения об ошибке.',34,424,731,3,22,white);
    const targets=[];
    const names=['Повторить запуск',armed?'Подтвердить сброс':'Сбросить настройки','Журнал в QR-кодах'];
    const hints=['Открыть G32 Light в обычном режиме',armed?'Повторное нажатие изменит все настройки':'Вернуть исходные значения приложения','Показать данные для диагностики'];
    actions.forEach((a,i)=>{
        const x=806,y=47+106*i,w=773,h=97;
        const active=controller?i===focus:i===0&&!armed;
        const tint=i===1?red:ice;
        const bg=i===1&&armed?['#512323','#281517']:active?['#164454','#0b212e']:['#222b35','#0e141b'];
        r.card(x,y,w,h,4,[[0,bg[0]],[1,bg[1]]]);
        if(active||i===1&&armed)r.roundRect(x,y+1,4,h-2,2,tint);
        if(active&&controller)r.strokeRoundRect(x,y,w,h,4,2,tint);
        glyph(r,a.key,x+50,y+48,tint);
        r.text(names[i],x+96,y+40,27,i===1?red:white,label);
        r.text(hints[i],x+96,y+72,21,dim,label);
        r.polyline([[x+w-45,y+38],[x+w-35,y+48],[x+w-45,y+58]],3,tint);
        targets.push({x,y,w,h,act:()=>a.run()});
    });
    const text=armed?['Повторите в течение 5 секунд.','Прежние настройки останутся в истории.']:
        done?['Прежние настройки сохранены в истории.','Для продолжения выберите «Повторить запуск».']:
        retry?['Приложение запускается…','']:
        ['Фоновые процессы остановлены.','Сохранённые настройки не изменены.'];
    r.roundRect(806,376,773,127,4,'#10151c');
    r.circle(843,416,6,c);
    text.forEach((s,i)=>r.text(s,866,424+37*i,23,i?dim:c,label));
    return targets;
}
function banner(r,o){
    r.roundRect(20,40,761,61,4,'#39181b');
    r.roundRect(20,40,4,61,2,red);
    r.circle(50,71,7,red);
    r.text('Управление остановлено',73,80,24,white,label);
    r.roundRect(511,46,263,49,4,'#632d30');
    r.text('Возобновить',642,78,22,white,mid);
    if(o&&o.resume&&r.target)r.target(20,40,761,61,o.resume,'kit-panic-resume',4);
    return true;
}
module.exports={draw,banner};
