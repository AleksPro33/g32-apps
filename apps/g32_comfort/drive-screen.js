'use strict';
const drive=require('./drive-control');
const parking=require('./parking');

function create(ctx,probe,changed){
    let open=false,index=0,zone=0,contact=null,buttons=[],panic=!ctx.onPanic;
    let focused=!!(ctx.ui.onFocus&&ctx.ui.hasFocus);
    let presets=null;
    const lock={blocked:false,after:0};
    const brake=()=>{contact=null;control.cancel();if(presets)presets.cancel();};
    const park=parking.monitor(ctx.signals,()=>{
        if(presets)presets.parkingLost();
    },parking.time,true);
    const parked=()=>park.status().ready===true;
    function base(){
        const ui=ctx.ui;
        if(!open||!focused||!ui.isVisible('MAIN')||!ui.hasFocus('MAIN'))return 'Экран не активен';
        if(panic)return 'Блокировка системы';
        if(lock.blocked)return 'Проверьте остановку кресла';
        if(parking.time()<lock.after)return 'Подождите несколько секунд';
        if(ctx.display.sheet||!ctx.display.own()||!ctx.display.active('MAIN'))return 'Нужен сенсорный экран';
        return '';
    }
    function presetGuard(){
        const c=control.status();
        if(c.blocked||c.running||c.cooldown)return 'Проверьте остановку кресла';
        return base();
    }
    function reason(){
        const sample=probe.snapshot(),axis=drive.AXES[zone];
        if(sample.state!=='snapshot')return 'Обновите данные кресел';
        const s=sample.sides[index];
        if(s.state!=='ok'||s.drives[axis]===undefined)return 'Нет данных привода';
        if(!Number.isInteger(s.drives[axis]))return 'Нет показаний положения';
        if(!drive.allowed(index,axis))return 'Направление не проверено';
        return base();
    }
    const control=drive.create({
        guard:(s,a)=>s===index&&drive.AXES[zone]===a&&!reason(),
        changed
    });
    function close(){
        brake();buttons=[];open=false;park.stop();
        if(presets)presets.close();
        presets=null;
    }
    function select(id){
        brake();buttons=[];
        if(open&&id==='preset-open'&&!presets){
            presets=require('./seat-presets').create(index,presetGuard,changed,lock,parked);
            return;
        }
        if(presets){
            if(id==='preset-back'){presets.close();presets=null;return;}
            if(/^owner-[01]$/.test(id)){
                presets.close();index=Number(id.slice(-1));
                presets=require('./seat-presets').create(index,presetGuard,changed,lock,parked);
                return;
            }
            if(id==='manual-back')close();
            else if(/^preset-/.test(id))presets.select(id);
            return;
        }
        if(id==='manual'){
            if(probe.snapshot().state!=='snapshot')return;
            focused=!!(ctx.ui.onFocus&&ctx.ui.hasFocus&&ctx.ui.hasFocus('MAIN'));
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
        return {zone,index,presets:presets&&presets.view(),gear:v.gear,speed:v.speed,direction:s.direction,
            enabled:!why&&!s.cooldown,reason:why||s.message||'Удерживайте направление'};
    }
    function touch(phase,x,y){
        if(!open)return false;
        const inside=t=>x>=t.x&&y>=t.y&&x<t.x+t.w&&y<t.y+t.h;
        if(phase===1){
            if(contact||control.status().running){brake();return true;}
            const t=buttons.find(inside);
            if(!t)return false;
            if(presets){
                if(t.index===index&&presets.press(t.key,t.rev,t.full))contact=t;
            }else if(t.index===index&&t.zone===zone&&view().enabled){
                contact=t;
                if(!control.press(index,drive.AXES[zone],t.key==='hold-plus'?1:-1))contact=null;
            }
            return true;
        }
        if(!contact)return false;
        if(phase!==2||!inside(contact)){
            const commit=phase===3&&inside(contact);
            contact=null;
            if(presets){if(commit)presets.release();else presets.cancel();}
            else control.release();
        }
        return true;
    }
    function bind(targets){
        const keys=presets?/^hold-(confirm|recall)$/:/^hold-(plus|minus)$/;
        const p=presets&&presets.view();
        buttons=targets.filter(t=>keys.test(t.key)).map(t=>Object.assign({index,zone,rev:p&&p.rev,full:p&&p.full},t));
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
