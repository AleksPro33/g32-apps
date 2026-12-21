'use strict';
// Archive only known scalar measurements. The original lab-drive-v2 format
// and its 15 channel positions are intentionally independent of this archive.
const fs=require('fs'),path=require('path');
const passive=require('./passive'),extra=require('./health-signals');
const groups={engine:'Двигатель',gear:'АКПП',dpf:'Сажевый фильтр',brakes:'Тормоза',battery:'АКБ 12 В',climate:'Климат',seats:'Сиденья'};
const fields=extra.fields.concat(require('./brakes').fields,require('./targets').fields,passive.channels.filter(q=>/^(heat|vent)/.test(q.key))
    .map(q=>Object.assign({},q,{group:'seats',unit:'',min:0,max:3,step:1,labels:['Выкл.','1','2','3']})));
function diagnostic(group,key,label,unit,min,max,labels){
    fields.push({group,key,label,unit,min,max,labels,manual:true});
}
diagnostic('gear','atfEgs','Масло АКПП · EGS','°C',-40,160);
diagnostic('battery','voltage','Питание DDE · OBD','В',5,20);
diagnostic('dpf','soot','Масса сажи','г',0,2000);
diagnostic('dpf','ash','Масса золы','г',0,2000);
diagnostic('dpf','since','С прожига','км',0,10000000);
diagnostic('dpf','average','Средний интервал','км',0,10000000);
diagnostic('dpf','regen','Прожиг','',0,2,['Нет','Запрошен','Идёт']);
const byKey=Object.create(null);
for(const f of fields)byKey[f.key]=f;
const PAGES=128,SIZE=8,MAX=32768,HOUR=3600000,GAP=300000;
function good(f,n){
    return !!f&&Number.isFinite(n)&&n>=f.min&&n<=f.max&&
        (!f.step||Number.isInteger(n/f.step))&&(!f.labels||!!f.labels[n]);
}
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function valid(b,i){
    if(!b||!integer(b.id)||b.id>=1e12||Math.floor(b.id/SIZE)%PAGES!==i||
        !integer(b.at)||b.at>8640000000000000-HOUR||!integer(b.ms)||b.ms>=HOUR||
        !b.values||typeof b.values!=='object'||Array.isArray(b.values))return false;
    const keys=Object.keys(b.values);
    return keys.length>0&&keys.every(k=>{
        // Last value, low, high, last timestamp offset, samples, changes.
        const r=b.values[k];
        return Array.isArray(r)&&r.length===6&&r.slice(0,3).every(n=>good(byKey[k],n))&&
            r[1]<=r[0]&&r[0]<=r[2]&&integer(r[3])&&r[3]<=b.ms&&integer(r[4])&&r[4]>0&&
            integer(r[5])&&r[5]<r[4];
    });
}
function load(dir,i){
    const file=path.join(dir,'lab-health-'+i+'.json');
    let obj;
    try{
        const stat=fs.statSync(file);
        if(!stat.isFile()||stat.size>MAX)throw Error('size');
        obj=JSON.parse(fs.readFileSync(file,'utf8'));
    }catch(e){if(e.code==='ENOENT')return [];throw e;}
    if(!obj||obj.v!==1||!Array.isArray(obj.rows)||!obj.rows.length||obj.rows.length>SIZE||
        !obj.rows.every((b,j)=>valid(b,i)&&b.id%SIZE===j&&b.id===obj.rows[0].id+j))throw Error('format');
    return obj.rows;
}
function create(dir,clock,wall){
    const pages=[],live=Object.create(null),state=Object.create(null);
    let next=0,active=null,last=0,base=0,dirty=false,flushed=0,skipped=0,error='',loaded=false;
    const ready=new Promise(resolve=>{
        function scan(i){
            if(i===PAGES){loaded=true;return resolve();}
            try{
                const rows=pages[i]=load(dir,i);
                if(rows.length)next=Math.max(next,rows[rows.length-1].id+1);
            }catch(_){skipped++;}
            setImmediate(()=>scan(i+1));
        }
        scan(0);
    });
    function flush(){
        if(!dirty)return true;
        const i=Math.floor(active.id/SIZE)%PAGES;
        const file=path.join(dir,'lab-health-'+i+'.json');
        try{
            const data=JSON.stringify({v:1,rows:pages[i]});
            if(Buffer.byteLength(data)>MAX)throw Error();
            fs.writeFileSync(file+'.tmp',data,{mode:384});
            fs.renameSync(file+'.tmp',file);
            try{require('./outbox').changed(dir,'health',i);}catch(_){}
            dirty=false;error='';flushed=clock();return true;
        }catch(_){error='История не сохранена. Проверьте память ГУ.';return false;}
    }
    function clear(){
        for(const f of fields){delete live[f.key];delete state[f.key];}
    }
    function close(){
        clear();
        if(!flush())return false;
        active=null;return true;
    }
    function status(k,code){
        if(!byKey[k])return;
        if(code!=='listening')delete live[k];
        if(!live[k])state[k]=code;
    }
    function put(k,n,t,stamp,measured=t){
        const f=byKey[k];
        if(!good(f,n)){status(k,'invalid');return true;}
        if(!loaded||!integer(stamp)||stamp>8640000000000000-HOUR)return true;
        if(active&&(t<last||t-last>GAP||t-base>=HOUR||Math.abs(stamp-active.at-(t-base))>10000)){
            if(!close())return false;
        }
        if(!active){
            const id=next++,i=Math.floor(id/SIZE)%PAGES;
            if(id%SIZE===0)pages[i]=[];
            active={id,at:stamp,ms:0,values:{}};
            pages[i].push(active);base=t;flushed=t;
        }
        // A shared reply may predate the first passive event of this bucket.
        // Keep the actual sample time, without rolling the recorder clock back.
        if(measured<base){
            const delta=base-measured;
            if(t-measured>=HOUR||active.at<delta)return true;
            for(const key of Object.keys(active.values))active.values[key][3]+=delta;
            active.at-=delta;base=measured;
        }
        last=t;dirty=true;active.ms=Math.floor(t-base);
        const row=active.values[k]||(active.values[k]=[n,n,n,0,0,0]);
        if(live[k]&&row[0]!==n)row[5]++;
        row[0]=n;row[1]=Math.min(row[1],n);row[2]=Math.max(row[2],n);
        row[3]=Math.floor(measured-base);row[4]++;
        live[k]={t:measured,n};state[k]='seen';
        return true;
    }
    function receive(k,n){return !byKey[k]||byKey[k].manual||put(k,n,clock(),wall());}
    function diagnostic(result){
        const t=clock(),stamp=wall();
        // Keep automatic samples in hourly buckets. Preserve observed changes of
        // regeneration state at their actual sample time, even within an hour.
        const regen=result.values.regen;
        const split=active&&(result.auto?
            active.values.regen&&good(byKey.regen,regen)&&active.values.regen[0]!==regen:
            fields.some(f=>f.manual&&active.values[f.key]&&good(f,result.values[f.key==='atfEgs'?'atf':f.key])));
        if(split){
            if(!flush())return false;
            active=null;
        }
        for(const f of fields)if(f.manual){
            if(result.skipped&&result.skipped.includes(f.key))continue;
            const code=result[f.group==='gear'?'egs':f.group==='battery'?'battery':'dde'];
            if(code===undefined)continue;
            const key=f.key==='atfEgs'?'atf':f.key,n=result.values[key];
            if(!good(f,n)){status(f.key,code);continue;}
            const measured=result.measured&&result.measured[key];
            if(measured!==undefined&&(!integer(measured)||measured>t||t-measured>16000||
                live[f.key]&&measured<=live[f.key].t))continue;
            if(!put(f.key,n,t,stamp,measured))return false;
        }
        return flush();
    }
    function tick(t){
        if(active&&(t<last||t-last>GAP))return close();
        return !dirty||(t-flushed<60000&&t-last<10000)||flush();
    }
    function age(){
        const t=clock(),ages={};
        for(const f of fields)if(live[f.key]&&t>=live[f.key].t)ages[f.key]=Math.floor(t-live[f.key].t);
        return ages;
    }
    function snapshot(){
        const rows=[].concat(...pages.filter(Boolean)).sort((a,b)=>b.id-a.id);
        const recent=Object.create(null);
        for(const row of rows)for(const k of Object.keys(row.values))if(!recent[k])recent[k]=row;
        return {rows,age:age(),recent,state,skipped,loaded,error};
    }
    return {ready,receive,status,close,tick,diagnostic,snapshot,age,error:()=>error};
}
module.exports={fields,groups,byKey,create,load,valid,good,PAGES,SIZE,MAX};
