'use strict';
// No timer of its own. The recorder owns the tick, lifetime and archive.
const condition=require('./kit/condition');
const POWER='de.bmw.infotainment.lifecycle.lifecycle.Lifecycle';
const PERIOD=60000, WARMUP=20000, OFFSET=30000;
const labels={manual:'вручную',ok:'получено',partial:'частично',offline:'нет связи',error:'ошибка',
    timeout:'нет ответа',unknown:'нет профиля',queue:'нет очереди',busy:'занято'};
function close(h){
    if(h&&h.shutdown)Promise.resolve().then(()=>h.shutdown()).catch(()=>{});
}
function create(bg,clock,trips,drivers=[require('./health-diag'),require('./battery')]){
    const ctx=Object.assign({},bg,{g32Background:true});
    let active=null,note='';
    const last=[-Infinity,-Infinity];
    function valid(s){
        if(active!==s||!trips.valid())return false;
        try{return bg.signals.hasNative()&&!(bg.settings&&bg.settings.get('simulation')==='on');}
        catch(_){return false;}
    }
    function reset(s,lost=true){
        if(!s.cycle)return;
        s.cycle=null;
        if(s.reader)s.reader.cancel();
        s.reader=null;
        if(lost)trips.reset();
    }
    function stop(lost=false){
        const s=active;
        active=null;
        if(!s)return;
        reset(s,lost);
        s.handles.forEach(close);
    }
    function state(s){
        if(active!==s)return;
        if(!s.ready||!s.driving||!s.power){
            reset(s);
            note=!s.ready?'Ждём связь':!s.driving?'Ждём готовность к движению':'Ждём питание ГУ';
            return;
        }
        if(s.cycle)return;
        const t=clock()+WARMUP;
        s.cycle={due:[Math.max(t,last[0]+PERIOD),Math.max(t+OFFSET,last[1]+PERIOD)],
            cbs:false,skip:{},average:{},slow:t};
        note='Пауза после запуска';
    }
    async function watch(s,vehicle){
        const key=vehicle?'driving':'power',handlers={};
        let blocked=false;
        function onService(code){
            if(code==='online')blocked=false;
            if(code==='offline'||code==='error'){blocked=true;s[key]=false;state(s);}
        }
        for(const field of vehicle?condition.FIELDS:['powerStateDetailed']){
            handlers[field]=v=>{
                if(blocked||active!==s)return;
                s[key]=vehicle?condition.fromValue(v,true)===10:condition.powerOn(v)===true;
                state(s);
            };
        }
        try{
            const h=await bg.signals.watch(vehicle?condition.IFACE:POWER,vehicle?'1':'Front',handlers,bg.log,{onService});
            if(active!==s||!h||h.error){close(h);return false;}
            if(h.available===false)onService('offline');
            s.handles.push(h);
            return true;
        }catch(_){return false;}
    }
    function start(){
        stop(true);
        if(!trips.valid())return;
        const s=active={handles:[],lastTick:clock()};
        note='Ждём связь';
        Promise.all([watch(s,true),watch(s,false)]).then(ok=>{
            if(active!==s)return;
            if(!ok.every(Boolean)){s.failed=true;note='Нет связи с BMW';return;}
            s.ready=true;state(s);
        });
    }
    function tick(t){
        const s=active;
        if(!s)return;
        // A suspended process must reconfirm both signals before touching BMW.
        if(t<s.lastTick||t-s.lastTick>30000){start();return;}
        s.lastTick=t;
        if(!valid(s)){
            reset(s);s.unavailable=true;note='Чтение недоступно';return;
        }
        if(s.unavailable){start();return;}
        if(s.failed)return;
        state(s);
        const cycle=s.cycle;
        if(!cycle)return;
        const current=()=>s.cycle===cycle&&valid(s);
        const id=cycle.due[0]<=cycle.due[1]?0:1;
        if(t<cycle.due[id])return;
        // One slot at a time, never drain a backlog after a delayed tick.
        cycle.due[id]=t+PERIOD;
        cycle.due[1-id]=Math.max(cycle.due[1-id],t+OFFSET);
        if(s.reader)return;
        const reason=require('./compat').check();
        if(reason){note=reason;return;}
        if(!cycle.cbs){
            cycle.cbs=true;
            // Only retry readiness. A sent getter, even one that times out,
            // consumes the single read allowance for this wake.
            Promise.resolve(trips.refreshBrakes(current)).then(sent=>{
                if(sent===false)cycle.cbs=false;
            }).catch(()=>{});
        }
        const age=trips.age(),skip=cycle.skip;
        const panel=!id&&require('./suite').dpfPanel(require('fs'))===true;
        const plan={dde:!skip.dde&&!panel,egs:!skip.egs&&!(age.atf<PERIOD),slow:t>=cycle.slow,average:cycle.average};
        if(panel)note='DPF на приборке';
        if(id?skip.battery:!plan.dde&&!plan.egs)return;
        const reader=drivers[id].create(ctx,()=>s.reader===reader&&current(),r=>{
            if(s.reader!==reader||!current())return;
            s.reader=null;
            if(!trips.diagnostic(Object.assign({},r,{auto:true})))return;
            const keys=['dde','egs','battery'].filter(k=>r[k]);
            for(const k of keys)if(['manual','unknown','error','timeout'].includes(r[k]))skip[k]=true;
            if(!id&&plan.slow&&['ok','partial'].includes(r.dde))cycle.slow=t+300000;
            note=keys.map(k=>(k==='battery'?'OBD':k.toUpperCase())+' · '+labels[r[k]]).join('     ');
            if(panel)note+='     DPF на приборке';
            if(keys.some(k=>r[k]==='offline')){start();note='Нет связи с блоком';}
        });
        s.reader=reader;
        last[id]=t;
        note=id?'Читаем питание DDE':'Читаем DDE и АКПП';
        if(!reader.start(plan)){s.reader=null;note='Чтение недоступно';}
    }
    return {start,stop,tick,note:()=>note};
}
module.exports={create};
