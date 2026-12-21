'use strict';
// A single foreground lease. No background timer survives navigation or focus loss.
const {now}=require('./experiment');
const PERIOD=60000;
function failure(e){
    if(!e||!/^G32_QUEUE_/.test(e.message))return 'error';
    return /^G32_QUEUE_(BUSY|TIMEOUT|REVOKED|FULL)$/.test(e.message)?'busy':'queue';
}
function create(ctx,trips,usable,redraw,clock=now,factories,panel=()=>require('./suite').dpfPanel(require('fs'))){
    const drivers=factories||[require('./health-diag'),require('./battery')];
    const state={auto:false,note:'',next:0};
    let allowed,owner=null,due=0;
    const valid=()=>{
        const bg=trips.background&&trips.background();
        return usable()&&trips.recording()&&!(bg&&(bg.automatic||bg.external));
    };
    const label=code=>({manual:'вручную',compare:'сверка',ok:'получено',partial:'частично',offline:'нет связи',error:'ошибка',
        timeout:'нет ответа',unknown:'нет профиля',busy:'занято',queue:'нет очереди'}[code]||'—');
    function end(){
        state.auto=false;state.next=0;owner=null;
        for(const reader of readers)reader.cancel();
    }
    function finish(id,r){
        if(owner!==id||!valid())return end();
        owner=null;
        const keys=Object.keys(allowed).filter(k=>r[k]!==undefined);
        if(r.b1&&!state.auto){
            state.b1=Object.assign({at:Date.now()},r.b1);
            delete r.b1;
        }
        if(!trips.diagnostic(Object.assign({},r,{auto:state.auto}))){
            end();state.note='Запись остановлена';
        }else{
            state.note=id?(r.battery==='unknown'?'PID 42 недоступен':'OBD · '+label(r.battery)):
                keys.map(k=>k.toUpperCase()+' · '+label(r[k])).join('    ');
            // Once unsupported or interrupted, no retries until an explicit restart.
            for(const k of keys)allowed[k]=r[k]==='ok'||r[k]==='partial';
            if(!Object.keys(allowed).some(k=>allowed[k])||keys.some(k=>r[k]==='offline'))end();
        }
        redraw();
    }
    const readers=drivers.map((driver,i)=>driver.create(ctx,()=>owner===i&&valid(),r=>finish(i,r)));
    function start(id,auto){
        if(owner!==null||!valid())return;
        if(auto&&panel()===true){
            end();state.note='Отключите DPF на приборке';return;
        }
        const repeat=state.auto;
        if(!repeat){
            allowed=id?{battery:true}:{dde:true,egs:true};
            state.auto=auto;
            state.reader=id;
        }
        const t=clock(),plan=Object.assign({},allowed);
        delete state.b1;
        if(!auto&&!id)plan.compareB1=true;
        if(repeat&&id===0){
            const age=trips.health().age.atf;
            if(age!==undefined&&age<PERIOD)plan.egs=false;
            if(!plan.dde&&!plan.egs){
                due=t+PERIOD;state.next=60;state.note='Есть свежий замер масла';return;
            }
        }
        due=t+PERIOD;
        state.next=PERIOD/1000;state.note='';owner=id;
        if(!readers[id].start(plan)){end();state.note='Чтение недоступно';}
    }
    function tick(){
        if(!state.auto&&owner===null)return;
        if(!valid()){cancel();return;}
        const t=clock();
        if(t<due-PERIOD||t>due+PERIOD){cancel();return;}
        state.next=Math.max(0,Math.ceil((due-t)/1000));
        if(state.auto&&owner===null&&t>=due)start(state.reader,true);
    }
    function cancel(){end();delete state.b1;state.note='';}
    function press(battery,auto){
        if(state.auto||owner!==null){cancel();state.note='Чтение остановлено';return;}
        start(battery?1:0,auto);
    }
    return {press,cancel,tick,state,busy:()=>owner!==null};
}
module.exports={create,failure};
