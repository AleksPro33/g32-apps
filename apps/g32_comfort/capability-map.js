'use strict';
// Ordered allowlist, shared by the read-only inspector and the offline QR reader.
// Never copy arbitrary catalog keys, values, names or identifiers into the report.
const { FIELDS }=require('./monitor');
const C=FIELDS[0].iface, M=FIELDS[2].iface;
const S='de.bmw.infotainment.misc.SeatFunction', I='de.bmw.infotainment.misc.ComfortFunctionIuK';
const T='de.bmw.body.seat.SeatTargetAdjustment', CM='de.bmw.infotainment.climate.climatemaster.ClimateMaster';
const P='com.harman.infotainment.systeminfrastructure.seatcommandproxy.seatcommandproxy.SeatCommandProxyCtrl';
const items=FIELDS.map(f=>[f.iface,f.name,'monitor']).concat([
    [S,'statusSeatAdjustmentDR','observe'],[S,'statusSeatAdjustmentPS','observe'],
    [S,'statusSeatAdjustment','observe'],[S,'statusConfigSMFAMode','observe'],
    [I,'statusMemoryModeDR','observe'],[I,'statusMemoryModePS','observe'],
    [I,'statusSeatAdditionalFunctionSeatDR','observe'],[I,'statusSeatAdditionalFunctionSeatPS','observe'],
    [C,'operationStratificationSeatHeating'],[M,'seatMassageFL'],[M,'seatMassageFR'],
    [S,'controlSeatAdjustment'],[T,'getCurrentPosition','method'],
    [CM,'requestSeatClimateSeatHeating','method'],[CM,'requestSeatClimateSeatCooling','method'],
    [P,'seatProxySeatOperationStatus'],[C+'2','operationSeatHeatingSeatClimateDR'],
    [C+'2','operationSeatHeatingSeatClimatePS'],[S,'operationSeatMenuDR'],[S,'operationSeatMenuPS']
]);
const optional=[S,I];
const zones=['Верх спинки','Боковая поддержка','Поясничный упор','Длина подушки'];
// Textual hints in the seat-related descriptions only. These are never
// treated as proof of availability or mapped to undocumented motor codes.
const terms=[/upperbackrest|shoulderadjust|lehnenkopf|schulterverstell/i,
    /bolster|backrestwidth|lateralSupport|lehnenbreit/i,
    /lumbar|lordos/i,/thighsupport|cushionlength|seatdepth|sitztiefe|sitzlaengenverlaengerung/i];
const own=(a,k)=>a&&typeof a==='object'&&Object.prototype.hasOwnProperty.call(a,k);
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
function find(table,name) {
    if(Array.isArray(table))return table.find(x=>object(x)&&x.name===name);
    return own(table,name)?table[name]:null;
}
function rights(d) {
    if(!object(d))return 0;
    let flags=1;
    for(const [key,bit] of [['getter',2],['notifier',4],['setter',8]]){
        if(own(d,key)&&(object(d[key])||d[key]===true||Number.isInteger(d[key])&&d[key]>0))flags|=bit;
    }
    return flags;
}
function profile(signals){
    const map=Object.create(null);
    return items.map(([iface,name,source])=>{
        if(source!=='observe'&&source!=='monitor')return 0;
        if(!own(map,iface)){
            try{map[iface]=signals.loadConfig(iface)||{};}catch(_){map[iface]={};}
        }
        return rights(find(map[iface].fields,name)) & 7;
    });
}
function inspect(db) {
    if(!object(db)||!object(db.interfaces))throw Error('catalog');
    const codes=items.map(([iface,name,type])=>{
        const service=find(db.interfaces,iface);
        if(!service)return 0;
        const method=find(service.methods,name);
        const field=find(service.fields,name);
        return (type==='method'?0:rights(field)) | (object(method)?16:0);
    });
    let hints=0;
    const visited=new Set();
    function hint(name) {
        if(typeof name!=='string'||/rear|backrow|(?:RL|RR|DRR|PSR)$/i.test(name))return;
        const key=name.replace(/[^A-Za-z]/g,'');
        terms.forEach((re,i)=>{if(re.test(key))hints|=1<<i;});
    }
    function visit(ref,depth) {
        if(depth>4||typeof ref!=='string'||visited.has(ref)||visited.size>=350)return;
        visited.add(ref);
        const type=find(db.datatypes,ref);
        if(!object(type))return;
        for(const m of (Array.isArray(type.members)?type.members:[]).slice(0,100)){
            if(object(m)){hint(m.name);visit(m.dataRef,depth+1);}
        }
        for(const k of ['extends','dataRef','elementDataRef','baseType'])visit(type[k],depth+1);
    }
    for(const iface of [S,I,T,M]){
        const svc=find(db.interfaces,iface);
        if(!object(svc))continue;
        for(const group of [svc.fields,svc.methods]){
            if(!group||typeof group!=='object')continue;
            for(const k of Object.keys(group).slice(0,300)){
                const d=group[k],name=Array.isArray(group)?d&&d.name:k;
                if(!object(d)||typeof name!=='string'||/rear|(?:RL|RR|DRR|PSR)$/i.test(name))continue;
                hint(name);
                if(/Seat|Adjust|SMFA/i.test(name))visit(d.dataRef,0);
            }
        }
    }
    return {codes,hints};
}
module.exports={items,optional,zones,profile,inspect};
