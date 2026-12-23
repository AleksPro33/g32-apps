'use strict';
// A separate read-only process: native signal setup must not block motor STOP.
// Use only the VehicleInformation profile and selectors supported by the
// existing vehicle metadata reader. No folder scanning or fallback to RPM.
const fs=require('fs');
const profile='/var/opt/public/oap/oap_12203/someipInterfaces/de_bmw_infrastructure_VehicleInformation.json';
const keys={statusGearboxDrive:['statusActualStageDrive',1],DataPowerTrain2:['statusGearSelectionDrive',3]};
function fields(cfg){
    if(cfg.serviceId!==5430||!cfg.fields)throw Error('profile');
    const found={};
    for(const k of Object.keys(keys)){
        const f=cfg.fields[k],members=f&&f.schema&&f.schema.e;
        const [name,p]=keys[k];
        if(!Array.isArray(members)||!members.some(m=>m.n===name&&m.t==='Enum'&&m.e&&m.e.P===p))continue;
        found[k]=f;
    }
    if(!Object.keys(found).length)throw Error('gear');
    return Object.assign({},cfg,{methods:{},events:{},fields:found});
}
function tracker(send,now){
    const records={};
    function reply(){
        const t=now(),recent=Object.keys(records).map(k=>records[k]).filter(r=>r.at<=t&&t-r.at<=r.limit);
        send(recent.length>0&&recent.every(r=>r.p),t);
    }
    function take(k,value,at){
        const [name,p]=keys[k],v=value&&value[name];
        const parked=v==='P'||v===p;
        if(!parked)Object.keys(records).forEach(key=>{delete records[key];});
        // Only this secondary selector publishes once per second on ID7.
        records[k]={at,p:parked,limit:k==='DataPowerTrain2'?1150:800};
        reply();
    }
    return {take,reply};
}
async function run(){
    const info=fs.lstatSync(profile);
    if(!info.isFile()||info.size>2097152)throw Error('profile');
    const cfg=fields(JSON.parse(fs.readFileSync(profile,'utf8')));
    const proxy=await require('/usr/lib/someip.node').buildProxy(cfg,'1');
    await proxy.init();
    const t=tracker((ok,at)=>process.stdout.write((ok?'P ':'- ')+at+'\n'),Date.now);
    let active=0;
    for(const k of Object.keys(cfg.fields)){
        let version=0,pending=false;
        try{
            const ok=await proxy.subscribe({name:k,onReceive:v=>{version++;t.take(k,v,Date.now());}});
            if(ok!==false)active++;
        }catch(_){/* Getter may still be available. */}
        if(!cfg.fields[k].getter)continue;
        active++;
        async function poll(){
            if(pending)return;
            pending=true;
            const stamp=version,at=Date.now();
            try{
                const value=await proxy.getValue(k,600);
                if(version===stamp&&Date.now()-at<=500)t.take(k,value,at);
            }catch(_){/* Expire the last sample. */}
            pending=false;
        }
        setInterval(poll,350);poll();
    }
    if(!active)throw Error('no selector');
    setInterval(t.reply,200);
}
module.exports={fields,tracker};
if(require.main===module)setImmediate(()=>run().catch(()=>process.exit(1)));
