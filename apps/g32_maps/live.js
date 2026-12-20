'use strict';
const fields = {area:['width','x','y'], cluster:['cluster'], hud:['hud'], card:['card'], theme:['theme']};
const groups = Object.keys(fields);
const labels = ['Размер HUD','Приборка','Проекция','Маневр','CarPlay'];
const names = {top:'Вверху', bottom:'Внизу', off:'Скрыть', auto:'Авто', day:'День', night:'Ночь'};
const choices = {card:['off','bottom','top'],theme:['auto','day','night'],cluster:[0,1],hud:[0,1]};
const sign = v => (v > 0 ? '+' : '') + v;
function label(v) { return typeof v==='number' ? (v?'Вкл.':'Выкл.') : names[v] || 'Нет данных'; }
function pick(group,s) {
    const record = {};
    fields[group].forEach(k => {record[k]=s[k];});
    return record;
}
function equal(a,b) { return Object.keys(a).every(k=>a[k]===b[k]); }
function valid(group,s){
    if (!s || typeof s!=='object') return false;
    if (group!=='area') return choices[group].includes(s[group]);
    return [s.x,s.y].every(n=>Number.isInteger(n)&&Math.abs(n)<=800) &&
        (s.width===0||(Number.isInteger(s.width)&&s.width>=20&&s.width<=85));
}
function summary(group,s){
    return group==='area' ? (s.width?s.width+'%':'Авто')+'   X '+sign(s.x)+'   Y '+sign(s.y) : label(s[group]);
}
function create(service,settings,stationary,redraw) {
    let group='area', draft=null, base=null, question=null, message='', revision=0;
    const saved={};
    groups.forEach(g=>{
        try{
            const row=JSON.parse(settings.get('mapsUndo_'+g));
            if(valid(g,row)) saved[g]=pick(g,row);
        }catch(_){}
    });
    function reset(){
        revision++;
        draft=null; base=null; question=null; message='';
    }
    function select(g){if(groups.includes(g)){group=g;reset();}}
    function available(s){
        return s.ready && !s.busy && valid(group,s) &&
            (group!=='area'||(s.hud===1 && !s.hosted && s.hudState!=='disabled'));
    }
    function snapshot(){
        const s=service.read();
        if(question&&(!stationary()||!available(s)||!equal(question.was,s)||(question.save&&!s.canSave))) question=null;
        if(base&&(!s.ready||!equal(base,s))&&!s.busy){
            reset(); message='Показания изменились. Проверьте заново';
        }
        return {s,group,proposed:draft||pick(group,s),available:available(s),park:stationary(),
            changed:!!draft&&!equal(draft,s),previous:saved[group],question,message};
    }
    function action(id) {
        const s=service.read();
        if(s.busy)return;
        if(id==='refresh'){reset();service.close();service.open();return;}
        if(groups.includes(id)){select(id);return;}
        if(id==='cancel'){reset();return;}
        if(!available(s))return;
        if(id==='confirm'){
            const q=question;
            question=null;
            if(!q||!stationary()||q.group!==group||!equal(q.was,s))return reset();
            const token=++revision;
            if(q.save){
                if(!s.canSave)return reset();
                service.save(group,err=>{
                    if(token!==revision)return;
                    message=err||'Сохранено для следующего запуска';
                    redraw();
                });
                return;
            }
            // Keep the previous value even on loss of acknowledgement.
            saved[group]=q.was;
            settings.set('mapsUndo_'+group,JSON.stringify(q.was));
            draft=base=null;
            service.apply(q.want,err=>{
                if(token!==revision)return;
                message=err||'Служба подтвердила настройку';
                redraw();
            });
            return;
        }
        if(question)return;
        if(base&&!equal(base,s))return reset();
        if(id==='save'){
            if(s.canSave&&stationary()&&(!draft||equal(draft,s))&&['cluster','hud','area'].includes(group))
                question={group,was:pick(group,s),want:pick(group,s),save:true};
            return;
        }
        if(id==='apply'||id==='undo'){
            const want=id==='undo'?saved[group]:draft;
            if(stationary()&&valid(group,want)&&!equal(want,s))
                question={group,was:pick(group,s),want:pick(group,want)};
            return;
        }
        message='';
        if(!base)base=pick(group,s);
        if(!draft)draft=pick(group,s);
        if(group==='area'){
            if(id==='center'){draft.x=draft.y=0;}
            if(id==='auto')draft.width=0;
            const m=/^(width|x|y)([+-])$/.exec(id);
            if(m){
                const k=m[1],dir=m[2]==='+'?1:-1;
                if(k==='width')draft.width=Math.min(85,Math.max(30,(draft.width||55)+5*dir));
                else draft[k]=Math.min(400,Math.max(-400,draft[k]+dir*10));
            }
        }else if(/^option-[012]$/.test(id)){
            const option=choices[group][Number(id.slice(-1))];
            if(option!==undefined)draft[group]=option;
        }
    }
    return {snapshot,action,reset};
}
module.exports={create,summary,choices,label,groups,labels,equal};
