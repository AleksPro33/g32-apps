'use strict';
const fs=require('fs'), path=require('path');
const {order,level,limit}=require('./experiment');
const KEEP=20, MAX=1024*1024;
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const four=x=>Array.isArray(x)&&x.length===4;
function valid(rec) {
    if(!rec || rec.version!==1 || !nonnegative(rec.id) || !['front','rear'].includes(rec.pair) ||
       !['done','stopped','hidden','full','timeout','panic','interrupted'].includes(rec.state) ||
       !nonnegative(rec.elapsed) || !Array.isArray(rec.steps) || rec.steps.length>order.length ||
       (rec.state==='done' && rec.steps.length!==order.length) ||
       !Array.isArray(rec.trace) || rec.trace.length>limit)return false;
    let last=0;
    for(const e of rec.trace) {
        if(!Array.isArray(e)||e.length!==4||!nonnegative(e[0])||e[0]<last||e[0]>rec.elapsed||
            !level(e[1]) || (e[2]===null?e[3]!=='gap':!level(e[2])||!['event','read'].includes(e[3]))) return false;
        last=e[0];
    }
    return rec.steps.every((p,i)=>p && p.side===order[i] && nonnegative(p.first)&&nonnegative(p.last)&&
        p.first<=p.last&&p.last<=rec.trace.length&&nonnegative(p.from)&&nonnegative(p.to)&&
        p.from<=p.to&&p.to<=rec.elapsed&&(!i||rec.steps[i-1].to<=p.from&&rec.steps[i-1].last<=p.first)&&
        (p.side==='-'?p.choice===null:level(p.choice))&&
        four(p.good)&&p.good.every(x=>typeof x==='boolean')&&four(p.base)&&p.base.every(x=>x===null||level(x)));
}
function open(dir) {
    const file=path.join(dir,'g32-lab-v1.json');
    let items=[],locked=false,failed=false;
    try {
        if(fs.statSync(file).size>MAX)throw Error('size');
        const src=JSON.parse(fs.readFileSync(file,'utf8'));
        if(!Array.isArray(src)||src.length>KEEP||!src.every(valid))throw Error('format');
        items=src;
    } catch(e) { if(e.code!=='ENOENT')locked=true; }
    const measured=rec=>rec.trace.some(e=>e[2]!==null);
    function save(rec) {
        if(!valid(rec)||!measured(rec))return false;
        items=[rec].concat(items.filter(x=>x.id!==rec.id)).slice(0,KEEP);
        if(locked)return false;
        try {
            const json=JSON.stringify(items);
            if(Buffer.byteLength(json)>MAX)throw Error('size');
            fs.writeFileSync(file+'.tmp',json,{mode:384});
            fs.renameSync(file+'.tmp',file);
            try{require('./outbox').changed(dir,'experiment');}catch(_){}
            failed=false;
            return true;
        }catch(e){failed=true;return false;}
    }
    return {save,list:()=>items.filter(measured),next:()=>items.length?items[0].id+1:1,
        warning:()=>locked?'Журнал повреждён или недоступен. Новые записи только в памяти.':
            failed?'Не удалось сохранить файл. Запись только в памяти.':''};
}
module.exports={open,valid,KEEP};
