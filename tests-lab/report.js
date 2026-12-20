'use strict';
// Local reader only. Works on a copy of the slot files. Never starts the runtime.
const fs=require('fs'),path=require('path');
const {channels,SLOTS,MAX,pairings,valid}=require('../apps/g32_lab/recorder');
const {merge}=require('../apps/g32_lab/driving');
function report(dir){
    const records=[],counts=channels.map(()=>[0,0,0]),pairs={stalk:[0,0,0],stalk2:[0,0,0]};
    let errors=0;
    for(let i=0;i<SLOTS;i++){
        const file=path.join(dir,'lab-drive-'+i+'.json');
        try{
            if(fs.statSync(file).size>MAX)throw Error('limit');
            const b=JSON.parse(fs.readFileSync(file,'utf8'));
            if(!valid(b,i))throw Error('invalid');
            const p=pairings(b.events);
            for(const k of Object.keys(p))p[k].forEach((v,j)=>pairs[k][j]+=v);
            b.counts.forEach((row,j)=>row.forEach((v,h)=>counts[j][h]+=v));
            records.push({id:b.id,summary:b.summary});
        }catch(e){if(e.code!=='ENOENT')errors++;}
    }
    const rows=['# G32 Lab · отчёт по локальной копии','',
        'Сегментов прочитано — '+records.length+'. Пропущено повреждённых или недоступных — '+errors+'.','',
        '## Техническая карта','',
        '| Канал | Интерфейс и поле | Сообщения | Изменения | Пропуски |',
        '|---|---|---:|---:|---:|'];
    if(!records.length)return rows.slice(0,4).concat('Нет записей для анализа. В «Поездках» выберите срок и нажмите «Начать сбор данных».').join('\n');
    channels.forEach((q,i)=>{
        const n=counts[i];
        if(!n[0])return;
        rows.push('| '+q.label+' | `'+q.iface+'.'+q.field+'` | '+n[0]+' | '+(q.key==='speed'?'—':n[1])+' | '+n[2]+' |');
    });
    rows.push('','Первый ответ задаёт исходное состояние. Изменение само по себе не доказывает нажатия. Для скорости учитываются разрывы более 3 секунд, для дискретных каналов — явные сбои приёма.','',
        '## Рычаг и лампы','');
    for(const k of Object.keys(pairs)){
        const a=pairs[k],label=channels.find(q=>q.key===k).label;
        rows.push('- '+label+' — '+(a[0]?a[1]+' из '+a[0]+' совпадений по стороне за 1,5 с':'нет данных для сравнения')+
            (a[1]?'. Средний интервал между сообщениями '+Math.round(a[2]/a[1])+' мс':'')+'.');
    }
    rows.push('','Оба варианта рычага проверяются отдельно. Возможна потеря сообщений. Причинная связь требует проверки.','',
        '## Движение','',
        '| Сегмент | Км | В движении, с | Без движения, с | Средняя, км/ч | Остановки | Разгоны | Замедления |',
        '|---|---:|---:|---:|---:|---:|---:|---:|');
    function row(name,m){
        if(!m.movingMs&&!m.stoppedMs)return;
        const decimal=n=>n.toFixed(2).replace('.',',');
        rows.push('| '+[name,decimal(m.distanceKm),Math.round(m.movingMs/1000),Math.round(m.stoppedMs/1000),
            m.movingMs?decimal(m.meanKmh):'—',m.stops,m.assessedMs?m.hardAccel:'—',m.assessedMs?m.hardBrake:'—'].join(' | ')+' |');
    }
    const total=merge(records.map(b=>b.summary));
    if(!total.movingMs&&!total.stoppedMs)return rows.slice(0,-2).concat('Нет интервалов для расчёта. В приложении откройте «Поездки» → «Статистика» → «Проверить канал скорости».').join('\n');
    row('Всего',total);
    records.sort((a,b)=>a.id-b.id).forEach(b=>row(b.id,merge([b.summary])));
    rows.push('','Показаны только интервалы с пригодными отсчётами. Пороги разгона и замедления составляют 2,5 и 3 м/с² соответственно. Это статистика автомобиля. Водитель автоматически не определяется.');
    return rows.join('\n');
}
if(require.main===module){
    if(!process.argv[2]||!fs.statSync(process.argv[2]).isDirectory())throw Error('Нужна папка с копией записей');
    console.log(report(process.argv[2]));
}
module.exports={report};
