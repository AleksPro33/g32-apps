'use strict';
const drive=require('./drive-control');
const parking=require('./parking');

function create(ctx,probe,changed){
    let open=false,index=0,zone=0,contact=null,buttons=[],panic=!ctx.onPanic;
    let focused=!!(ctx.ui.onFocus&&ctx.ui.hasFocus);
    let presets=null;
    let testing=false,notice='',count=0,lastInput=0;
    let checking=false;
    const lock={blocked:false,after:0};
    const brake=()=>{contact=null;control.cancel();if(presets)presets.cancel();};
    const park=parking.monitor(ctx.signals,()=>{
        if(presets)presets.parkingLost();
    },parking.time,true);
    const parked=()=>park.status().ready===true;
    function base(){
        if(testing)return 'Тест касаний';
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
        if(sample.state==='reading')return 'Обновляем состояние кресел…';
        if(['lost','timeout','offline','denied'].includes(sample.state))return 'Нет связи с Comfort';
        if(sample.state==='busy')return 'Кресло занято';
        if(sample.state!=='snapshot')return 'Обновите данные кресел';
        if(sample.inhibit==='fault'&&!sample.manualRefusal)return 'Проверьте привод и обновите данные';
        if(sample.inhibit==='returning')return 'Ожидается возврат кресла';
        const s=sample.sides[index];
        if(s.state!=='ok'||s.drives[axis]===undefined)return 'Нет данных привода';
        if(s.samples&&s.samples[axis]&&s.samples[axis].error)return 'Ошибка датчика положения · проверьте кресло';
        if(!Number.isInteger(s.drives[axis]))return 'Нет показаний положения';
        if(!drive.allowed(index,axis))return 'Направление не проверено';
        return base();
    }
    const control=drive.create({
        guard:(s,a)=>!!contact&&!presets&&contact.index===s&&contact.zone===zone&&
            s===index&&drive.AXES[zone]===a&&!reason(),
        onStop(ms,state,cause,ack){
            if(ctx.log&&ctx.log.info)ctx.log.info('manual STOP '+state+' '+ms+' ms cause='+cause+' ack='+ack);
        },
        onGesture(seat,axis,dir,ms,f){
            if(ctx.log&&ctx.log.info)ctx.log.info('manual '+seat+' '+axis+' '+dir+' '+Math.round(ms)+' ms '+f.outcome+
                ' sent='+f.sent+' accepted='+f.reported+' shifted='+f.shifted);
        },
        changed
    });
    function refreshStatus(sample){
        if(!open||testing||presets||contact||base())return false;
        const c=control.status();
        if(c.running||c.cooldown)return false;
        if(c.recheck){
            if(!checking){
                if(!probe.start(false))return false;
                checking=true;notice='';
                return true;
            }
            if(sample.state==='reading'||!control.verifyIdle(sample))return false;
            checking=false;notice='';
            if(ctx.log&&ctx.log.info)ctx.log.info('manual status verified after STOP');
            return true;
        }
        if(c.blocked||!sample.renewable||sample.state!=='expired')return false;
        // Same status-only connection as tab entry. Never request an axes
        // scan, replay a gesture, or retry a failed connection in a loop.
        if(!probe.start(false))return false;
        notice='';
        if(ctx.log&&ctx.log.info)ctx.log.info('manual snapshot expired, requesting service status');
        return true;
    }
    function close(){
        brake();buttons=[];open=false;testing=false;checking=false;notice='';park.stop();
        if(presets)presets.close();
        presets=null;
    }
    function select(id){
        brake();buttons=[];notice='';
        if(id==='input-test'&&!open){
            open=true;testing=true;count=0;return;
        }
        if(testing&&id!=='manual-back'&&!/^(axis-[0-7]|owner-[01])$/.test(id))return;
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
        else if(open&&/^axis-[0-7]$/.test(id))zone=Number(id.slice(-1));
    }
    function view(){
        if(!open)return null;
        if(testing)return {index,zone,testing:true,enabled:false,
            direction:contact?(contact.key==='check-plus'?1:-1):0,
            reason:'Команды креслу отключены',detail:notice||'Коснитесь стрелки пальцем'};
        const s=control.status(), v=park.status();
        const why=s.blocked?'Нужна проверка остановки':reason();
        const f=s.feedback;
        const same=f&&f.index===index&&f.axis===drive.AXES[zone];
        const minus=control.refused(index,drive.AXES[zone],-1),plus=control.refused(index,drive.AXES[zone],1);
        const detail=s.awaitingCancel?'Ждём ответ · проверьте остановку кресла':s.stopping?'Останавливаем кресло…':s.uncertain?
            'Остановка не подтверждена · проверьте кресло':s.recheck?
            (contact?'Отпустите стрелку':s.cooldown?'Остановка подтверждена · пауза':
                !checking||probe.snapshot().state==='reading'?'Проверяем состояние кресла…':
                reason()||'Нет свежих данных кресла'):
            !s.running&&!s.blocked&&(minus||plus)?'Блок кресла отклонил команду · повтор позже':
            s.cooldown&&!s.blocked?'Дождитесь остановки':f&&((same&&s.recent)||s.blocked)?f.text:'';
        const retry=!contact&&!presets&&!s.running&&!s.cooldown&&!base()&&probe.snapshot().state!=='reading'&&
            (s.recheck?checking:!s.blocked&&!!why);
        return {zone,index,presets:presets&&presets.view(),gear:v.gear,speed:v.speed,direction:s.direction,
            retry,enabled:!why&&!s.cooldown,minusLocked:minus,plusLocked:plus,reason:why||(s.running&&s.message)||'Держите стрелку · отпустите для остановки',
            detail:s.stopping||s.uncertain||s.blocked?detail:why?'':notice||(detail!==(why||s.message)?detail:'')};
    }
    function hint(key){
        if(!open||presets||contact||control.status().running||control.status().stopping)return;
        lastInput=key.indexOf('locked-')===0?2:1;
        notice=key.indexOf('locked-')===0?'':
            'Коснитесь экрана пальцем · '+(++count);
        changed();
    }
    function touch(phase,x,y){
        if(!open)return false;
        const inside=t=>x>=t.x&&y>=t.y&&x<t.x+t.w&&y<t.y+t.h;
        if(phase===1){
            if(contact||control.status().running){brake();return true;}
            const t=buttons.find(inside);
            if(!t)return false;
            if(testing){
                if(/^check-/.test(t.key)){
                    lastInput=3;
                    contact=t;t.start=parking.time();
                    notice='Касание '+(++count)+' · нажато';changed();
                }
                return true;
            }
            // Only a fresh DOWN can cross the gap between a clean STOP ACK
            // and the next rendered frame. Never replay a touch from before ACK.
            const plus=t.key.endsWith('-plus');
            if(!presets){
                const v=view();
                if(!v.enabled||(plus?v.plusLocked:v.minusLocked)||(/^locked-/.test(t.key)&&!t.stopping)){
                    if(ctx.log&&ctx.log.info)ctx.log.info('manual ignored '+t.key+' '+(v.detail||v.reason));
                    hint('locked-');return true;
                }
            }
            notice='';
            if(presets){
                if(t.index===index&&presets.press(t.key,t.rev,t.full))contact=t;
            }else if(t.index===index&&t.zone===zone&&view().enabled){
                lastInput=6;
                contact=t;
                if(!control.press(index,drive.AXES[zone],plus?1:-1))contact=null;
            }
            return true;
        }
        if(!contact)return false;
        if(phase!==2||!inside(contact)){
            const commit=phase===3&&inside(contact);
            if(testing){
                const ms=Math.round(parking.time()-contact.start);
                lastInput=commit?4:5;
                notice='Касание '+count+(commit?' · отпущено':' · прервано')+' · '+ms+' мс';
                contact=null;changed();return true;
            }
            contact=null;
            if(presets){if(commit)presets.release();else presets.cancel();}
            else if(commit)control.release();
            else control.cancel();
        }
        return true;
    }
    function bind(targets){
        const keys=testing?/^check-(plus|minus)$/:presets?/^hold-(confirm|recall)$/:/^(hold|locked)-(plus|minus)$/;
        const p=presets&&presets.view();
        const stopping=control.status().stopping;
        buttons=targets.filter(t=>keys.test(t.key)).map(t=>Object.assign({index,zone,stopping,rev:p&&p.rev,full:p&&p.full},t));
    }
    if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;if(on)brake();changed();});
    if(ctx.ui.onFocus&&ctx.ui.hasFocus)ctx.ui.onFocus((name,on)=>{
        if(name!=='MAIN')return;
        focused=!!on;
        if(!on)close();
        changed();
    });
    function evidence(){
        const c=control.status(),f=c.feedback;
        return {input:lastInput,blocked:c.blocked,feedback:f};
    }
    return {view,select,touch,hint,close,bind,brake,evidence,refreshStatus,isOpen:()=>open};
}
module.exports={create};
