'use strict';
const drive=require('./drive-control');
const parking=require('./parking');

function create(ctx,probe,changed){
    let open=false,index=0,zone=0,contact=null,buttons=[],panic=!ctx.onPanic;
    let focused=!!(ctx.ui.onFocus&&ctx.ui.hasFocus);
    const brake=()=>{contact=null;control.cancel();};
    const park=parking.monitor(ctx.signals,brake);
    function reason(){
        const ui=ctx.ui;
        if(!open||!focused||!ui.isVisible('MAIN')||!ui.hasFocus('MAIN'))return 'Экран не активен';
        if(panic)return 'Блокировка системы';
        const sample=probe.snapshot(),axis=drive.AXES[zone];
        if(sample.state!=='snapshot')return 'Обновите данные кресел';
        const s=sample.sides[index];
        if(s.state!=='ok'||s.drives[axis]===undefined)return 'Нет данных привода';
        if(!Number.isInteger(s.drives[axis]))return 'Нет показаний положения';
        if(!drive.allowed(index,axis))return 'Направление не проверено';
        if(!ctx.display.own()||!ctx.display.active('MAIN'))return 'Нужен сенсорный экран';
        if(!park.status().ready)return 'Нужны P и нулевая скорость';
        return '';
    }
    const control=drive.create({
        guard:(s,a)=>s===index&&drive.AXES[zone]===a&&!reason(),
        changed
    });
    function close(){
        brake();buttons=[];open=false;park.stop();
    }
    function select(id){
        brake();buttons=[];
        if(id==='manual'){
            if(probe.snapshot().state!=='snapshot')return;
            open=true;park.start();
        }else if(!open&&/^owner-[01]$/.test(id)){
            index=Number(id.slice(-1));zone=0;
        }else if(id==='manual-back')close();
        else if(open&&/^owner-[01]$/.test(id))index=Number(id.slice(-1));
        else if(open&&/^axis-[0-4]$/.test(id))zone=Number(id.slice(-1));
    }
    function view(){
        if(!open)return null;
        const s=control.status(), v=park.status();
        const why=s.blocked?'Нужна проверка остановки':reason();
        return {zone,index,gear:v.gear,speed:v.speed,direction:s.direction,
            enabled:!why&&!s.cooldown,reason:why||s.message||'Удерживайте направление'};
    }
    function touch(phase,x,y){
        if(!open)return false;
        const inside=t=>x>=t.x&&y>=t.y&&x<t.x+t.w&&y<t.y+t.h;
        if(phase===1){
            if(contact||control.status().running){brake();return true;}
            const t=buttons.find(inside);
            if(!t)return false;
            if(t.index===index&&t.zone===zone&&view().enabled){
                contact=t;
                if(!control.press(index,drive.AXES[zone],t.key==='hold-plus'?1:-1))contact=null;
            }
            return true;
        }
        if(!contact)return false;
        if(phase!==2||!inside(contact)){
            contact=null;
            control.release();
        }
        return true;
    }
    function bind(targets){
        buttons=targets.filter(t=>/^hold-(plus|minus)$/.test(t.key)).map(t=>Object.assign({index,zone},t));
    }
    if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;if(on)brake();changed();});
    if(ctx.ui.onFocus&&ctx.ui.hasFocus)ctx.ui.onFocus((name,on)=>{
        if(name!=='MAIN')return;
        focused=!!on;
        if(!on)close();
        changed();
    });
    return {view,select,touch,close,bind,brake,isOpen:()=>open};
}
module.exports={create};
