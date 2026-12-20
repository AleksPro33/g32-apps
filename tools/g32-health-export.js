'use strict';
// Offline export from one or more local copies. No modification of a source
// folder. Prefer the most complete checkpoint of an interval on overlap.
const fs=require('fs');
const {byKey,groups,load,PAGES}=require('../apps/g32_lab/health');
const inspections=require('../apps/g32_lab/inspection');
function report(dirs){
    const records=new Map(),manual=new Map();
    let damaged=0;
    for(const dir of dirs){
        if(!fs.statSync(dir).isDirectory())throw Error('Нужна папка с копией данных Lab');
        try{
            for(const r of inspections.load(dir))manual.set(JSON.stringify(r),r);
        }catch(_){damaged++;}
        for(let i=0;i<PAGES;i++){
            let rows;
            try{rows=load(dir,i);}catch(_){damaged++;continue;}
            for(const b of rows){
                const id=b.at+'-'+b.id;
                const prev=records.get(id);
                const count=r=>Object.keys(r.values).reduce((a,k)=>a+r.values[k][4],0);
                if(!prev||prev.ms<b.ms||prev.ms===b.ms&&count(prev)<=count(b))records.set(id,b);
            }
        }
    }
    const header=['Начало UTC','Интервал','Ответ UTC','Раздел','Показатель','Единица','Последнее','Мин','Макс','Ответов','Изменений','Источник','Ключ'];
    const lines=[header.join('\t')];
    const stamp=t=>new Date(t).toISOString();
    const num=n=>String(+n.toFixed(5)).replace('.',',');
    for(const b of Array.from(records.values()).sort((a,b)=>a.at-b.at||a.id-b.id)){
        for(const k of Object.keys(b.values)){
            const f=byKey[k],[last,min,max,dt,n,changes]=b.values[k];
            lines.push([stamp(b.at),b.id,stamp(b.at+dt),groups[f.group],f.label,f.unit,
                f.labels?f.labels[last]:num(last),f.labels?'':num(min),f.labels?'':num(max),
                n,changes,f.manual?(k==='atfEgs'?'EGS':k==='voltage'?'OBD DDE':'DDE'):
                    f.group==='brakes'?'CBS':k.startsWith('target')?'Climate2':'BMW',k].join('\t'));
        }
    }
    for(const r of Array.from(manual.values()).sort((a,b)=>a.at-b.at)){
        const group={front:'Передние колодки',rear:'Задние колодки',battery:'АКБ 12 В'}[r.kind];
        const row=(name,unit,value,key)=>lines.push([stamp(r.at),'',stamp(r.at),group,name,unit,
            value,'','',1,'','Вручную',r.kind+'.'+key].join('\t'));
        inspections.layout(r.kind).forEach((f,i)=>{
            if(r.v[i]!==null)row(f[0],f[1],num(r.v[i]),i);
        });
        if(r.changed)row('Замена комплекта','','Да','replacement');
    }
    return {tsv:'\uFEFF'+lines.join('\n')+'\n',damaged,intervals:records.size,inspections:manual.size};
}
if(require.main===module){
    if(process.argv.length<3)throw Error('Укажите копии папок данных Lab');
    const r=report(process.argv.slice(2));
    process.stdout.write(r.tsv);
    console.error('Интервалов',r.intervals,'• Не прочитано файлов',r.damaged);
    if(r.damaged)process.exitCode=2;
}
module.exports={report};
