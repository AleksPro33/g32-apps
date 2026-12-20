'use strict';
// A bounded, in-memory observer of the four existing callbacks. No polling,
// persistent log, vehicle commands or independent interpretation of direction.
const fields=['StatusFunctionsIndicators','StatusFunctionsIndicators2','Indicators','statusIndicate'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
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
class TurnMonitor {
    constructor(){
        this.rows=fields.map((field,i)=>({field,i}));
        this.clear();
    }
    clear(){
        for(const row of this.rows){
            row.count=0; row.last=row.left=row.right=row.both=row.other=null;
            row.history=[];
        }
    }
    watch(signals,log,iface,handlers) {
        const rows=this.rows.filter(r=>own(handlers,r.field));
        const group={iface,signals,waiting:true};
        rows.forEach(r=>{r.group=group;});
        const logger={warn:message=>{
            for(const r of rows){
                if(String(message).indexOf('subscribe '+iface+'.'+r.field+':')===0)r.failed=true;
            }
            log.warn(message);
        }};
        const failed=e=>{
            group.waiting=false;group.error=true;
            log.warn('turn '+iface+': '+e);
        };
        try {
            return Promise.resolve(signals.watch(iface,'1',handlers,logger)).then(result=>{
                group.waiting=false;
                group.result=result;
                if(result && result.error)failed(result.error);
            },failed);
        }catch(e){failed(e);}
    }
    // Read the packaged interface definitions only when the page is opened.
    config(g) {
        if(g.checked)return;
        g.checked=true;
        if(!g.signals || typeof g.signals.loadConfig!=='function')return;
        try {
            const cfg=g.signals.loadConfig(g.iface);
            if(cfg && cfg.fields && !Array.isArray(cfg.fields))g.fields=cfg.fields;
        }catch(e){g.noConfig=true;}
    }
    record(i,v,key,value,side,reason,time){
        const row=this.rows[i];
        const event={time,side,reason,code:display(value),raw:details(v,key)};
        row.count++;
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
        if(row.failed)return 'failed';
        if(!row.count && g.noConfig)return 'config';
        if(!row.count && g.fields && !own(g.fields,row.field))return 'missing';
        if(!row.count && g.fields && g.fields[row.field] && !own(g.fields[row.field],'notifier'))return 'notifier';
        if(g.error)return 'error';
        if(g.result && g.result.available===false)return 'offline';
        if(row.count)return 'data';
        return g.waiting?'pending':'waiting';
    }
    snapshot(sync){
        const now=sync.clock.now();
        const c=sync.control, lights=c.lights;
        const rows=this.rows.map(r=>({
            field:r.field,i:r.i,status:this.status(r),count:r.count,
            last:r.last,left:r.left,right:r.right,both:r.both,other:r.other,history:r.history.slice()
        }));
        return {now,rows,side:sync.side,away:!!c._away,enabled:sync.settings.get('turnGlow')===true,
            held:!!(lights && lights.held),blind:!!(lights && lights.blind)};
    }
}
module.exports={TurnMonitor};
