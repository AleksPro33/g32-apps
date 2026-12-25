'use strict';
// Views receive observations, never a proxy, actuator or command object.
const WHITE='#edf6ff', BLUE='#7dd5ff', WARM='#ff9b67', DIM='#a2b9ce', ALERT='#ffd086';
const names=['Водитель','Пассажир','Сзади слева','Сзади справа'];
function draw(cv,s,text,hit){
    const readings=[s.rows[0],s.rows[3],s.rear[0],s.rear[1]];
    const ok=r=>s.online && !r.stale && r.data && r.data.known;
    const count=readings.filter(ok).length;
    const ctl=s.heating||{}, armed=ctl.enabled;
    text('Данные  '+count+' / 4',834,39,23,count===4?'#75e4c4':ALERT,'center');
    if(!armed){
        cv.roundRect(965,6,340,48,9,'#125572');
        text('Подключить сзади',1135,39,25,WHITE,'center');
        hit('rear-arm','Задний подогрев',965,4,340,52);
    }else if(ctl.result){
        text(ctl.result,1135,39,22,'#88e2ed','center');
    }
    cv.roundRect(1330,6,242,48,9,'#16364c');
    text('Назад',1451,39,26,BLUE,'center');
    hit('all-back','Передние сиденья',1330,4,242,52);
    readings.forEach((r,i)=>{
        const x=28+780*(i%2),y=78+191*Math.floor(i/2);
        const known=ok(r), level=known?r.data.level:null;
        const accent=known?(level?WARM:BLUE):ALERT;
        const label=!s.online&&r.data?'Нет связи':r.label;
        const mode=s.modes[i%2];
        const info=i<2?(mode==='manual'?'Ручной режим':mode==='AUTO'?'Режим AUTO':'Режим неизвестен'):
            'Кнопка спинки · '+(s.backs?s.backs[i-2]:'Нет данных');
        cv.roundRect(x,y,762,175,14,'#102339');
        cv.fillRect(x+23,y+64,4,42,accent);
        text(names[i],x+23,y+39,29,WHITE);
        text(info,x+733,y+39,23,DIM,'right');
        text(label,x+46,y+96,31,accent);
        if(armed&&i>=2){
            const index=i+4,can=ctl.allowed.includes(index);
            for(let n=0;n<4;n++){
                const u=x+317+n*108, on=level===n;
                cv.roundRect(u,y+53,100,63,9,on?'#774526':can?'#1a415e':'#192536');
                text(n?String(n):'Выкл.',u+50,y+94,25,on?WARM:can?WHITE:DIM,'center');
                if(can&&!on)hit('rear-'+index+'-'+n,names[i]+' · '+n,u,y+53,100,63);
            }
        }else if(known){
            for(let n=0;n<3;n++)cv.roundRect(x+466+n*92,y+77,82,16,6,n<level?WARM:'#30475f');
            if(Number.isInteger(r.previous))text('Было '+r.previous,x+345,y+94,22,DIM);
        }
        text(r.field.name,x+23,y+149,22,DIM);
        const age=r.age===null?'Нет ответа':r.age>999?'Более 999 с':'Давность ответа  '+r.age+' с';
        text(age,x+733,y+149,22,r.stale?ALERT:DIM,'right');
    });
    const note=armed?(ctl.pending?'Ждём ответ BMW':ctl.result||ctl.hints[0]||ctl.hints[1]||'Выберите ступень подогрева сзади.'):
        'Штатными кнопками можно проверить все четыре места.';
    text(note,800,491,24,BLUE,'center');
}
module.exports={draw};
