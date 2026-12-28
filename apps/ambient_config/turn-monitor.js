'use strict';
// Bounded diagnostics. Keep transport errors separate from actual BMW values.
const fields=['StatusFunctionsIndicators','StatusFunctionsIndicators2','Indicators','statusIndicate'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const {TurnFields}=require('./turn-fields');
function errorText(e){
    const text=e && typeof e==='object' ?
        [e.code,e.errno,e.message||e.reason||e.description||e.name].filter(x=>x!=null).join(' · ') || 'Нет описания ошибки' : String(e);
    return text.replace(/[\x00-\x1f]/g,' ').slice(0,200);
}
function display(v,depth) {
    if(typeof v==='string')return '"'+v.slice(0,100)+'"';
    if(v && typeof v==='object'){
        if(depth)return Array.isArray(v)?'[…]':'{…}';
        const keys=Object.keys(v).slice(0,4);
        return '{'+keys.map(k=>k.slice(0,36)+'='+display(v[k],1)).join(', ').slice(0,140)+'}';
    }
    return String(v);
}
function details(v,key) {
    if(!v || typeof v!=='object')return display(v);
    const names=Object.keys(v);
    if(own(v,key))names.unshift(key);
    return names.slice(0,7).filter((k,i)=>i===names.indexOf(k)).slice(0,6)
        .map(k=>k.slice(0,50)+' = '+display(v[k])).join('   /   ').slice(0,384) || '{}';
}
function serviceState(g){
    if(g.service)return g.service;
    // Older versions of Kit only exposed the result of watch().
    if(g.error)return 'error';
    const available=g.result && g.result.available;
    return available===true?'online':available===false?'offline':'unknown';
}
class TurnMonitor {
    constructor(){
        this.rows=fields.map((field,i)=>({field,i}));
        this.stalks=require('./turn-stalk').fields.map(field=>({field}));
        this.vehicle={field:'statusLightStatus',i:4};
        this.scan=new TurnFields();
        this.clear();
    }
    clear(){
        this.scan.reset();
        this.generation=(this.generation||0)+1;
        for(const row of this.rows.concat(this.vehicle,this.stalks)){
            row.count=0; row.last=row.left=row.right=row.both=row.other=null;
            row.firstEvent=null;
            row.events=row.reads=0;
            row.retry=0;
            row.readError=row.sample=null;
            row.history=[];
            row.arrivals=[];
        }
    }
    watch(signals,log,iface,handlers,serviceChanged) {
        const rows=this.rows.concat(this.stalks).filter(r=>own(handlers,r.field));
        const group={iface,signals,waiting:true};
        rows.forEach(r=>{r.group=group;r.subscription='unknown';r.failed=null;});
        const onSubscription=(field,state,e)=>{
            const r=rows.find(row=>row.field===field);
            if(!r || r.group!==group)return;
            r.subscription=state;
            r.failed=state==='failed'?errorText(e==null?'Ошибка подписки':e):null;
        };
        const logger={warn:message=>{
            for(const r of rows){
                const prefix='subscribe '+iface+'.'+r.field+':';
                if(!r.failed && String(message).indexOf(prefix)===0)onSubscription(r.field,'failed',message.slice(prefix.length).trim());
            }
            log.warn(message);
        }};
        const failed=e=>{
            group.waiting=false;group.error=errorText(e);
            group.service='error';
            if(serviceChanged)serviceChanged('error');
            rows.forEach(r=>{if(r.subscription==='unknown')onSubscription(r.field,'skipped');});
            log.warn('turn '+iface+': '+e);
        };
        try {
            const options={manualRead:true,fieldEvents:true,onSubscription,
                onService(state,e){
                    group.service=state;
                    group.serviceError=state==='error' && e!=null?errorText(e):null;
                    if(serviceChanged)serviceChanged(state);
                },
                onSubscribeError(field,e){onSubscription(field,'failed',e);}
            };
            return Promise.resolve(signals.watch(iface,'1',handlers,logger,options)).then(result=>{
                group.waiting=false;
                group.result=result;
                if(result && result.error)failed(result.error);
            },failed);
        }catch(e){failed(e);}
    }
    // The configuration belongs to this application on the installed unit.
    config(g) {
        if(g.checked)return;
        g.checked=true;
        if(!g.signals || typeof g.signals.loadConfig!=='function')return;
        try {
            const cfg=g.signals.loadConfig(g.iface);
            if(cfg && cfg.fields && !Array.isArray(cfg.fields)){
                g.fields=cfg.fields;
                this.scan.describe(g.iface.split('.').pop(),g.fields);
            }
        }catch(e){g.noConfig=errorText(e);}
    }
    definition(row){
        const g=row.group;
        if(!g)return null;
        this.config(g);
        return g.fields && g.fields[row.field];
    }
    stalkValue(i,signal){
        const r=this.stalks[i];
        r.events++;
        if(!signal){r.other=true;return;}
        if(signal.side)r[signal.side]=true;
    }
    vehicleValue(value,now,read){
        const r=this.vehicle;
        if(!read){
            r.serial=(r.serial||0)+1;r.events++;
            if(!r.firstEvent)r.firstEvent={time:now,code:display(value),key:r.field,side:null,reason:'unknown'};
        }
        r.sample=this.scan.observe(4,value,now)||'Нет полей поворотника в ответе';
    }
    record(i,v,key,value,side,reason,time,read){
        const row=this.rows[i];
        this.scan.observe(i,v,time);
        if(!read)row.serial=(row.serial||0)+1;
        const event={time,side,reason,key,read:!!read,code:display(value),raw:details(v,key)};
        // The four-change list remains readable. Keep identical notifications
        // and samples as well, bounded per field, in memory only.
        row.arrivals.push(event);
        if(row.arrivals.length>192)row.arrivals.shift();
        row.count++;
        if(!read){
            row.events++;
            if(!row.firstEvent)row.firstEvent={time,code:event.code,key,side,reason};
        }
        if(!row.last || row.last.raw!==event.raw || row.last.reason!==reason){
            row.history.unshift(event);
            row.history.length=Math.min(4,row.history.length);
        }
        row.last=event;
        if(side)row[side]=event;
        else if(reason!=='off')row.other=event;
    }
    status(row){
        const g=row.group;
        if(!g)return 'pending';
        this.config(g);
        const service=serviceState(g);
        if(service==='error' && !row.count && !g.noConfig)return 'error';
        if(service==='offline' && !g.noConfig)return row.failed?'failed':'offline';
        if(row.events)return 'data';
        if(row.readError)return 'readError';
        if(row.reads)return 'read';
        if(row.failed)return 'failed';
        if(!row.count && g.noConfig)return 'config';
        if(!row.count && g.fields && !own(g.fields,row.field))return 'missing';
        if(row.subscription==='pending')return 'pending';
        if(row.subscription==='ok')return 'waiting';
        const def=g.fields && g.fields[row.field];
        if(!row.count && def && !def.notifier && !def.event && !def.getter)return 'notifier';
        if(g.error)return 'error';
        if(row.count)return 'data';
        return g.waiting?'pending':'waiting';
    }
    access(r){
        const f=this.definition(r), g=r.group||{};
        const service=serviceState(g);
        return {getter:!!(f&&f.getter),notifier:!!(f&&(f.notifier || f.event)),service,
            available:service==='online'?true:service==='offline'?false:undefined,
            subscription:r.failed?'failed':r.subscription||'unknown',
            firstEvent:r.firstEvent && Object.assign({},r.firstEvent),
            error:r.failed||g.serviceError||g.error||g.noConfig||null,failed:!!r.failed,readError:r.readError,
            sample:r.sample,reads:r.reads,events:r.events};
    }
    snapshot(sync){
        const now=sync.clock.now();
        const c=sync.control, lights=c.lights;
        const rows=this.rows.map(r=>({
            field:r.field,i:r.i,status:this.status(r),count:r.count,access:this.access(r),
            last:r.last,left:r.left,right:r.right,both:r.both,other:r.other,history:r.history.slice()
        }));
        const stalks=this.stalks.map((r,i)=>({field:r.field,subscription:r.subscription||'unknown',
            events:r.events,left:!!r.left,right:!!r.right,invalid:!!r.other,active:sync.stalkIndex===i}));
        return {now,rows,stalks,vehicle:this.access(this.vehicle),fields:this.scan.snapshot(),side:sync.side,away:!!c._away,enabled:sync.settings.get('turnGlow')===true || (sync.side==='both' && sync.settings.get('hazardRed')===true),
            held:!!(lights && lights.held),blind:!!(lights && lights.blind)};
    }
}
module.exports={TurnMonitor,errorText,display};
