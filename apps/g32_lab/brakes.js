'use strict';
// A CBS estimate for an axle. It neither measures lining thickness nor
// identifies a sensor fault. Never promote unrecognised data to "OK".
const iface='de.bmw.infotainment.KombiInterface_2',field='cbsDataServiceList';
const labels=Object.freeze(['Без статуса','Срок ТО','Скоро ТО','Зелёный','Оранжевый',
    'Нет в списке','Сверить ось','Просрочено','Сверить CBS']);
const colours=['DEFAULT','RED','YELLOW','GREEN','ORANGE'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function text(s){
    return typeof s==='string'&&s.length<=128?s.replace(/\0+$/,'').trim().toLowerCase():'';
}
function distance(s){
    // Accept only whole, explicitly labelled distances. Preserve the sign
    // of overdue mileage and convert miles to the nearest kilometre.
    const m=/^([+\-−]?) *(\d{1,6}|[1-9]\d{0,2}[ ,]\d{3}) *(км|km|mi|miles?|мил[яиь])$/.exec(
        text(s).replace(/[\u00a0\u202f\u2009]/g,' '));
    if(!m)return null;
    const km=Math.round(Number(m[2].replace(/[ ,]/,''))*(/^[mм]/.test(m[3])?1.609344:1));
    if(km>300000)return null;
    return km&&m[1]&&m[1]!=='+'?-km:km;
}
function identifier(raw){
    if(typeof raw==='string'&&/^(?:\d{1,3}|0x[\da-f]{1,2})$/i.test(raw))raw=Number(raw);
    return Number.isInteger(raw)&&raw>=0&&raw<=255?raw:null;
}
function axle(name){
    if(!/(колод|наклад|\bpads?\b)/.test(name)||/(жидк|диск|fluid|dis[ck])/.test(name))return null;
    const front=/перед|пер\.|\bfront\b/.test(name),rear=/задн|зад\.|сзади|\brear\b/.test(name);
    return front===rear?null:front?2:6;
}
function read(input,id){
    if(!input||typeof input!=='object')return null;
    let list=input;
    if(!Array.isArray(list)){
        if(own(input,field)===own(input,'value'))return null;
        list=own(input,field)?input[field]:input.value;
    }
    if(!Array.isArray(list)||!list.length||list.length>64)return null;
    let found=null;
    for(const entry of list){
        if(!entry||typeof entry!=='object')return null;
        const wrapped=own(entry,'cBSDataServiceListEntry');
        if(wrapped&&own(entry,'cBSIdentifier'))return null;
        const row=wrapped?entry.cBSDataServiceListEntry:entry;
        if(!row||!own(row,'cBSIdentifier'))return null;
        const code=identifier(row.cBSIdentifier);
        if(code===null)return null;
        // Both spellings occur on iDrive. ID 3 is brake fluid.
        const names=['cBSServiceName','cBSServcieName'].filter(k=>own(row,k)).map(k=>text(row[k])).filter(Boolean);
        if(code!==id){
            if(names.some(n=>axle(n)===id))return {status:6,km:null};
            continue;
        }
        if(found||!names.length||!names.every(n=>axle(n)===id))return {status:6,km:null};
        const raw=own(row,'cBSColor')?row.cBSColor:null;
        const colour=Number.isInteger(raw)?raw:colours.indexOf(text(raw).toUpperCase());
        let status=colour>0&&colour<colours.length?colour:0;
        const km=own(row,'cBSServiceWay')?distance(row.cBSServiceWay):null;
        if(km!==null&&km<=0){
            if(status===3)status=8;
            else status=km<0?7:1;
        }
        found={status,km};
    }
    return found||{status:5,km:null};
}
const fields=[];
for(const [id,key,name] of [[2,'brakeFront','Передние'],[6,'brakeRear','Задние']]){
    const base={group:'brakes',iface,field,step:1};
    fields.push(Object.freeze(Object.assign({},base,{key,label:name+' · статус CBS',unit:'',labels,
        min:0,max:labels.length-1,decode:v=>{const r=read(v,id);return r&&r.status;}})));
    fields.push(Object.freeze(Object.assign({},base,{key:key+'Km',label:name+' · до ТО',unit:'км',
        min:-300000,max:300000,decode:v=>{const r=read(v,id);return r&&r.km;}})));
}
module.exports={fields:Object.freeze(fields)};
