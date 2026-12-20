'use strict';
// Separate from Car.data(): that helper can supply simulated and inferred data.
// Only accept current raw selector and speed notifications. No automatic retries.
const FIELDS = [
    ['de.bmw.infrastructure.VehicleInformation','statusGearboxDrive','statusActualStageDrive'],
    ['de.bmw.infotainment.vehicle.Vehicle2','statusCarSpeed2','speedVehicleCentreOfGravity']
];
const FRESH=800, STABLE=1000;
function time(){
    const t=process.hrtime();
    return t[0]*1000+Math.floor(t[1]/1000000);
}
function monitor(signals, invalid, clock){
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
        const values=(group||[null,null]).map(r=>{
            if(!r||!r.sub||r.sub.error||r.sub.available!==true||r.at===null||t<r.at||t-r.at>FRESH){
                if(r)r.at=null;
                return null;
            }
            return r.value;
        });
        if(!values.every(x=>x===true))since=null;
        else if(since===null||t<since)since=t;
        return {gear:values[0],speed:values[1],ready:since!==null&&t-since>=STABLE};
    }
    function start(){
        stop();
        const g=group=FIELDS.map(()=>({sub:null,value:null,at:null}));
        FIELDS.forEach(async ([iface,field,member],i)=>{
            const r=g[i];
            function receive(v){
                if(group!==g)return;
                const t=now();
                if(r.at===null||t<r.at||t-r.at>FRESH)since=null;
                const x=v&&typeof v==='object'?v[member]:undefined;
                r.value=i===0?(x==='P'||x===1?true:['D','R','N',2,3,4].includes(x)?false:null):
                    Number.isInteger(x)&&x>=0&&x<65535?x===0:null;
                r.at=t;
                if(!status().ready)invalid();
            }
            try{
                const sub=await signals.watch(iface,'1',{[field]:receive});
                if(group!==g)drop(sub);
                else r.sub=sub;
            }catch(_){if(group===g)invalid();}
        });
    }
    return {start,stop,status};
}
module.exports={FIELDS,monitor,time};
