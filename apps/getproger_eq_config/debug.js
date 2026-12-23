'use strict';
// Local, read-only experiment. Never infer a writable binding from a difference.
const fs = require('fs');
const path = require('path');
const C = require('./controls');
const scope = p => p.kind === 'system' ? 'system' : p.kind + ':' + p.entity;
const valid = s => typeof s === 'string' && /^(system|car:[12]|sink:[1-9]\d{0,4})$/.test(s);
const expected = ['system','sink:1','car:1','car:2'];
// Persist only known categories and bounded Audio Manager status codes.
const labels={
    connect:'Служба недоступна при подключении',
    connectTimeout:'Истекло время подключения',
    timeout:'Истекло время ожидания ответа',
    reply:'Нет корректного статуса в ответе',
    list:'В ответе нет списка параметров',
    invalid:'Недопустимый ключ или значение',
    duplicate:'Параметр повторяется в ответе',
    read:'Сбой при вызове службы'
};
function safeReason(code) {
    return typeof code==='string' && (Object.prototype.hasOwnProperty.call(labels,code) ||
        /^am:(-?\d{1,5}|E_[A-Z0-9_]{1,28})$/.test(code));
}
function explain(code) {
    if (!safeReason(code)) return 'Причина не сохранена';
    return code.indexOf('am:')===0?'Код аудиосистемы '+code.slice(3):labels[code];
}
function clean(shot) {
    if (!shot || !Number.isSafeInteger(shot.at) || shot.at < 0 || shot.at > 8640000000000000 ||
        !Array.isArray(shot.points) || shot.points.length > 10000 ||
        !Array.isArray(shot.scopes) || shot.scopes.length > 103 || !shot.scopes.every(valid) ||
        !Array.isArray(shot.errors) || shot.errors.length > 104) throw Error('Invalid snapshot');
    C.index(shot.points);
    const scopes = new Set(shot.scopes);
    if (!shot.points.some(p=>scope(p)==='sink:1') || shot.points.some(p=>!scopes.has(scope(p))))
        throw Error('Incomplete audio output');
    const errors = shot.errors.map(e=>{
        const code = String(e).split(': ')[0];
        return valid(code) || code==='sinks' ? code : 'other';
    });
    const points = shot.points.map(({kind,entity,key,value})=>({kind,entity,key,value}));
    const reasons={};
    errors.forEach(k=>{
        const code=shot.reasons && shot.reasons[k];
        if (safeReason(code)) reasons[k]=code;
    });
    return {at:shot.at,points,scopes:Array.from(scopes),errors,reasons};
}
function report(shots) {
    const rows=[], gaps=[], issues=[], ids=new Set(), sources=new Set(expected);
    const indexes=shots.map((s,i)=>{
        s.scopes.forEach(k=>sources.add(k));
        s.errors.forEach(k=>{
            sources.add(k);
            issues.push({shot:i+1,source:k,reason:explain(s.reasons && s.reasons[k])});
        });
        const index=C.index(s.points);
        Object.keys(index).forEach(id=>ids.add(id));
        return index;
    });
    for(const k of sources){
        const values=shots.map(s=>s.errors.includes(k)?'ошибка':s.scopes.includes(k)?'есть':
            k==='sinks'||k==='other'?'—':'н/д');
        if(values.some(v=>v==='ошибка'||v==='н/д'))gaps.push({id:k,values,label:'Источник'});
    }
    let candidates=0, changed=0, incomplete=0;
    if(shots.length>=2)for(const id of Array.from(ids).sort()){
        const source=scope(indexes.map(i=>i[id]).find(Boolean));
        const values=indexes.map((idx,i)=>idx[id]?idx[id].value:shots[i].scopes.includes(source)?'нет':'?');
        if(values.every(v=>v===values[0]))continue;
        // A missing scope is unknown. A missing key in a valid list is also not a numeric value.
        const numeric=values.every(Number.isInteger);
        const reversible=numeric && values.length===3 && values[0]===values[2] && values[0]!==values[1];
        if(!numeric)incomplete++;
        else if(reversible)candidates++;
        else changed++;
        rows.push({id,values,rank:!numeric?2:reversible?0:1,
            label:!numeric?'Неполные':reversible?'Вернулось':values.length===2?'Изменилось':'Расхождение'});
    }
    rows.sort((a,b)=>a.rank-b.rank);
    return {rows:rows.concat(gaps), issues, candidates, changed, incomplete, gaps:gaps.length};
}
class Diagnostic {
    constructor(dir) {
        this.file=path.join(dir,'sound-profiles-v1.json');
        this.shots=[]; this.message=''; this.resetUntil=0;
        try {
            const data=fs.readFileSync(this.file,'utf8');
            if(data.length>3000000)throw Error('Size');
            const series=JSON.parse(data);
            if(!Array.isArray(series)||series.length>3)throw Error('Format');
            this.shots=series.map(clean);
        } catch(e) {
            if(e.code!=='ENOENT')this.message='Не удалось прочитать серию. Снимите заново.';
        }
        this.update();
    }
    update() { this.result=report(this.shots); this.probe=null; this.details=false; this.page=0; this.resetUntil=0; }
    rows() { return this.probe || (this.details?this.result.issues:this.result.rows); }
    inspect(shot) {
        this.probe=expected.map(source=>{
            const error=shot.reasons[source] || (source==='sink:1' && shot.reasons.sinks);
            const count=shot.points.filter(p=>scope(p)===source).length;
            const ok=!error && shot.scopes.includes(source);
            const reason=error?explain(error):ok?'Получено параметров · '+count:'Источник не найден';
            return {source,reason,ok};
        });
        this.page=0; this.details=false;
    }
    save(series) {
        const tmp=this.file+'.tmp';
        fs.writeFileSync(tmp,JSON.stringify(series),{mode:0o600});
        fs.renameSync(tmp,this.file);
        this.shots=series; this.message=''; this.update();
    }
    capture(shot) {
        if(this.shots.length>=3)return;
        this.save(this.shots.concat(clean(shot)));
    }
}
module.exports={Diagnostic,report,clean,explain};
