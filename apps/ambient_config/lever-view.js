'use strict';
// A separate recognizer receives simulated edges only. No vehicle or settings references.
const {Lever,ARM_MS,GAP_MS,HOLDS}=require('./lever');
const V=require('./exterior');
const {ice,white,gold,dim,seam,label,mid,choice}=V;
const mint='#58eac1';
const sec=ms=>String(ms/1000).replace('.',',')+' с';
function demo(d){
    const recognizer=new Lever({pulls:d.pulls,hold:d.hold});
    recognizer.beam(false,0);
    let at=ARM_MS;
    return {
        count:0,stage:'start',since:0,
        tap(){
            if(this.stage!=='start')return;
            recognizer.beam(true,at);
            this.count++;
            if(recognizer.beam(false,at+200))this.stage='started';
            at+=550;
        },
        hold(now){
            if(this.stage!=='started')return;
            this.stage='holding';this.since=now;
            recognizer.flashing(true,at);
        },
        tick(now){
            if(this.stage!=='holding')return this.stage==='done'?1:0;
            const elapsed=Math.max(0,now-this.since);
            if(recognizer.flashing(true,at+elapsed))this.stage='done';
            return Math.min(1,elapsed/d.hold);
        }
    };
}
function draw(cv,d,v){
    const trial=d.trial;
    const progress=trial?trial.tick(Date.now()):0;
    const done=trial&&trial.stage==='done', holding=trial&&trial.stage==='holding';
    const c=done?mint:ice;
    const text=(s,x,y,n,col)=>cv.text(s,x,y,n,col||white,label);
    const key=(id,x,y,w,h,title,fn,selected,busy)=>choice(cv,'lever-'+id,x,y,w,h,title,fn,selected,busy,c);
    const set=(k,value)=>()=>{d[k]=value;return v.redraw();};
    V.header(cv,trial?'Проба на экране':'Рычаг дальнего света',655,c);
    V.car(cv,23,88,.75,new Set(!trial&&v.enabled&&v.seen&&v.on?['high']:[]));
    const live=v.enabled;
    const warning=d.driving||v.driving?'Только на закрытой площадке. Не используйте на дорогах.':'Только на закрытой территории. Вспышки могут ослепить.';
    if(!trial){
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
        key('cancel',665,446,229,60,'Отмена',v.close,false);
        key('demo',906,446,319,60,'Проба на экране',set('trial',demo(d)),false);
        choice(cv,'lever-save',1237,446,339,60,enabling&&d.enabled?'Включить и сохранить':'Сохранить',v.save,true,blocked,enabling?gold:ice);
        return;
    }
    const start=trial.stage==='start';
    text('Имитация жестов',692,99,30,c);
    text('Нажимайте кнопки на экране. Не трогайте рычаг в машине.',692,140,23);
    text('Запуск',693,204,24,dim);
    const cell=648/d.pulls;
    for(let i=0;i<d.pulls;i++){
        const x=915+i*cell,ok=i<trial.count;
        cv.roundRect(x,167,cell-10,56,4,ok?'#114759':'#202b38');
        cv.text(String(i+1),x+(cell-10)/2,204,25,ok?ice:dim,mid);
        if(ok)cv.roundRect(x,220,cell-10,3,1,ice);
    }
    text('Остановка',693,280,24,dim);
    cv.roundRect(915,264,506,9,4,'#323f4e');
    if(progress>0)cv.roundRect(915,264,506*progress,9,4,c);
    text(sec(d.hold),1450,279,24,c);
    cv.line(690,319,1550,319,1,seam);
    text(start?'Короткие нажатия':done?'Остановка распознана':holding?'Удержание…':'Запуск распознан',692,365,27,c);
    text(start?'Пауза между нажатиями до '+sec(GAP_MS)+'. Здесь ритм задан автоматически.':done?'Проверка завершена. Настройки не изменены.':holding?'Идёт имитация удержания.':'Теперь проверьте остановку удержанием.',692,403,21,dim);
    text('Проба без команд фарам',28,402,26,c);
    text('Нажатий для запуска   '+trial.count+' из '+d.pulls,28,443,23);
    text(live?'Запуск настоящим рычагом остаётся активным.':'Запуск настоящим рычагом выключен.',28,493,21,live?gold:dim);
    key('back',665,446,358,60,'К настройкам',set('trial',null),false);
    key('step',1036,446,540,60,start?'Имитировать нажатие':done?'Повторить пробу':holding?'Удержание…':'Имитировать удержание',()=>{
        if(start)trial.tap();else if(done)d.trial=demo(d);else trial.hold(Date.now());
        return v.redraw();
    },!holding,holding);
}
module.exports={draw,demo,sec};
