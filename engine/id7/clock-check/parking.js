'use strict';
// Separate from Car.data(): that helper can supply simulated and inferred data.
// Only accept current raw selector and speed notifications. No automatic retries.
const FIELDS = [
    ['de.bmw.infrastructure.VehicleInformation','statusGearboxDrive','statusActualStageDrive'],
    ['de.bmw.infotainment.vehicle.Vehicle2','statusCarSpeed2','speedVehicleCentreOfGravity']
];
const FRESH=800, STABLE=1000;
// DataPowerTrain2 is a 1 Hz subscription on this ID7. Speed and the primary
// selector retain their 800 ms deadline. Never hold P across a conflicting value.
const POWERTRAIN_FRESH=1150;
function time(){
    const t=process.hrtime();
    return t[0]*1000+Math.floor(t[1]/1000000);
}
function monitor(signals, invalid, clock, comfortOnly=false){
    const now=clock||time;
    let group=null, since=null;
    function drop(sub){
        if(sub&&sub.shutdown)Promise.resolve().then(()=>sub.shutdown()).catch(()=>{});
    }
    function stop(){
        const old=group;
        group=null;since=null;
        if(old)old.forEach(r=>drop(r.sub));
    }
    function status(){
        const t=now();
        let until=Infinity;
        const values=(group||[null,null]).map(r=>{
            if(!r||!r.sub||r.sub.error||r.sub.available!==true||r.at===null||t<r.at||t-r.at>(r.limit||FRESH)){
                if(r){r.at=null;r.selector=null;}
                return null;
            }
            until=Math.min(until,r.at+(r.limit||FRESH));
            if (comfortOnly && r.selector) {
                const recent = Object.keys(r.selector).map(k=>r.selector[k]).filter(v=>t>=v.at&&t-v.at<=v.limit);
                if(recent.length)until=Math.min(until,Math.max(...recent.map(v=>v.at+v.limit)));
                return recent.length ? recent.every(v=>v.parked) : null;
            }
            return r.value;
        });
        if(!values.every(x=>x===true))since=null;
        else if(since===null||t<since)since=t;
        return {until,gear:values[0],speed:values[1],ready:since!==null&&t-since>=STABLE};
    }
    function start(){
        stop();
        const g=group=FIELDS.map(()=>({sub:null,value:null,at:null}));
        FIELDS.forEach(async ([iface,field,member],i)=>{
            const r=g[i];
            function receive(v,alt=false){
                if(group!==g)return;
                const t=now();
                if(r.at===null||t<r.at||t-r.at>(r.limit||FRESH))since=null;
                const x=v&&typeof v==='object'?v[member]:undefined;
                r.value=i===0?(x==='P'||x===1?true:['D','R','N',2,3,4].includes(x)?false:null):
                    Number.isInteger(x)&&x>=0&&x<65535?x===0:null;
                if (comfortOnly && i===0) {
                    const stage=v && v.statusGearSelectionDrive;
                    if(!r.selector)r.selector={};
                    r.limit=alt?POWERTRAIN_FRESH:FRESH;
                    const parked=alt?(stage==='P'||stage===3):r.value===true;
                    if(!parked)r.selector={};
                    r.selector[alt?'secondary':'main']={at:t,parked,limit:r.limit};
                }
                r.at=t;
                if(!status().ready)invalid();
            }
            try{
                const handlers={[field]:v=>receive(v)};
                if(comfortOnly && i===0){
                    const cfg=signals.loadConfig(iface).fields;
                    if(cfg.DataPowerTrain2)handlers.DataPowerTrain2=v=>receive(v,true);
                    if(!cfg[field]&&cfg.DataPowerTrain2)delete handlers[field];
                }
                const sub=await signals.watch(iface,'1',handlers,null,comfortOnly?{pollMs:400}:undefined);
                if(group!==g)drop(sub);
                else r.sub=sub;
            }catch(_){if(group===g)invalid();}
        });
    }
    return {start,stop,status};
}
module.exports={FIELDS,monitor,time};
