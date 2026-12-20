'use strict';
// Front-view simulation. Physical channels depend on the car.
const fs=require('fs');
const {BEATS}=require('./presets');
const speeds=[[500,'На расслабоне'],[400,'На чиле'],[300,'Медленно'],[250,'Быстро'],[200,'Очень быстро']];
const lights={f:'fog',h:'high',l:'parkL',r:'parkR',L:'indL',R:'indR'};
const patterns=[
    ['signature','Привет, братка!', 'Три вспышки внизу и две вверху. Почерк G32.', 'fff.hh..fff.hh..'],
    ['wink','Узнал меня?', 'Два подмигивания с одной стороны, одно в ответ.', 'll.r....rr.l....'],
    ['lift','Ну что, погнали?', 'От противотуманок вверх до поворотников.', 'fhLR....fhRL....'],
    ['echo','На чиле, как дела?', 'За белым контуром вспыхивает янтарная полоска.', 'lL..rR..lL..rR..'],
    ['boomerang','Я туда и обратно!', 'Свет проходит от края до края и возвращается.', 'RrhlL...LlhrR...'],
    ['boost','Братка, пусти, тороплюсь!', 'Вспышки учащаются. В финале загораются обе фары.', 'f....f...f..f.fh']
];
const valid=ms=>speeds.some(s=>s[0]===ms);
function load(file){
    let saved;
    if(file)try{saved=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){ /* First run or invalid preferences. */ }
    return patterns.map(([id,name,hint,pattern])=>({
        id,name,hint,beatMs:saved&&valid(saved[id])?saved[id]:400,
        beats:pattern.split('').map(k=>lights[k]?[lights[k]]:[])
    }));
}
function save(file,programs){
    if(!file)return false;
    const values={};
    for(const p of programs)values[p.id]=p.beatMs;
    try{fs.writeFileSync(file,JSON.stringify(values));return true;}catch(e){return false;}
}
function frame(program,beat,phase){
    const fn=program.beats[beat]&&program.beats[beat][0];
    if(!fn || phase>=150)return {lamp:''};
    if(fn==='fog'||fn==='high')return {lamp:fn,side:'both'};
    return {lamp:fn.indexOf('park')===0?'park':'turn',side:fn.endsWith('L')?'left':'right'};
}
function cycle(program){
    return String(program.beatMs*BEATS/1000).replace('.',',')+' с';
}
// A single pass through the list. Never mutate the stored tempo or the editor.
function tourAt(programs,ms,elapsed){
    const cycleMs=ms*BEATS;
    const index=Math.floor(elapsed/(3*cycleMs));
    if(index>=programs.length)return null;
    return {index,repeat:1+Math.floor(elapsed/cycleMs)%3,
        preset:Object.assign({},programs[index],{beatMs:ms})};
}
module.exports={load,save,valid,frame,cycle,speeds,tourAt};
