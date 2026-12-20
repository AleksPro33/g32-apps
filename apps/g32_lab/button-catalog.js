'use strict';
// Catalogue metadata only. A setter in a description does not grant access.
const {rights}=require('./catalog');
const groups=['Клавиши','58g и яркость','Каналы цвета','Климат и дисплей'];
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const safe=s=>typeof s==='string' && s.length<=512 && /^[a-zA-Z0-9_.$:/-]+$/.test(s);
const mask=(1<<groups.length)-1;
function match(name){
    const s=name.toLowerCase().replace(/[^a-z0-9]/g,'');
    const key=/button|keypad|keyboard|switch|pushkey|keylight|keyillum|tast(en|e)|schalter|locator|suchbeleucht|hardkey|knob|bedienfeld/.test(s);
    const climate=/climat|aircond|ihka|hvac|klima|climcontrol/.test(s);
    const dim=/58g|dimmer|dimming|brightness|helligkeit|dimmwert/.test(s);
    const colour=/colou?r|rgb|farbe|huevalue|hueinterior/.test(s)||/\.(red|green|blue|rot|gruen|blau|white|orange)$/i.test(name);
    const light=/backlit|backlight|illumin|beleucht|ambientlight|interiorlight|switchlight|buttonlight|keylight|lightbutton|lightswitchpanel|lighting/.test(s);
    const mode=/daynight|nightday|nightmode|daymode|displaymode|farbumschlag|tagnacht|nightdisplay/.test(s);
    const other=/exteriorlight|headlamp|headlight|highbeam|lowbeam|foglight|turnindicator|hazard|navigation|wallpaper|camera|video|mapcolour|streetlight|trafficlight/.test(s);
    if(other&&!/58g|backlight|locator|illumin|beleucht/.test(s))return 0;
    return (key&&(dim||light||colour||mode)?1:0) |
        (dim?2:0) |
        (colour&&(key||climate||light||/rgb|lightcolou?r|colou?rlight/.test(s))?4:0) |
        (climate&&(mode||colour||light||dim)?8:0);
}
function inspect(db){
    if(!object(db)||!db.interfaces||typeof db.interfaces!=='object')return {state:'format'};
    let budget=180000, limited=false, services=0, scanned=0;
    const types=object(db.datatypes)?db.datatypes:{};
    const rows=[], counts=groups.map(()=>0);
    function each(table,fn){
        if(!table||typeof table!=='object')return;
        for(const k of Object.keys(table)){
            if(--budget<0){limited=true;break;}
            const entry=table[k];
            if(!object(entry))continue;
            const name=Array.isArray(table)?entry.name||entry.n:k;
            if(safe(name))fn(name,entry);
        }
    }
    function check(iface,name,field,kind){
        scanned++;
        const scope=iface.split('.').slice(-2).join('.')+'.'+name;
        const hits=[], values=[];
        let bits=match(scope), local=256;
        const add=(a,x)=>{if(!a.includes(x)&&a.length<6)a.push(x);};
        function walk(node,path,seen){
            if(!node||--budget<0||--local<0||seen.length>8){limited=true;return;}
            const ref=node.dataRef||node.typeRef||node.elementDataRef;
            const type=safe(ref)&&own(types,ref)?types[ref]:node;
            if(!object(type)||seen.includes(type))return;
            const trace=seen.concat(type);
            if(safe(ref)){
                const found=match(path+'.'+ref.split('.').pop());
                if(found){bits|=found;add(hits,ref.split('.').pop());}
            }
            if(type.type==='enum'&&object(type.items)){
                for(const k of Object.keys(type.items)){
                    if(--budget<0||--local<0){limited=true;break;}
                    const v=type.items[k];
                    if(!safe(k))continue;
                    const found=match(path+'.'+k);
                    if(found){
                        bits|=found;
                        add(values,k+(Number.isInteger(v)?'='+v:''));
                    }
                }
            }
            for(const table of [type.members,type.inArgs,type.outArgs,type.input,type.output,type.arguments,type.inParameters,type.outParameters,type.in,type.out]){
                each(table,(key,child)=>{
                    const next=path+'.'+key, found=match(next);
                    if(found){bits|=found;add(hits,key);}
                    walk(child,next,trace);
                });
            }
            for(const link of [type.extends,type.elementDataRef,type.baseType,type!==node&&type.dataRef]){
                if(safe(link))walk({dataRef:link},path,trace);
            }
        }
        walk(field,scope,[]);
        if(!bits)return;
        const flags=rights(field);
        const write=object(field.setter)||field.setter===true||(Number.isInteger(field.setter)&&field.setter>0);
        const access=kind==='method'?'M':kind==='event'?'E':((flags&1?'R':'')+(flags&2?'E':'')+(write?'W':'')||'-');
        const type=[field.dataRef,field.type,field.typeRef].find(safe)||'';
        const row={iface,name,kind,access,type,bits:bits&mask,hits,values};
        groups.forEach((g,i)=>{if(bits&(1<<i))counts[i]++;});
        if(rows.length<256)rows.push(row);else limited=true;
    }
    each(db.interfaces,(iface,service)=>{
        services++;
        for(const k of ['fields','methods','broadcasts','events']){
            each(service[k],(name,entry)=>check(iface,name,entry,k==='fields'?'field':k==='methods'?'method':'event'));
        }
    });
    if(!services)return {state:'format'};
    const rank=r=>((r.bits&1)?8:0)+(/58g/i.test([r.name,r.type].concat(r.hits).join(' '))?4:0)+((r.bits&8)?2:0)+(r.bits&4?1:0);
    rows.sort((a,b)=>rank(b)-rank(a));
    return {state:'ok',services,scanned,counts,rows,limited};
}
module.exports={inspect,groups,match};
