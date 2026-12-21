'use strict';
// Finite rolling archive. Each slot is independent and can be replaced atomically.
const fs=require('fs'), path=require('path');
const passive=require('./passive'), driving=require('./driving');
const {now}=require('./experiment');
const gaps=require('./gaps');
const HOUR=3600000, SLOTS=72, MAX=128*1024, EVENTS=1400, RETRY_MS=10000;
const index=Object.create(null), channels=passive.channels;
const order=channels.map(q=>q.key).join(',');
channels.forEach((c,i)=>{index[c.key]=i;});
function read(file,max){
    try{
        if(fs.statSync(file).size>max)throw Error('limit');
        const value=JSON.parse(fs.readFileSync(file,'utf8'));
        if(!value||typeof value!=='object'||Array.isArray(value))throw Error('format');
        return value;
    }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function write(file,obj,max){
    const text=JSON.stringify(obj);
    if(Buffer.byteLength(text)>max)throw Error('limit');
    fs.writeFileSync(file+'.tmp',text,{mode:384});
    fs.renameSync(file+'.tmp',file);
}
const number=v=>Number.isSafeInteger(v)&&v>=0;
function summaryOK(m,ms){
    return m && ['distanceKm','movingMs','stoppedMs','assessedMs','maxKmh','meanKmh']
        .every(k=>Number.isFinite(m[k])&&m[k]>=0) &&
        ['hardBrake','hardAccel','stops'].every(k=>number(m[k])) &&
        m.movingMs+m.stoppedMs<=ms && m.assessedMs<=m.movingMs &&
        m.maxKmh<=300 && m.meanKmh<=300.000001 && m.distanceKm<=300*m.movingMs/HOUR+1e-6;
}
function valid(b,i){
    if(!(b && b.version===2 && b.order===order && number(b.id) && b.id%SLOTS===i && number(b.at) &&
        number(b.ms) && b.ms<=HOUR && summaryOK(b.summary,b.ms) && Array.isArray(b.points) && b.points.length<=1801 &&
        b.points.every(p=>Array.isArray(p)&&p.length===2&&number(p[0])&&p[0]<=b.ms&&number(p[1])&&p[1]<=3000) &&
        Array.isArray(b.events) && b.events.length<=EVENTS &&
        b.events.every(x=>Array.isArray(x)&&x.length===4&&number(x[0])&&x[0]<=b.ms&&
            number(x[1])&&channels[x[1]]&&x[1]!==index.speed&&
            (x[2]===null||(number(x[2])&&x[2]<=3))&&number(x[3])&&x[3]<=3) &&
        Array.isArray(b.counts) && b.counts.length===channels.length &&
        b.counts.every(c=>Array.isArray(c)&&c.length===3&&c.every(number))))return false;
    // A real slot starts with a speed sample or a discrete event, never a
    // counter on its own. Version 2 recorded only discrete changes on disk.
    if(!b.points.length&&!b.events.length)return false;
    if(b.counts[index.speed][0]<2 && Object.keys(driving.merge([])).some(k=>b.summary[k]!==0))return false;
    const recorded=channels.map(()=>0), changes=channels.map(()=>0);
    recorded[index.speed]=b.points.length;
    for(const e of b.events){
        recorded[e[1]]++;
        if(e[2]!==null&&e[2]!==e[3])changes[e[1]]++;
    }
    return b.counts.every((c,j)=>c[0]>=recorded[j] && !!c[0]===!!recorded[j] && c[1]===changes[j]) && gaps.valid(b);
}
// One directional hypothesis per lever source. Never combine duplicates from the two variants.
function pairings(events) {
    const pending={}, stats={};
    for(const e of events){
        const k=channels[e[1]].key,v=e[3];
        if(k==='stalk'||k==='stalk2'){
            if(e[2]===null){delete pending[k];continue;}
            if(e[2]===v||!v)continue;
            const row=stats[k]||(stats[k]=[0,0,0]);
            row[0]++;pending[k]=e;
        }
        if(k!=='lamps')continue;
        for(const key of Object.keys(pending)){
            const action=pending[key],wait=e[0]-action[0];
            if(e[2]===null||wait>1500)delete pending[key];
            else if(v&&v!==e[2]){
                if(v===action[3]){stats[key][1]++;stats[key][2]+=wait;}
                delete pending[key];
            }
        }
    }
    return stats;
}
function compact(b){
    return {id:b.id,at:b.at,ms:b.ms,summary:b.summary,counts:b.counts,
        gapInfo:gaps.overview(b),pairs:pairings(b.events),recent:b.events.filter(e=>e[2]!==null&&e[2]!==e[3]).slice(-20),length:b.events.length};
}
function create(bg,clock=now,wall=Date.now,source=passive){
    const filename=i=>path.join(bg.dataDir,'lab-drive-'+i+'.json');
    const config=path.join(bg.dataDir,'lab-mode.json');
    const health=require('./health').create(bg.dataDir,clock,wall);
    let extended=false,hints=null,automatic=false,external=false,collector=null;
    let mode=0, since=0, started=0, running=false, blocked=false, locked=false;
    let active=null,metric=null,base=0,last=0,point=-Infinity,dirty=false,seq=0;
    let lastFlush=0,timer=null,error='',loaded=false,skipped=0,closing=Promise.resolve(),speedAt=null;
    const cache=[], states=Object.create(null), prev=Object.create(null);
    const received=[],sessionCounts=[],sessionChanges=[];
    let pending=[],earlyCodes=[];
    let epoch=0,retrying=false,paused=false,retryAt=0;
    function clear(reset){
        hints=null;
        pending=[];earlyCodes=[];
        speedAt=null;
        if(metric)metric.gap();
        channels.forEach((c,i)=>{
            prev[c.key]=null;states[c.key]='waiting';received[i]=null;
            if(reset){sessionCounts[i]=0;sessionChanges[i]=0;}
        });
        if(reset){epoch++;retrying=false;paused=false;retryAt=0;}
    }
    clear(true);
    function pref(next,t,enabled=false,hold=external){
        try{
            write(config,{mode:next,since:t,health:!!next,automatic:enabled,external:hold},512);
            automatic=enabled;external=hold;
            extended=!!next;
            mode=next;since=t;
            return true;
        }catch(e){error='Режим не сохранён. Проверьте память MGU.';return false;}
    }
    function flush(){
        if(!active||!dirty)return true;
        active.summary=metric.summary();
        const slot=active.id%SLOTS;
        try{
            write(filename(slot),active,MAX);
            try{require('./outbox').changed(bg.dataDir,'drive',slot);}catch(_){}
            cache[slot]=compact(active);
            lastFlush=clock();dirty=false;
            return true;
        }catch(e){
            error='Сбой записи. Проверьте свободное место.';
            return false;
        }
    }
    function stop(keep){
        running=false;
        if(collector)collector.stop();
        if(timer){clearInterval(timer);timer=null;}
        closing=Promise.resolve(rx.stop()).catch(()=>{});
        const saved=health.close(),ok=flush();
        if(ok)active=null;
        if(!keep||!ok||!saved){
            if(!pref(0,0))error='Остановлено. После перезапуска проверьте режим.';
            mode=0;automatic=false;
        }
        clear(true);
        return closing;
    }
    function expired(t){
        const elapsed=wall()-since;
        return mode>0&&(elapsed<0||elapsed>=mode*HOUR||t-started>=mode*HOUR);
    }
    function check(t){
        if(!running)return false;
        if(expired(t)){
            stop(false);return false;
        }
        return true;
    }
    function begin(t){
        base=t;point=-Infinity;lastFlush=t;
        active={version:2,order,id:++seq,at:wall(),ms:0,counts:channels.map(()=>[0,0,0]),events:[],points:[],
            gaps:{rows:[],codes:earlyCodes}};
        earlyCodes=[];pending=[];
        speedAt=null;
        metric=driving.create();
    }
    function receive(key,value){
        const i=index[key],t=clock(),speed=key==='speed';
        if(paused||!check(t))return;
        if(extended&&!health.receive(key,value)){stop(false);return;}
        if(i===undefined)return;
        if(!Number.isFinite(value)||value<0||(speed?value>300:!number(value)||value>3)){
            status(key,'invalid');return;
        }
        if(active&&(t-base<active.ms||t-last>300000||t-base>=HOUR||active.events.length>=EVENTS)){
            if(!flush()){stop(false);return;}
            if(t-base<active.ms||t-last>300000)clear();
            active=null;
        }
        if(!active)begin(t);
        active.ms=t-base;last=t;dirty=true;
        if(pending[i]){
            pending[i][4]=active.ms;
            pending[i]=null;
        }
        sessionCounts[i]++;
        if(prev[key]!==null&&prev[key]!==value&&(!speed||t-received[i]<=3000))sessionChanges[i]++;
        received[i]=t;
        const row=active.counts[i];
        row[0]++;
        states[key]='seen';
        if(speed){
            if(speedAt!==null&&t-speedAt>3000)
                gaps.add(active,i,0,speedAt-base,active.ms,prev[key]<=1&&value<=1);
            speedAt=t;
            metric.sample(t,value);
            if(t-point>=2000){
                active.points.push([active.ms,Math.round(value*10)]);
                point=t;
            }
        }else if(prev[key]!==value||row[0]===1){
            const old=prev[key];
            if(old!==null&&old!==value)row[1]++;
            active.events.push([active.ms,i,old,value]);
        }
        prev[key]=value;
    }
    function status(key,state){
        if(!running||paused)return;
        if(key==='soc12'&&['missing','offline','error','waiting'].includes(state))hints=null;
        if(extended)health.status(key,state);
        if(index[key]===undefined)return;
        if(['offline','missing','error','invalid'].includes(state)){
            if(prev[key]!==null&&active){
                const i=index[key],at=Math.max(active.ms,Math.min(HOUR,clock()-base));
                const good=received[i]===null||received[i]<base?-1:received[i]-base;
                pending[i]=gaps.add(active,i,gaps.reasons.indexOf(state),good,at,false);
                dirty=true;
            }
            prev[key]=null;
            received[index[key]]=null;
            if(key==='speed'&&metric){metric.gap();speedAt=null;}
        }
        if(state!=='listening'||prev[key]===null)states[key]=state;
    }
    const rx=source.create(bg.signals,receive,status,()=>extended?require('./health-signals').createFields(items=>{
        if(recording())hints={at:clock(),items};
    }).concat(
        require('./brakes').fields,require('./targets').createFields(bg.dataDir,bg.signals)):[],(key,code)=>{
        if(paused||!check(clock()))return;
        gaps.codeCount(active?active.gaps.codes:earlyCodes,index[key],code);
        if(active)dirty=true;
    });
    function canRetry(t){
        return running&&!blocked&&!retrying&&t>=retryAt&&!expired(t)&&
            (received.some(at=>at===null||at>t)||t-received[index.speed]>3000);
    }
    function retry(){
        const t=clock();
        if(!check(t)||!canRetry(t))return false;
        if(collector)collector.stop();
        if(!health.close()){stop(false);return false;}
        const ticket=epoch;
        retryAt=t+RETRY_MS;
        retrying=paused=true;
        clear(false);
        // Stop observing before opening another watch on any of the same
        // interfaces. Off, expiry and panic invalidate the queued restart.
        closing=Promise.resolve(rx.stop()).then(()=>{
            if(ticket!==epoch||!check(clock()))return;
            paused=false;
            resume();
            return rx.start();
        }).catch(()=>{
            if(ticket===epoch)channels.forEach(c=>{states[c.key]='error';});
        }).then(()=>{
            if(ticket===epoch)retrying=paused=false;
        });
        return true;
    }
    function tick(){
        const t=clock();
        if(check(t)&&extended&&!health.tick(t)){stop(false);return;}
        if(check(t)&&dirty&&(t-lastFlush>=60000||t-last>=10000)&&!flush())stop(false);
        if(collector&&recording())collector.tick(t);
    }
    function resume(){
        if(!automatic||external||!recording())return;
        if(!collector)collector=require('./background').create(bg,clock,{
            valid:()=>automatic&&!external&&recording(),diagnostic,
            refreshBrakes:visible=>rx.refreshBrakes&&rx.refreshBrakes(visible),
            age:()=>health.age(),
            reset(){if(!health.close())stop(false);}
        });
        collector.start();
    }
    function configure(key){
        if(!recording()||!['automatic','external'].includes(key))return false;
        const enabled=key==='automatic'?!automatic:automatic;
        const hold=key==='external'?!external:external;
        const ok=pref(mode,since,enabled,hold);
        if(!ok){
            // A failed write must never start or resume diagnostic traffic.
            external=true;
            error='Пауза до перезапуска. Не удалось сохранить настройки.';
        }else error='';
        if(collector)collector.stop();
        if(ok)resume();
        return ok;
    }
    function background(){
        return {automatic,external,note:external?'Диагностика на паузе':!automatic?'Фоновая диагностика выключена':
            paused?'Переподключение':collector?collector.note():'Ждём запуск'};
    }
    function run(){
        if(!mode||!loaded||blocked||running||locked)return;
        started=clock();running=true;clear(true);
        if(!check(started))return;
        rx.start();
        resume();
        timer=setInterval(tick,10000);
        if(timer.unref)timer.unref();
    }
    function enable(hours){
        if(!loaded||blocked||locked||running||![-1,24,48].includes(hours))return false;
        if(!health.close()||(active&&!flush()))return false;
        active=null;
        if(!pref(hours,wall()))return false;
        error='';run();return running;
    }
    function off(){return stop(false);}
    function panic(on){
        blocked=!!on;
        if(on&&mode)off();
    }
    try{
        const p=read(config,512);
        if(p){
            if(![0,24,48,-1].includes(p.mode)||!number(p.since))throw Error('mode');
            mode=p.mode;since=p.since;extended=p.health===true;
            external=p.external===true;
            automatic=!!mode&&extended&&p.automatic===true&&typeof p.external==='boolean';
        }
    }catch(e){locked=true;error='Файл режима повреждён. Сбор заблокирован.';}
    if(bg.onPanic)bg.onPanic(panic);
    // Yield to the head unit after each bounded read. Do not retain raw traces in memory.
    const ready=health.ready.then(()=>new Promise(resolve=>{
        function next(i){
            if(i===SLOTS){loaded=true;run();resolve();return;}
            try{
                const b=read(filename(i),MAX);
                if(b!==null){
                    if(!valid(b,i))throw Error('slot');
                    seq=Math.max(seq,b.id);
                    cache[i]=compact(b);
                }
            }catch(e){skipped++;}
            setImmediate(()=>next(i+1));
        }
        next(0);
    }));
    function snapshot(){
        const rows=cache.slice();
        if(active){
            active.summary=metric.summary();
            rows[active.id%SLOTS]=compact(active);
        }
        const all=rows.filter(Boolean).sort((a,b)=>b.id-a.id);
        const counts=channels.map((c,i)=>all.reduce((a,b)=>a.map((n,k)=>n+b.counts[i][k]),[0,0,0]));
        const t=clock(),ageMs=received.map(at=>at===null||at>t?null:t-at);
        return {running,loaded,locked,mode,extended,error:error||health.error(),skipped,states,counts,all,
            ageMs,sessionCounts:sessionCounts.slice(),sessionChanges:sessionChanges.slice(),canRetry:canRetry(t),
            freshSpeed:running&&speedAt!==null&&t>=speedAt&&t-speedAt<=3000,
            remaining:mode>0?Math.max(0,mode*HOUR-wall()+since):null,
            summary:driving.merge(all.map(b=>b.summary))};
    }
    function recording(){return running&&extended&&!paused&&!blocked&&check(clock());}
    function diagnostic(result){
        if(!recording())return false;
        if(health.diagnostic(result))return true;
        stop(false);return false;
    }
    const refreshBrakes=visible=>rx.refreshBrakes&&rx.refreshBrakes(()=>recording()&&!automatic&&!external&&visible());
    const batteryHints=()=>recording()&&hints&&clock()>=hints.at&&clock()-hints.at<=60000?hints.items:null;
    return {ready,enable,off,retry,tick,snapshot,diagnostic,recording,refreshBrakes,batteryHints,health:health.snapshot,
        configure,background,
        running:()=>running,busy:()=>running||!loaded,settled:()=>closing};
}
module.exports={create,channels,SLOTS,pairings,valid,MAX};
