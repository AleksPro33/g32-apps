'use strict';
// One finite snapshot. Profiles from apps/dpf/{main,dde-profiles}.js and
// apps/zf8hp/{reader,catalog}.js. No scanning, no write, no simulated fallback.
const {ReadOnlyDiag}=require('./kit/readonly-diag');
const condition=require('./kit/condition');
const B1=require('./kit/gszfb1');
const {now}=require('./experiment');
const DDE=0x12, EGS=0x18, ID=0xF150;
const profile=[
    ['soot',0x44BE,2,0.01525902],['ash',0x44BD,2,0.01525902],
    ['since',0x44BF,4,0.001],['average',0x4B2F,4,0.001],
    ['mode',0x467E,4,1],['request',0x44BB,1,1]
];
function parse(u,did,len){
    // DDE identification may carry a suffix. EGS must match exactly.
    if(!u||u[0]!==0x62||u[1]!==did>>8||u[2]!== (did&255)||u.length!==len+3)return null;
    let n=0;
    for(let i=3;i<u.length;i++){
        if(!Number.isInteger(u[i])||u[i]<0||u[i]>255)return null;
        n=n*256+u[i];
    }
    return n;
}
function close(item){
    if(item&&item.shutdown)Promise.resolve().then(()=>item.shutdown()).catch(()=>{});
}
function trackAverage(state,frame){
    if(!state)return;
    const nrc=frame&&frame[0]===0x7f&&frame[1]===0x22?frame[2]:null;
    if(!nrc||nrc===0x21||nrc===0x78){state.count=0;return;}
    state.count=state.code===nrc?state.count+1:1;
    state.code=nrc;
    if(nrc===0x31||state.count>=3)state.unsupported=true;
}
function create(ctx,usable,onResult){
    const signals=ctx.signals;
    const background=ctx.g32Background===true;
    let current=null;
    const visible=()=>{
        try{return !!usable()&&!(ctx.settings&&ctx.settings.get&&ctx.settings.get('simulation')==='on');}
        catch(_){return false;}
    };
    function finish(s,reason){
        if(current!==s)return;
        current=null;
        clearTimeout(s.timer);
        clearInterval(s.guard);
        if(s.link)s.link.cancel();
        s.handles.forEach(close);
        if(!reason||!visible())return;
        if(reason!=='done'){
            for(const k of ['dde','egs'])if(s.plan[k]!==false&&!s.result[k])s.result[k]=reason;
        }
        onResult(s.result);
    }
    function check(s){
        if(current!==s)return false;
        if(!visible()){finish(s);return false;}
        const age=Date.now()-s.start;
        if(age<0||age>=15000){finish(s,'timeout');return false;}
        if(s.reading&&(!s.awake||!s.power||!s.link.available)){finish(s,'offline');return false;}
        return true;
    }
    // The kit owns pacing and the UDS allowlist. Add an immediate guard for this
    // session, including calls still queued inside signals.nativeTick.
    function guarded(s){
        function retain(handle){
            if(current===s)s.handles.push(handle);
            else close(handle);
            return handle;
        }
        return {
            g32Background:background,
            async watch(iface,instance,handlers,log){
                if(!check(s))return null;
                const vehicle=iface===condition.IFACE,flag=vehicle?'awake':'power',wrapped={};
                let blocked=false;
                function unavailable(){s[flag]=false;check(s);}
                for(const key of Object.keys(handlers)){
                    wrapped[key]=v=>{
                        if(current!==s||blocked)return;
                        const n=vehicle?condition.fromValue(v,true):null;
                        s[flag]=vehicle?(n===10||!background&&n===7):condition.powerOn(v)===true;
                        handlers[key](v);
                        check(s);
                    };
                }
                const sub=retain(await signals.watch(iface,instance,wrapped,log,{
                    onService(code){
                        if(code==='offline'||code==='error'){blocked=true;unavailable();}
                        if(code==='online')blocked=false;
                    }
                }));
                if(!sub||sub.error){blocked=true;unavailable();}
                else s[flag+'Ready']=true;
                return sub;
            },
            async proxy(iface,id){
                const p=retain(await signals.proxy(iface,id));
                if(!check(s))throw Error('closed');
                return p;
            },
            on(p,key,fn,log){return signals.on(p,key,v=>{if(check(s))fn(v);},log);},
            onAvailable(p,fn){return signals.onAvailable(p,on=>{fn(on);check(s);});},
            call(p,name,args){
                const ticket=s.ticket;
                if(!check(s)||!ticket||ticket.used||name!=='sendTasuRequest'||args.serviceID!==0x22||
                    args.targetAddress!==ticket.ecu||args.udsDataLength!==2||
                    args.udsData[0]!==ticket.did>>8||args.udsData[1]!== (ticket.did&255))throw Error('blocked');
                ticket.used=true;
                return signals.call({callMethod(method,params,timeout){
                    if(!check(s)||ticket!==s.ticket)throw Error('closed');
                    return p.callMethod(method,params,timeout);
                }},name,args,1800);
            }
        };
    }
    async function read(s,ecu,did){
        if(!check(s))throw Error('closed');
        s.ticket={ecu,did,used:false};
        const u=await s.link.read(ecu,did,1200);
        if(!check(s))throw Error('closed');
        s.ticket=null;
        return u;
    }
    async function sample(s,ecu){
        const dde=ecu===DDE,u=await read(s,ecu,ID);
        if(!u)return 'timeout';
        const id=parse(dde?u.slice(0,6):u,ID,3);
        if(id===null)return 'error';
        if(!dde && id===parseInt(B1.index,16)){
            if(background||s.plan.compareB1!==true)return 'manual';
            const data=await read(s,EGS,0xDA12);
            if(!check(s))return 'offline';
            const sample=B1.decode('DA12',data);
            // Never put this in result.values, which feeds the recorder and export.
            s.result.b1=sample.ok?{oil:sample.values[0]}:{error:sample.error};
            return 'compare';
        }
        if(id!==(dde?0x0F1FE8:0x0F25D0))return 'unknown';
        const out=s.result.values;
        function put(key,n,frame){
            out[key]=n;
            if(background)s.result.measured[key]=now()-(frame.g32Age||0);
        }
        if(!dde){
            const r=await read(s,ecu,0x6000),raw=parse(r,0x6000,1);
            if(raw===null||raw>200)return r?'error':'timeout';
            put('atf',raw-40,r);
            return 'ok';
        }
        const data={};
        let timedOut=false;
        for(const [name,did,len,factor] of profile){
            if((name==='ash'||name==='average')&&s.plan.slow===false){
                if(!s.result.skipped)s.result.skipped=[];
                s.result.skipped.push(name);
                continue;
            }
            if(name==='average'&&s.plan.average&&s.plan.average.unsupported)continue;
            const frame=await read(s,ecu,did);
            if(name==='average')trackAverage(s.plan.average,frame);
            if(!frame){timedOut=true;break;}
            const raw=parse(frame,did,len);
            if(raw!==null&&raw!==Math.pow(256,len)-1){
                data[name]=raw*factor;
                // Keep completed measurements even if the queue yields midway.
                if(name==='mode'&&(data.mode&2))put('regen',2,frame);
                else if(name==='request'){
                    if(data.mode!==undefined&&!(data.mode&2)&&data.request<=6)put('regen',data.request>=4?1:0,frame);
                }else if(name!=='mode')put(name,data[name],frame);
            }
        }
        const count=Object.keys(out).length;
        return count===(s.plan.slow===false?3:5)?'ok':count?'partial':timedOut?'timeout':'error';
    }
    async function run(s){
        if(!signals||!signals.hasNative||!signals.hasNative())return finish(s,'offline');
        s.link=new ReadOnlyDiag(guarded(s),ctx.log,{gapMs:60});
        await s.link.init();
        if(!check(s))return;
        if(!s.link.ready||s.link.error)return finish(s,'offline');
        const wait=Date.now();
        while(!s.awakeReady||!s.powerReady||!s.awake||!s.power||!s.link.available){
            if(!check(s))return;
            if(Date.now()-wait>=3000)return finish(s,'offline');
            await new Promise(resolve=>setTimeout(resolve,80));
        }
        s.reading=true;
        if(s.plan.dde!==false)s.result.dde=await sample(s,DDE);
        if(s.plan.egs!==false&&check(s))s.result.egs=await sample(s,EGS);
        if(check(s))finish(s,'done');
    }
    function start(plan={}){
        if(current||!visible()||(plan.egs===false&&plan.dde===false))return false;
        const s=current={plan,handles:[],start:Date.now(),result:{values:{}}};
        if(background)s.result.measured={};
        s.timer=setTimeout(()=>finish(s,'timeout'),15000);
        s.guard=setInterval(()=>check(s),120);
        run(s).catch(e=>finish(s,require('./poll').failure(e)));
        return true;
    }
    return {start,cancel(){if(current)finish(current);},busy:()=>!!current};
}
module.exports={create,trackAverage};
