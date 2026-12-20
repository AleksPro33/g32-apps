'use strict';
const fs=require('fs');
const {items,optional,inspect,profile}=require('./capability-map');
const {time}=require('./parking');
const {AXES}=require('./comfort-probe');
const PATH='/etc/oap/someip/someip-interfaces.json';
const LIMIT=24*1024*1024, WINDOW=8000;
const reason=e=>e&&['EACCES','EPERM'].includes(e.code)?'denied':e&&e.code==='ENOENT'?'missing':'error';

// Fixed local file only. Read asynchronously and check the size before parsing.
// Discard everything except the small allowlisted result.
function catalog(done,alive,io=fs,parse=inspect) {
    io.stat(PATH,(err,st)=>{
        if(!alive())return;
        if(err)return done(reason(err));
        if(!st.isFile()||st.size<=0)return done('format');
        if(st.size>LIMIT)return done('large');
        io.readFile(PATH,'utf8',(err,text)=>{
            if(!alive())return;
            if(err)return done(reason(err));
            if(Buffer.byteLength(text)>LIMIT)return done('large');
            let view;
            try{view=parse(JSON.parse(text));}catch(_){return done('format');}
            done('ok',view);
        });
    });
}
function snapshot(s) {
    if(s.state!=='snapshot')return {state:s.state};
    return {state:s.state,wheel:!!s.wheel,exitInfo:!!s.exitInfo,
        sides:s.sides.map(side=>{
            let axes=0,counts=0;
            if(side.state==='ok')AXES.forEach((code,i)=>{
                if(Object.prototype.hasOwnProperty.call(side.drives,code)){
                    axes|=1<<i;
                    if(Number.isInteger(side.drives[code]))counts|=1<<i;
                }
            });
            return {state:side.state,axes,counts};
        })};
}
function received(value,depth) {
    if(typeof value==='string')return value.length>0;
    if(typeof value==='boolean'||Number.isFinite(value))return true;
    if(!value||typeof value!=='object'||depth>3)return false;
    return Object.keys(value).slice(0,8).some(k=>received(value[k],depth+1));
}
function create(signals,monitor,probe,changed,clock=time,read=catalog) {
    let job=null, report=null, timer=null;
    const shutdown=sub=>{
        if(sub&&sub.shutdown)Promise.resolve().then(()=>sub.shutdown()).catch(()=>{});
    };
    function release(){
        const old=job;
        job=null;
        if(!old)return;
        clearTimeout(timer);
        monitor.observe(null);
        old.subs.forEach(shutdown);
        if(old.ownProbe&&probe.snapshot().state==='reading')probe.clear();
    }
    function clear(){release();report=null;}
    function finish(j) {
        if(j!==job)return;
        if(j.data.catalog==='pending')j.data.catalog='timeout';
        if(j.ownProbe){
            const s=probe.snapshot();
            j.data.comfort=s.state==='reading'?{state:'timeout'}:snapshot(s);
        }
        j.data.check=require('./capability-report').check(monitor.snapshot(),j.evidence);
        report=j.data;
        release();
        changed();
    }
    function current(j){
        if(job!==j)return false;
        const t=clock();
        if(t<j.start){clear();changed();return false;}
        if(t-j.start>=WINDOW){finish(j);return false;}
        return true;
    }
    async function listen(j,iface){
        const handlers={};
        items.forEach(([service,name,type],i)=>{
            if(service===iface&&type==='observe'&&(j.data.config[i]&6))
                handlers[name]=value=>{
                    if(current(j)&&received(value,0))j.data.seen[i]=1;
                };
        });
        if(!Object.keys(handlers).length)return;
        try{
            const sub=await signals.watch(iface,'1',handlers);
            if(!current(j))return shutdown(sub);
            j.subs.push(sub);
        }catch(_){/* A missing optional service never implies missing equipment. */}
    }
    function start(evidence){
        if(job)return false;
        report=null;
        const data={catalog:'pending',codes:items.map(()=>0),config:profile(signals),
            seen:items.map(()=>0),hints:0,comfort:{state:'idle'}};
        const j=job={data,subs:[],start:clock(),ownProbe:false,evidence};
        timer=setTimeout(()=>{if(job===j&&clock()<j.start){clear();changed();}else finish(j);},WINDOW);
        monitor.observe((name,d)=>{
            if(!current(j))return;
            const i=items.findIndex(v=>v[1]===name&&v[2]==='monitor');
            if(i>=0)data.seen[i]=Math.max(data.seen[i],d.known||d.reportedStrength?2:1);
        });
        // Use the same one-shot local read and cooldown as the adjustment page.
        j.ownProbe=probe.start();
        if(!j.ownProbe){
            data.comfort=snapshot(probe.snapshot());
            data.cached=true;
        }
        optional.forEach(iface=>listen(j,iface));
        try{
            read((state,meta)=>{
                if(!current(j))return;
                data.catalog=state;
                if(state==='ok'){data.codes=meta.codes;data.hints=meta.hints;}
            },()=>current(j));
        }catch(_){data.catalog='error';}
        return true;
    }
    function view(){
        if(job&&current(job))return {state:'running',seconds:Math.ceil((WINDOW-(clock()-job.start))/1000)};
        return report?{state:'ready',report}:{state:'idle'};
    }
    return {start,clear,view,running:()=>!!job};
}
module.exports={create,catalog,WINDOW};
