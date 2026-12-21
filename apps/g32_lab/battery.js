'use strict';
// A single physical OBD-II mode 01 enquiry. PID 42 is supply at the DDE,
// not terminal voltage, battery current or a measure of battery health.
const {ReadOnlyDiag}=require('./kit/readonly-diag');
const condition=require('./kit/condition');
const {now}=require('./experiment');
const DDE=0x12, PIDS=[0x00,0x20,0x40,0x42], LIMIT=15000;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function close(h){
    if(h&&h.shutdown)Promise.resolve().then(()=>h.shutdown()).catch(()=>{});
}
function create(ctx,usable,onResult){
    const signals=ctx.signals;
    let active=null;
    function enabled(){
        try{return !!usable()&&!(ctx.settings&&ctx.settings.get&&ctx.settings.get('simulation')==='on');}
        catch(_){return false;}
    }
    function finish(s,battery,voltage){
        if(active!==s)return;
        active=null;
        clearTimeout(s.limit);
        clearInterval(s.guard);
        if(s.link)s.link.cancel();
        s.handles.forEach(close);
        if(battery&&enabled()){
            const result={battery,values:battery==='ok'?{voltage}:{}};
            if(battery==='ok'&&ctx.g32Background===true)result.measured={voltage:now()-(s.age||0)};
            onResult(result);
        }
    }
    function valid(s){
        if(active!==s)return false;
        if(!enabled()){finish(s);return false;}
        const elapsed=Date.now()-s.start;
        if(elapsed<0||elapsed>=LIMIT){finish(s,'timeout');return false;}
        if(s.reading&&!(s.awake&&s.power&&s.link.available)){finish(s,'offline');return false;}
        return true;
    }
    function guarded(s){
        function retain(handle){
            if(active===s)s.handles.push(handle);
            else close(handle);
            return handle;
        }
        return {
            g32Background:ctx.g32Background===true,
            async watch(iface,id,handlers,log){
                if(!valid(s))return null;
                const vehicle=iface===condition.IFACE,flag=vehicle?'awake':'power',wrapped={};
                let blocked=false;
                function unavailable(){blocked=true;s[flag]=false;valid(s);}
                Object.keys(handlers).forEach(key=>{
                    wrapped[key]=v=>{
                        if(active!==s||blocked)return;
                        const n=vehicle?condition.fromValue(v,true):null;
                        s[flag]=vehicle?(n===10||ctx.g32Background!==true&&n===7):condition.powerOn(v)===true;
                        handlers[key](v);
                        valid(s);
                    };
                });
                const sub=retain(await signals.watch(iface,id,wrapped,log,{onService(code){
                    if(code==='offline'||code==='error')unavailable();
                    if(code==='online')blocked=false;
                }}));
                if(!sub||sub.error)unavailable();
                else s[flag+'Ready']=true;
                return sub;
            },
            async proxy(iface,id){
                const p=retain(await signals.proxy(iface,id));
                if(!valid(s))throw Error('closed');
                return p;
            },
            on(p,k,fn,log){return signals.on(p,k,v=>{if(valid(s)&&s.ticket&&s.ticket.sent)fn(v);},log);},
            onAvailable(p,fn){return signals.onAvailable(p,on=>{if(active===s){fn(on);valid(s);}});},
            call(p,name,args){
                const ticket=s.ticket;
                function matches(method,a){
                    return valid(s)&&ticket&&s.ticket===ticket&&!ticket.sent&&method==='sendTasuRequest'&&
                        a.sourceAddress===0xF2&&a.targetAddress===DDE&&a.serviceID===1&&a.subroutineID===0&&
                        a.udsDataLength===1&&a.udsData.length===1&&a.udsData[0]===ticket.pid;
                }
                // Refuse the kit's automatic busy retries and recheck in the native queue.
                if(!matches(name,args))throw Error('blocked');
                return signals.call({callMethod(method,a,timeout){
                    if(!matches(method,a))throw Error('closed');
                    ticket.sent=true;
                    return p.callMethod(method,a,timeout);
                }},name,args,1800);
            }
        };
    }
    async function run(s){
        if(!signals||!signals.hasNative||!signals.hasNative())return finish(s,'offline');
        s.link=new ReadOnlyDiag(guarded(s),ctx.log,{gapMs:60});
        await s.link.init();
        if(!valid(s))return;
        if(!s.link.ready||s.link.error)return finish(s,'offline');
        const started=Date.now();
        while(!(s.awakeReady&&s.powerReady&&s.awake&&s.power&&s.link.available)){
            if(!valid(s))return;
            if(Date.now()-started>=3000)return finish(s,'offline');
            await wait(80);
        }
        s.reading=true;
        for(const pid of PIDS){
            if(!valid(s))return;
            s.ticket={pid,sent:false};
            const u=await s.link.physical(DDE,1,[pid],1200,
                r=>(r[0]===0x41&&r[1]===pid)||(r[0]===0x7f&&r[1]===1));
            s.ticket=null;
            if(!valid(s))return;
            if(!u)return finish(s,'timeout');
            if(u[0]!==0x41||u[1]!==pid||u.length!==(pid===0x42?4:6))return finish(s,'error');
            for(const b of u)if(!Number.isInteger(b)||b<0||b>255)return finish(s,'error');
            if(pid===0x42){
                s.age=u.g32Age;
                const mv=u[2]*256+u[3];
                // Plausibility filter for this 12 V installation, not fault thresholds.
                return mv>=5000&&mv<=20000?finish(s,'ok',mv/1000):finish(s,'error');
            }
            // Maps 00/20: final bit authorises next map. 40: bit 30 advertises PID 42.
            if(!(pid===0x40?u[2]&0x40:u[5]&1))return finish(s,'unknown');
        }
    }
    function start(){
        if(active||!enabled())return false;
        const s=active={start:Date.now(),handles:[]};
        s.limit=setTimeout(()=>finish(s,'timeout'),LIMIT);
        s.guard=setInterval(()=>valid(s),120);
        run(s).catch(e=>finish(s,require('./poll').failure(e)));
        return true;
    }
    return {start,cancel(){if(active)finish(active);},busy:()=>!!active};
}
module.exports={create};
