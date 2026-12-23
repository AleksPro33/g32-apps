'use strict';
// These fields describe a switch direction, never an angle or an actuator address.
const channels=['ComfortFunctionIuK','SeatFunction'];
const fields=['statusSeatAdjustmentDRR','statusSeatAdjustmentPSR'];
const members=['operationDRRAdjustmentBackrestAngleDRSR','operationPSRAdjustmentBackrestAnglePSSR'];
const labels=['Нет команды','Вперёд','Назад'];
function direction(side,value){
    const v=value&&typeof value==='object'?value[members[side]]:null;
    const n=Number.isInteger(v)?v:['KEINE_AKTION','LEHNENNEIGUNGSVERSTELLUNG_VOR',
        'LEHNENNEIGUNGSVERSTELLUNG_ZURUECK'].indexOf(v);
    return n>=0&&n<=2?n:null;
}
function create(signals,clock){
    let active=null;
    function close(){
        const old=active;active=null;
        if(old)old.forEach(r=>stop(r.sub));
    }
    function stop(sub){
        if(sub&&sub.shutdown)Promise.resolve().then(()=>sub.shutdown()).catch(()=>{});
    }
    function start(){
        close();
        const group=active=[];
        channels.forEach(async name=>{
            const iface='de.bmw.infotainment.misc.'+name;
            const row={values:[]},handlers={};
            group.push(row);
            try{
                const cfg=signals.loadConfig(iface);
                fields.forEach((f,i)=>{
                    if(!cfg.fields[f])return;
                    handlers[f]=value=>{
                        if(active!==group)return;
                        const n=direction(i,value);
                        row.values[i]=n===null?null:{n,at:clock()};
                    };
                });
                if(!Object.keys(handlers).length)return;
                const sub=await signals.watch(iface,'1',handlers,null,{pollMs:2000});
                if(active!==group)stop(sub);else row.sub=sub;
            }catch(_){/* Optional on ID7. */}
        });
    }
    function view(){
        const t=clock();
        return fields.map((f,i)=>{
            const data=(active||[]).filter(r=>r.sub&&!r.sub.error&&r.sub.available===true)
                .map(r=>r.values[i]).filter(x=>x&&t>=x.at&&t-x.at<2500);
            if(!data.length)return 'Нет данных';
            return data.some(x=>x.n!==data[0].n)?'Расхождение':labels[data[0].n];
        });
    }
    return {start,close,view};
}
module.exports={create,direction};
