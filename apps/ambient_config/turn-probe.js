'use strict';
// Manual and automatic recordings share the same bounded read-only transport.
// Neither raw values nor candidates are sent to the controller.
const {analyse}=require('./turn-candidates');
const {analyseAuto}=require('./turn-auto-candidates');
const BUTTONS=['de.bmw.infotainment.misc.MDrive','de.bmw.infotainment.controlelements.MyCarButton'];
const MAX_AUTO=90000, TAIL=35000;
const steps=[
    [0,'base','Выключите все поворотники'],
    [5,'left','Включите левый поворотник'],
    [23,'pause','Выключите поворотник'],
    [26,'right','Включите правый поворотник'],
    [44,'pause','Выключите поворотник'],
    [47,'both','Включите аварийку'],
    [65,'off','Выключите аварийку']
];
const targets={bdc:[0x40,0x45,0x00], fl:[0x43,0xd6,0x67], fr:[0x44,0xd6,0x67]};
const names=Object.keys(targets);
const empty=()=>({bdc:0,fl:0,fr:0,trailer:0,phase:0,button:0});
function stage(ms){
    let i=0;
    while(i+1<steps.length && ms>=steps[i+1][0]*1000)i++;
    const s=steps[i], elapsed=ms-s[0]*1000, end=(steps[i+1]?steps[i+1][0]:70)*1000;
    const active=s[1]==='left'||s[1]==='right'||s[1]==='both';
    const stable=elapsed-(active?2400:1500);
    return {i,tag:s[1],title:s[2],seconds:Math.ceil((end-ms)/1000),
        sample:ms<end && s[1]!=='pause' && stable>=0,
        src:active?names[Math.floor(stable/5200)]:null};
}
function stationary(p){
    if(!p.freshZero())return false;
    const t=p.now(), live=Object.keys(p.selectors).map(k=>p.selectors[k]).filter(s=>t>=s.at && t-s.at<5000);
    return live.length>0 && live.every(s=>s.park);
}
function decode(src,u){
    const d=targets[src];
    if(!u || u[0]!==0x62 || u[1]!==d[1] || u[2]!==d[2] || u.g32Age>0)return null;
    // The BDC has one reserved byte before the output array. Keep indices
    // relative to the first actual output. FLM01 returns 12 current/PWM pairs.
    if(src==='bdc'?(u.length<6 || u.length>132):u.length<27)return null;
    const values=Array.from(src==='bdc'?u.slice(4):u.slice(3,27));
    return values.every(v=>Number.isInteger(v)&&v>=0&&v<256)?values:null;
}
function probe(o){
    const {clock,diag,lights,signals,log}=o;
    let active=null,busy=false,error='',done=false,candidates=0,counts=empty(),seen=-Infinity;
    let armed=false,lastGesture=null,nextAuto=0,pending=null,lastButton=-Infinity;
    const now=()=>Math.round(clock.now());
    const info=s=>log.info('turn-probe: '+s);
    const reason=()=>!o.allowed()?'Нужны P, нулевая скорость и свободный канал':
        !diag.available || diag.parked()?'Диагностика недоступна':
        !stationary(o.parking)?'Остановитесь и выберите P':
        active && active.auto && !o.enabled()?'Режим сигналов выключен':
        active && !active.auto && (now()-seen>1800 || now()<seen)?'Экран замера закрыт':'';
    const elapsed=r=>now()-r.begin;
    const limit=r=>!r.auto?70000:r.tag==='neutral'?Math.min(MAX_AUTO,r.since+TAIL):MAX_AUTO;
    function segment(r,at){
        if(!r.auto)return stage(at);
        const tag=r.tag, ms=at-r.since;
        // Contiguous bursts per ECU avoid aliasing with a three-way round robin.
        // Neutral can contain hazards, but never label it as such by time alone.
        const order=tag==='right'?['bdc','fr','fl']:names;
        return {i:r.epoch,tag,sample:ms>=350 && (o.side()||'neutral')===tag,
            src:order[Math.floor((ms-350)/4200)%3],
            seconds:Math.max(0,Math.ceil((limit(r)-at)/1000)),
            title:({left:'Левый поворотник',right:'Правый поворотник',both:'Обе стороны',neutral:'Рычаг в нейтрали'})[tag]};
    }
    function transition(r){
        const tag=o.side()||'neutral';
        if(tag===r.tag)return;
        r.tag=tag;r.since=elapsed(r);r.epoch++;
        info(r.since+' stage '+tag);
    }
    function valid(r){
        return active===r && !reason() && (!r.ready || elapsed(r)>=0 && elapsed(r)<limit(r));
    }
    function finish(r,why){
        if(!r || r!==active)return;
        active=null;
        nextAuto=now()+3000;
        clock.clear(r.timer);
        clock.clear(r.guard);
        clock.clear(r.poll);
        for(const sub of r.subs)sub.shutdown().catch(()=>{});
        lights.hold('turn-probe',false).catch(()=>{});
        error=why||'';
        done=!error;
        if(done){
            const confirmed=['left','right'].every(k=>r.confirm[k]>=5);
            const hits=r.auto?analyseAuto(r.rows):confirmed?analyse(r.rows):[];
            candidates=hits.length;
            for(const h of hits.slice(0,20))info('candidate '+JSON.stringify(h));
            if(!counts.bdc && !counts.fl && !counts.fr)error='Нет ответов от BDC и фар';
            else if(!confirmed && !r.auto)error='Рычаг не подтвердил обе стороны';
            info('lever '+JSON.stringify(r.confirm));
        }
        info('end '+(why?'stopped':'complete')+' '+JSON.stringify(counts)+' candidates='+candidates+' errors='+JSON.stringify(r.errors)+' reason='+(error||'ok'));
    }
    function record(r,src,values,at,dt){
        const s=segment(r,at);
        if(!s.sample || !valid(r))return;
        counts[src]++;
        r.rows.push({t:at,stage:s.tag,src,values});
        info([at,s.tag,src,dt,Buffer.from(values).toString('hex')].join(' '));
    }
    function watch(r,iface,field,member,src){
        const take=(v,start)=>{
            if(!r.ready || !valid(r) || !v)return;
            const end=elapsed(r), dt=start==null?0:end-start, t=end-Math.floor(dt/2), value=v[member];
            if(dt && (r.auto?start<r.since:stage(start).i!==stage(end).i))return;
            if(value==null || t-(r.last[src]==null?-100:r.last[src])<80)return;
            r.last[src]=t;
            if(src==='button'){
                counts.button++;
                info(t+' button '+iface.split('.').pop()+' '+String(value).replace(/[^a-z0-9_]/gi,'').slice(0,35));
                return;
            }
            const n=src==='phase' && typeof value==='string'?({
                OFF_SPFLS:1, ON__SPFLS__S__L_R_PHASE_ON:2, ON_SPFLS__S__L_R_PHASE_OFF:3,
                ON_SPFLS__S__L_PHASE_OFF__R_PHASE_ON:5, ON_SPFLS__S__L_PHASE_ON__R_PHASE_OFF:6
            })[value]:value;
            if(Number.isInteger(n) && n>=0 && n<255 && (src!=='phase'||[1,2,3,5,6].includes(n)))
                record(r,src,[n],t,dt);
        };
        Promise.resolve().then(()=>active===r && signals.watch(iface,'1',{[field]:v=>take(v)},log,{
            manualRead:true,fieldEvents:true,latestOnly:true,
            onSubscription:(_,status)=>{ if(active===r)info(field+' '+status); }
        })).then(sub=>{
            if(!sub)return;
            if(active!==r)return sub.shutdown();
            r.subs.push(sub);
            if(sub.error)info(iface+' unavailable');
            if(src==='trailer' && sub.proxy && typeof sub.proxy.getValue==='function'){
                // Read a quiet field only when no recent event has arrived.
                const poll=async()=>{
                    if(!valid(r))return;
                    const start=elapsed(r), prev=r.last.trailer;
                    if(sub.available!==false && (prev==null || start-prev>=185)){
                        try{
                            const value=await sub.proxy.getValue(field,160);
                            if(valid(r) && elapsed(r)-start<=160 && prev===r.last.trailer){
                                r.misses=0;
                                take(value,start);
                            }
                        }catch(e){if(++r.misses>=3)return;}
                    }
                    if(active===r)r.poll=clock.set(poll,175);
                };
                r.poll=clock.set(poll,300);
            }
        }).catch(()=>{if(active===r)info(iface+' unavailable');});
    }
    async function read(r){
        if(!valid(r))return;
        const t=elapsed(r), s=segment(r,t);
        let delay=65;
        if(s.sample){
            const src=s.src || names[r.index++%3], d=targets[src];
            if(r.errors[src]<3){
                const same=()=>segment(r,elapsed(r)).i===s.i && (!r.auto || (o.side()||'neutral')===s.tag);
                const current=()=>valid(r) && elapsed(r)-t<400 && same();
                const accept=u=>u && ((u[0]===0x62 && u[1]===d[1] && u[2]===d[2]) || (u[0]===0x7f && u[1]===0x22));
                let u;
                busy=true;
                try{
                    u=await diag.physical(d[0],0x22,d.slice(1),450,accept,
                        {current,maxRetries:0,callTimeoutMs:550,pendingTimeoutMs:450,hardTimeoutMs:650});
                }catch(e){u=null;}
                finally{busy=false;}
                if(!valid(r))return;
                const end=elapsed(r), dt=end-t, values=decode(src,u);
                // Discard a sample spanning a transition without penalising the ECU.
                if(same()){
                    if(values && dt>=0 && dt<=400){
                        record(r,src,values,t+Math.floor(dt/2),dt);
                        r.errors[src]=0;
                    }else{
                        r.errors[src]++;
                        info(t+' '+src+' missed '+dt+(u && u[0]===0x7f?' nrc='+u[2]:''));
                    }
                }
                delay=Math.max(15,165-dt);
            }
        }
        if(active===r)r.timer=clock.set(()=>read(r).catch(()=>finish(r,'Ошибка чтения')),delay);
    }
    function check(r){
        if(active!==r)return;
        const why=reason();
        if(why)return finish(r,why);
        if(!r.ready && elapsed(r)>3500)return finish(r,'Канал занят');
        if(r.ready && elapsed(r)>=limit(r))return finish(r);
        if(r.ready && r.auto)transition(r);
        const s=segment(r,elapsed(r));
        if(r.ready && s.sample && (s.tag==='left'||s.tag==='right') && o.side()===s.tag)r.confirm[s.tag]++;
        r.guard=clock.set(()=>check(r),100);
    }
    function begin(trigger){
        if(active || busy)return;
        error=reason();
        if(error || lights.held){
            error=error||'Канал занят';
            info('blocked '+(trigger||'manual')+' '+error);
            return;
        }
        counts=empty();done=false;candidates=0;
        const r=active={auto:!!trigger,tag:null,since:0,epoch:0,begin:now(),rows:[],index:0,subs:[],last:{},misses:0,confirm:{left:0,right:0},errors:{bdc:0,fl:0,fr:0}};
        seen=now();
        info('start v3.0.6 '+(trigger?'auto '+trigger:'manual'));
        check(r);
        if(active!==r)return;
        lights.hold('turn-probe',true).then(()=>{
            if(!valid(r) || lights._running || lights._search)return finish(r,'Канал занят');
            r.begin=now();r.ready=true;
            if(r.auto)transition(r);
            watch(r,'de.bmw.infotainment.vehicle.Vehicle2','statusTrailer','statusSynchronizationHazardWarningClockTrailer','trailer');
            watch(r,'de.bmw.body.Light','LampExterior2','controlPhaseFunctionSpecialFlashing','phase');
            if(!armed)for(const iface of BUTTONS)
                watch(r,iface,'operationModeButtons','operationHazardSwitchButton','button');
            return read(r);
        }).catch(()=>finish(r,'Не удалось запустить замер'));
    }
    function trigger(side,gesture){
        if(!armed || !o.enabled() || gesture===lastGesture)return;
        lastGesture=gesture;
        if(active || busy || now()<nextAuto)return;
        clock.clear(pending);
        pending=null;
        const why=reason();
        if(why || lights.held){
            info('blocked '+side+' '+(why||'hold'));
            return;
        }
        // A brief selection or an old event from before P must not start a scan.
        const requested=now();
        pending=clock.set(()=>{
            pending=null;
            if(!active && now()>=nextAuto && now()-requested<1800 && o.enabled() && o.side()===side && o.gesture()===gesture)
                begin(side);
        },side==='both'?0:600);
    }
    function arm(){
        if(armed)return;
        armed=true;
        info('auto armed P zero');
        clock.set(()=>{
            const p=o.parking;
            info('auto preflight zero='+Number(p.freshZero())+' P='+Number(stationary(p))+
                ' diag='+Number(!!diag.available)+' enabled='+Number(o.enabled())+' gate='+(reason()||'ok'));
        },7000);
        // Passive listeners only. A button can wake the recorder, never the light overlay.
        for(const iface of BUTTONS){
            let pressed=false;
            const operationModeButtons=v=>{
                const code=v && v.operationHazardSwitchButton;
                if(code===0 || code==='KEINE_AKTION'){pressed=false;return;}
                if(pressed || (code!==2 && code!=='TASTER_GEDRUECKT'))return;
                pressed=true;
                if(now()-lastButton<400)return;
                lastButton=now();
                if(!active && o.enabled() && now()>=nextAuto)begin('button');
                if(active){
                    counts.button++;
                    info(elapsed(active)+' button '+iface.split('.').pop()+' press');
                }
            };
            Promise.resolve().then(()=>signals.watch(iface,'1',{operationModeButtons},log,{
                manualRead:true,fieldEvents:true,latestOnly:true,
                onSubscription:(_,status)=>info('button '+iface.split('.').pop()+' '+status)
            })).catch(()=>info(iface+' unavailable'));
        }
    }
    const api={
        page:false,arm,trigger,
        open(){api.page=true;if(!done)error='';return o.render();},
        close(){api.leave();return o.render();},
        leave(){api.page=false;if(active && !active.auto)finish(active,'Замер остановлен');},
        stop(){finish(active,'Замер остановлен');return o.render();},
        start(){
            if(!api.page || active || busy)return;
            begin(null);
            return o.render();
        },
        state(){
            seen=now();
            const r=active, s=r && r.ready?segment(r,elapsed(r)):stage(0);
            return {running:!!r,auto:!!(r && r.auto),title:r && !r.ready?'Подготовка':s.title,seconds:Math.max(0,s.seconds),step:s.i+1,
                counts,error:error||(!r && !done && (reason() || (lights.held || busy?'Канал занят':'')))||'',
                done,candidates,ready:!r && !busy && !lights.held && !reason()};
        }
    };
    return api;
}
module.exports={probe,decode,stationary,stage};
