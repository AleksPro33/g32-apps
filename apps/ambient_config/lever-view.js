'use strict';
const {HOLDS}=require('./lever');
const V=require('./exterior');
const {ice,white,gold,dim,seam,label,choice}=V;
const mint='#58eac1';
const sec=ms=>String(ms/1000).replace('.',',')+' с';
function draw(cv,d,v){
    const c=ice;
    const text=(s,x,y,n,col)=>cv.text(s,x,y,n,col||white,label);
    const key=(id,x,y,w,h,title,fn,selected,busy)=>choice(cv,'lever-'+id,x,y,w,h,title,fn,selected,busy,c);
    const set=(k,value)=>()=>{d[k]=value;return v.redraw();};
    V.header(cv,'Рычаг дальнего света',655,c);
    V.car(cv,23,88,.75,new Set(v.enabled&&v.seen&&v.on?['high']:[]));
    const live=v.enabled;
    const warning=d.driving||v.driving?'Только на закрытой площадке. Не используйте на дорогах.':'Только на закрытой территории. Вспышки могут ослепить.';
    text('Запуск рычагом',690,97,26);
    key('off',1060,61,243,58,'Выключен',set('enabled',false),!d.enabled);
    key('on',1315,61,243,58,'Включён',set('enabled',true),d.enabled);
    cv.line(689,139,1555,139,1,seam);
    text('Для запуска',690,190,25);
    text('Быстро потянуть на себя',690,220,20,dim);
    [2,3,4,5].forEach((n,i)=>key('pulls-'+n,1060+i*127,161,117,64,n+(n===5?' раз':' раза'),set('pulls',n),d.pulls===n));
    text('Для остановки',690,282,25);
    text('Удерживать рычаг',690,312,20,dim);
    HOLDS.forEach((ms,i)=>key('hold-'+ms,1060+i*170,253,158,64,sec(ms),set('hold',ms),d.hold===ms));
    cv.line(689,338,1555,338,1,seam);
    const enabling=d.driving&&(!v.driving||(d.enabled&&!live));
    const blocked=enabling&&v.moving!==false;
    text('Режим запуска',690,376,25);
    text(d.driving?'Также при движении':'При скорости 0 км/ч',690,406,20,d.driving?gold:dim);
    key('park',1060,354,243,60,'На стоянке',set('driving',false),!d.driving);
    choice(cv,'lever-road',1315,354,243,60,'В дороге',set('driving',true),d.driving,false,gold);
    const signal=!live?'Нет данных':!v.seen?'Ожидание сигнала':v.on?'Включён':'Выключен';
    const parked=v.moving===false?'0 км/ч':v.moving===true?'В движении':'Нет данных';
    text('Дальний свет',28,387,20,dim);
    text('Скорость',352,387,20,dim);
    text(signal,28,420,24,!live?dim:v.seen?ice:gold);
    text(parked,352,420,24,v.moving===false?mint:gold);
    const message=blocked?'Для включения нужна скорость 0 км/ч.':!v.unit?'Блок фар пока не найден':
        v.moving===null?'Нет данных о скорости. Пуск рычагом недоступен.':
        enabling?(d.enabled?'После сохранения рычаг сработает и в движении.':'Режим сохранится. Запуск рычагом выключен.'):
        d.driving!==v.driving&&live&&d.enabled?'До сохранения действует режим «В дороге».':live!==d.enabled?
        (d.enabled?'Запуск рычагом включится после сохранения':'До сохранения запуск рычагом остаётся включён'):
        !live?'Запуск рычагом выключен':!v.seen?'Нет свежих данных о дальнем свете':
        !v.driving&&v.moving!==false?'Пуск рычагом заблокирован в движении':'Запуск рычагом включён';
    text(message,28,462,22,blocked||enabling||!v.unit||v.moving===null||live&&(!v.seen||!d.enabled||v.moving&&!v.driving)?gold:white);
    text(warning,28,499,19,gold);
    key('cancel',665,446,433,60,'Отмена',v.close,false);
    choice(cv,'lever-save',1110,446,466,60,enabling&&d.enabled?'Включить и сохранить':'Сохранить',v.save,true,blocked,enabling?gold:ice);
}
module.exports={draw,sec};
