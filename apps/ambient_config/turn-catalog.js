'use strict';
// Same local, read-only catalog route as g32_comfort. No candidate is
// subscribed, called or added to the app's manifest by this inspector.
const fs=require('fs');
const PATH='/etc/oap/someip/someip-interfaces.json';
const MAX_BYTES=24*1024*1024, WINDOW=8000;
const light='de.bmw.body.Light';
const known=[
    [light,'StatusFunctionsIndicators'],[light,'StatusFunctionsIndicators2'],
    [light,'Indicators'],['de.bmw.infotainment.vehicle.CDS2','statusIndicate'],
    ['de.bmw.infotainment.vehicle.Vehicle2','statusLightStatus']
];
const own=(o,k)=>o && Object.prototype.hasOwnProperty.call(o,k);
const object=v=>!!v && typeof v==='object' && !Array.isArray(v);
function find(table,name){
    if(Array.isArray(table))return table.find(x=>object(x) && (x.name||x.n)===name);
    return own(table,name)?table[name]:null;
}
function flags(d){
    const yes=x=>object(x)||x===true||(Number.isInteger(x)&&x>0);
    return !object(d)?0:1+(yes(d.getter)?2:0)+(yes(d.notifier)||yes(d.event)?4:0);
}
function profile(signals){
    const cache=new Map();
    return known.map(([iface,field])=>{
        if(!cache.has(iface)){
            let cfg;
            try{cfg=signals.loadConfig(iface);}catch(e){cfg=null;}
            cache.set(iface,cfg && cfg.fields);
        }
        const fields=cache.get(iface);
        return object(fields)||Array.isArray(fields)?flags(find(fields,field)):null;
    });
}
// Only names of schema members are inspected. Keep status of a direction
// separate from lamp timing, generic turn hints and hazard-only hints.
// Skip irrelevant branches before walking their referenced types. A matching
// child can otherwise outrank the unrelated parent (e.g. statusTrailer).
function unrelated(name){
    const s=String(name).replace(/[^a-z]/gi,'');
    return /trailer|defect|gearbox|checkcontrolmessage|CCMessage|lampquantity|navgraph|hazardevent|hazardswitchbutton|mdrive.*hazardwarning/i.test(s);
}
function classify(name){
    if(unrelated(name))return 0;
    const s=String(name).replace(/[^a-z]/gi,'');
    if(/hazard|warnblink/i.test(s))return 4;
    if(/activeFunctionIndicateDirection|controlIndicateDirection|turnSignalDirection|directionIndicator|fahrtrichtungsanzeig/i.test(s))return 1;
    if(/statusIndicateDirection|blink(takt|frequency)|indicatorLamp/i.test(s))return 2;
    return /turnSignal|indicateDirection|blinker|blinken|indicatorStalk|turnIndicator|richtungsblink|functionsIndicators|^statusIndicate$|^indicators$|flasherDirection|directionFlasher/i.test(s)?3:0;
}
function inspect(db){
    if(!object(db)||(!object(db.interfaces)&&!Array.isArray(db.interfaces)))throw Error('catalog');
    const table=db.interfaces,list=Array.isArray(table);
    if(!Object.keys(table).some(k=>object(table[k]) && (!list||typeof (table[k].name||table[k].n)==='string') &&
        ['fields','methods','events','broadcasts'].some(group=>object(table[k][group])||Array.isArray(table[k][group]))))
        throw Error('catalog');
    const codes=known.map(([iface,name])=>{
        const service=find(db.interfaces,iface);
        if(service && service.fields!=null && !object(service.fields) && !Array.isArray(service.fields))throw Error('fields');
        return flags(find(service && service.fields,name));
    });
    const candidates=[], hints=known.map(()=>0);
    const types=Object.create(null), cache=new Map(),seen=new Set();
    let remaining=240000, limited=false;
    const spend=()=>{if(--remaining>=0)return true;limited=true;return false;};
    function each(table,fn){
        if(!table || typeof table!=='object')return;
        const list=Array.isArray(table);
        for(const key of Object.keys(table)){
            if(!spend())return;
            const value=table[key],name=list && value?(value.name||value.n):key;
            if(object(value) && typeof name==='string')fn(name,value);
        }
    }
    if(Array.isArray(db.datatypes))each(db.datatypes,(n,d)=>{types[n]=d;});
    const lookup=Array.isArray(db.datatypes)?types:db.datatypes;
    const hint=name=>{const n=classify(name);return n?{kind:n,member:name}:null;};
    const best=(a,b)=>!a || (b && b.kind<a.kind)?b:a;
    function nested(def,depth,stack){
        if(!object(def)||!spend())return null;
        if(depth>14){limited=true;return null;}
        let hit=null;
        for(const key of ['dataRef','elementDataRef','baseType','extends']){
            const ref=def[key];
            if(typeof ref!=='string'||stack.has(ref)||unrelated(ref))continue;
            let match=hint(ref);
            if(own(lookup,ref)){
                if(cache.has(ref))match=best(match,cache.get(ref));
                else {
                    stack.add(ref);
                    const child=nested(lookup[ref],depth+1,stack);
                    stack.delete(ref);
                    if(depth===0)cache.set(ref,child);
                    match=best(match,child);
                }
            }
            hit=best(hit,match);
        }
        each(def.members || (Array.isArray(def.e)?def.e:null),(name,m)=>{
            const n=m.n||name;
            if(unrelated(n))return;
            hit=best(hit,hint(n));
            hit=best(hit,nested(m.schema||m,depth+1,stack));
        });
        return hit;
    }
    each(db.interfaces,(iface,service)=>{
        for(const group of ['fields','events','broadcasts']){
            each(service[group],(name,def)=>{
                const index=group==='fields'?known.findIndex(k=>k[0]===iface && k[1]===name):-1;
                if(index<0 && (unrelated(iface)||unrelated(name)))return;
                let hit=best(hint(name),nested(def.schema||def,0,new Set()));
                if(!hit)hit=hint(iface.split('.').pop());
                if(!hit)return;
                if(index>=0){hints[index]=hit.kind;return;}
                const key=iface+'.'+name;
                if(seen.has(key))return;
                if(candidates.length>=256){limited=true;return;}
                seen.add(key);
                candidates.push({iface,name,member:hit.member,kind:hit.kind,
                    event:group!=='fields',rights:group==='fields'?flags(def):5});
            });
        }
    });
    candidates.sort((a,b)=>a.kind-b.kind || Number(!!(b.rights&6))-Number(!!(a.rights&6)));
    return {codes,candidates,hints,limited};
}
function start(signals,done,io=fs,clock={set:setTimeout,clear:clearTimeout,now:Date.now}){
    const since=clock.now(),config=profile(signals);
    let live=true,timer;
    function cancel(){live=false;clock.clear(timer);}
    function finish(status,result){
        if(!live)return;
        cancel();
        done(Object.assign({status,config,codes:known.map(()=>null),hints:known.map(()=>0),
            candidates:[],limited:false},result));
    }
    const expired=()=>{
        if(live && clock.now()-since>=WINDOW)finish('timeout');
        return !live;
    };
    const fail=e=>finish(e && ['EACCES','EPERM'].includes(e.code)?'denied':e && e.code==='ENOENT'?'missing':'error');
    timer=clock.set(()=>finish('timeout'),WINDOW);
    try{
        io.stat(PATH,(err,st)=>{
            if(expired())return;
            if(err)return fail(err);
            if(!st.isFile()||st.size<=0)return finish('format');
            if(st.size>MAX_BYTES)return finish('large');
            io.readFile(PATH,'utf8',(err,text)=>{
                if(expired())return;
                if(err)return fail(err);
                if(Buffer.byteLength(text)>MAX_BYTES)return finish('large');
                let result;
                try{result=inspect(JSON.parse(text));}catch(e){return finish('format');}
                if(!expired())finish('ok',result);
            });
        });
    }catch(e){fail(e);}
    return cancel;
}
module.exports={known,flags,profile,inspect,start};
