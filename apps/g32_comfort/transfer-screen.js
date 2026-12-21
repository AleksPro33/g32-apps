'use strict';
const white='#eff6ff', muted='#adc0d3', blue='#67cdff', green='#71e7c2', amber='#ffc583';

function draw(cv,view,confirm){
    const hits=[];
    function text(label,x,y,size,color=white,align='left'){
        cv.text(label,x,y,size,color,{font:'label',literal:true,align});
    }
    function button(id,label,x,y,w,h,enabled=true,primary=false){
        const fill=enabled?(primary?'#145888':'#163149'):'#152232';
        cv.roundRect(x,y,w,h,9,fill);
        text(label,x+w/2,y+h/2+9,26,enabled?(primary?white:blue):muted,'center');
        if(enabled)hits.push({id,label,x,y,w,h});
    }
    cv.gradientRect(0,0,1600,520,[[0,'#080f19'],[.76,'#102038'],[1,'#080f19']]);
    cv.fillRect(28,16,5,28,blue);
    text('КОМФОРТ G32',49,42,28,blue);
    text('Перенос настроек',320,42,30);
    cv.fillRect(25,60,1550,1,'#2b4562');
    if(confirm){
        const save=confirm==='save';
        cv.roundRect(394,88,812,390,14,'#14283e');
        text(save?'Заменить сохранённую копию?':'Восстановить настройки?',800,155,38,white,'center');
        text(save?'В копии останутся текущие настройки Comfort.':'Память и цвета будут перенесены в пустой профиль.',800,203,26,muted,'center');
        text(save?'Предыдущая копия будет заменена.':'Автовыход останется выключен.',800,244,27,amber,'center');
        if(!save&&view.backup&&view.backup.missing)text('Часть позиций выхода недоступна.',800,281,24,amber,'center');
        const allowed=!view.busy&&(save?view.canSave:view.canRestore);
        if(!allowed)text(view.parked?'Действие сейчас недоступно.':'Для продолжения подтвердите стоянку.',800,320,24,muted,'center');
        else if(!save)text('Используйте копию только с этой машины.',800,320,24,muted,'center');
        button('transfer-cancel','Отмена',445,354,285,70);
        button('transfer-confirm-'+confirm,save?'Заменить':'Восстановить',870,354,286,70,allowed,true);
        return {hits};
    }
    button('transfer-back','К регулировкам',1268,5,304,49);
    const b=view.backup;
    cv.roundRect(26,83,754,340,14,'#13253a');
    text('Резервная копия',54,131,32);
    if(b){
        text(b.when,751,130,26,blue,'right');
        const rows=[
            ['Ячейки водителя',b.driver+' из 3'],
            ['Ячейки пассажира',b.passenger+' из 3'],
            ['Позиции выхода',b.exits+' из 2'+(b.missing?' · не прочитано: '+b.missing:'')],
            ['Автовыход в копии',b.auto?'Был включён':'Был выключен']
        ];
        rows.forEach(([label,value],i)=>{
            const y=176+i*47;
            if(!(i%2))cv.roundRect(44,y-28,718,43,5,'#182f46');
            text(label,55,y,25);text(value,751,y,25,i===2&&b.missing?amber:muted,'right');
        });
        text('Хранение',55,383,24,muted);
        text(b.copy,751,383,24,blue,'right');
    }else{
        text('Копия не найдена',54,188,28,muted);
        text('Сделайте копию перед сменой службы.',54,247,25,muted);
        text('В копию входят память, позиции выхода',54,303,25,muted);
        text('и цвета подсветки Comfort.',54,337,25,muted);
        text('Для второй копии создайте папку G32-Comfort на USB.',54,390,23,blue);
    }
    cv.roundRect(806,83,766,340,14,'#13253a');
    text('Действия',837,131,32);
    text(view.parked?'Стоянка подтверждена':'Остановитесь и включите P',1542,130,25,view.parked?green:amber,'right');
    button('transfer-save','Сохранить копию',836,154,706,67,!view.busy&&view.canSave,true);
    button('transfer-restore','Восстановить из копии',836,232,706,67,!view.busy&&view.canRestore);
    button('transfer-check','Проверить копию',836,310,706,67,!view.busy);
    text('Для восстановления нужна Comfort 0.6.16 или новее.',837,405,23,muted);
    const message=view.message||(view.busy?'Выполняется перенос…':'Копия сохраняется в приложении.');
    const color=view.tone==='ok'?green:view.tone==='warn'?amber:blue;
    text(message,38,462,27,color);
    text('После восстановления автовыход останется выключен.',38,500,24,muted);
    text('Не удаляйте «Комфорт G32».',1560,500,24,muted,'right');
    return {hits};
}

module.exports={draw};
