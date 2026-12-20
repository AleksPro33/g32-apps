'use strict';
// Views receive observations, never a proxy, actuator or command object.
const WHITE='#edf6ff', BLUE='#7dd5ff', WARM='#ff9b67', DIM='#a2b9ce', ALERT='#ffd086';
const names=['Водитель','Пассажир','Сзади слева','Сзади справа'];
function draw(cv,s,text,hit){
    const readings=[s.rows[0],s.rows[3],s.rear[0],s.rear[1]];
    const ok=r=>s.online && !r.stale && r.data && r.data.known;
    const count=readings.filter(ok).length;
    text('Свежие данные  '+count+' / 4',1040,39,23,count===4?'#75e4c4':ALERT,'center');
    cv.roundRect(1330,6,242,48,9,'#16364c');
    text('Назад',1451,39,26,BLUE,'center');
    hit('all-back','Передние сиденья',1330,4,242,52);
    readings.forEach((r,i)=>{
        const x=28+780*(i%2),y=78+191*Math.floor(i/2);
        const known=ok(r), level=known?r.data.level:null;
        const accent=known?(level?WARM:BLUE):ALERT;
        const label=!s.online&&r.data?'Нет связи':r.label;
        const mode=s.modes[i%2];
        const info=i<2?(mode==='manual'?'Ручной режим':mode==='AUTO'?'Режим AUTO':'Режим неизвестен'):'Наклон спинки · только штатно';
        cv.roundRect(x,y,762,175,14,'#102339');
        cv.fillRect(x+23,y+64,4,42,accent);
        text(names[i],x+23,y+39,29,WHITE);
        text(info,x+733,y+39,23,DIM,'right');
        text(label,x+46,y+96,31,accent);
        if(known){
            for(let n=0;n<3;n++)cv.roundRect(x+466+n*92,y+77,82,16,6,n<level?WARM:'#30475f');
            if(Number.isInteger(r.previous))text('Было '+r.previous,x+345,y+94,22,DIM);
        }
        text(r.field.name,x+23,y+149,22,DIM);
        const age=r.age===null?'Нет ответа':r.age>999?'Более 999 с':'Давность ответа  '+r.age+' с';
        text(age,x+733,y+149,22,r.stale?ALERT:DIM,'right');
    });
    text('Только чтение. Меняйте ступень штатными кнопками по одному месту.',800,491,24,BLUE,'center');
}
module.exports={draw};
