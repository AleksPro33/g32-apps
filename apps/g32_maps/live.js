'use strict';
const profile=require('./hud-profile');
const fields = {area:['width','x','y'], cluster:['cluster'], hud:['hud'], card:['card'], theme:['theme'],g32_hud:['g32_hud']};
const groups = Object.keys(fields);
const labels = ['Размер HUD','Приборка','Проекция','Маневр','CarPlay','Окно G32'];
const names = {top:'Вверху', bottom:'Внизу', off:'Скрыть', auto:'Авто', day:'День', night:'Ночь'};
const choices = {card:['off','bottom','top'],theme:['auto','day','night'],cluster:[0,1],hud:[0,1]};
const sign = v => (v > 0 ? '+' : '') + v;
function label(v) { return typeof v==='number' ? (v?'Вкл.':'Выкл.') : names[v] || 'Нет данных'; }
function pick(group,s) {
    const record = {};
    fields[group].forEach(k => {record[k]=s[k];});
    if(group==='g32_hud'&&s.g32_crop_x!==undefined)record.g32_crop_x=s.g32_crop_x;
    return record;
}
function equal(a,b) { return Object.keys(a).every(k=>a[k]===b[k]); }
function valid(group,s){
    if (!s || typeof s!=='object') return false;
    if(group==='g32_hud')return profile.valid(s.g32_hud)&&profile.sameProtocol(s,s);
    if (group!=='area') return choices[group].includes(s[group]);
    return [s.x,s.y].every(n=>Number.isInteger(n)&&Math.abs(n)<=800) &&
        (s.width===0||(Number.isInteger(s.width)&&s.width>=20&&s.width<=85));
}
function summary(group,s){
    if(group==='g32_hud')return profile.describe(s.g32_hud)+
        (profile.active(s)&&Number.isInteger(s.g32_crop_x)?'   ·   X '+sign(s.g32_crop_x)+' px':'');
    return group==='area' ? (s.width?s.width+'%':'Авто')+'   X '+sign(s.x)+'   Y '+sign(s.y) : label(s[group]);
}
function create(service,settings,canEdit,redraw,hud) {
    let group='area', draft=null, base=null, question=null, message='', revision=0;
    let acknowledgement=null;
    const saved={};
    groups.forEach(g=>{
        if(g==='g32_hud')return;
        try{
            const row=JSON.parse(settings.get('mapsUndo_'+g));
            if(valid(g,row)) saved[g]=pick(g,row);
        }catch(_){}
    });
    function reset(){
        revision++;
        draft=null; base=null; question=null; message=''; acknowledgement=null;
    }
    function select(g){if(groups.includes(g)){group=g;reset();}}
    // Cancel even a short-lived transition between two UI frames. A phone
    // card and a hidden card can otherwise have identical turn_card values.
    function observe(s){
        if(s && acknowledgement && (!s.ready || !equal(acknowledgement.value,s) ||
            (acknowledgement.saved && !s.canSave) ||
            (group==='area' && !profile.area(s)))) {
            acknowledgement=null;
            message='Настройка изменилась. Перечитайте состояние';
        }
        if(s && question && question.save && !s.canSave)question=null;
        if(s && question && group==='area' && (!profile.area(s)||!equal(question.was,s)))question=null;
        if(group==='card'&&s&&s.carplayCard&&(question||draft||base||message))reset();
        if(group==='g32_hud'&&s){
            const prior=question?question.was:base;
            if(prior&&(!profile.sameProtocol(s,prior)||!equal(prior,s)))reset();
            if(question&&!permitted(s,question.want))question=null;
        }
    }
    function available(s){
        return canEdit() && s.ready && !s.busy && valid(group,s) &&
            !(group==='card'&&s.carplayCard) &&
            (group!=='area'||profile.area(s));
    }
    function permitted(s,want){
        return valid(group,want)&&(group!=='g32_hud'||
            (profile.allowed(s,want.g32_hud)&&profile.sameProtocol(s,want)));
    }
    function snapshot(){
        const s=service.read();
        observe(s);
        if(s.ready&&group==='g32_hud'&&!profile.valid(s.g32_hud))select('area');
        if(question&&(!available(s)||!permitted(s,question.want)||!equal(question.was,s)||(question.save&&!s.canSave))) question=null;
        if(base&&(!s.ready||!equal(base,s))&&!s.busy){
            reset(); message='Показания изменились. Проверьте заново';
        }
        return {s,group,proposed:draft||pick(group,s),available:available(s),
            canApply:permitted(s,draft),canUndo:permitted(s,saved[group]),
            source:profile.profile(hud),
            changed:!!draft&&!equal(draft,s),previous:saved[group],question,message};
    }
    function action(id) {
        const s=service.read();
        observe(s);
        if(s.busy)return;
        if(id==='refresh'){reset();service.close();service.open();return;}
        if(groups.includes(id)){if(id!=='g32_hud'||profile.valid(s.g32_hud))select(id);return;}
        if(id==='cancel'){reset();return;}
        if(!available(s))return;
        if(id==='confirm'){
            const q=question;
            question=null;
            if(!q||q.group!==group||!equal(q.was,s)||!permitted(s,q.want))return reset();
            // Confirmation to matching Engine status or completed save, not display latency.
            const started=process.hrtime();
            const token=++revision;
            function confirmed(text){
                const elapsed=process.hrtime(started);
                const ms=Math.round(elapsed[0]*1000+elapsed[1]/1e6);
                return text+'   ·   '+(ms<1?'<1':ms)+' мс';
            }
            acknowledgement=null;
            message='';
            if(q.save){
                if(!s.canSave)return reset();
                service.save(group,err=>{
                    if(token!==revision)return;
                    if(!err)acknowledgement={value:q.want,saved:true};
                    message=err||confirmed('Сохранено для следующего запуска');
                    redraw();
                });
                return;
            }
            // Keep the previous value even on loss of acknowledgement.
            saved[group]=q.was;
            if(group!=='g32_hud'){
                settings.set('mapsUndo_'+group,JSON.stringify(q.was));
            }
            draft=base=null;
            service.apply(q.want,err=>{
                if(token!==revision)return;
                acknowledgement={value:pick(group,service.read()),saved:false};
                message=err||confirmed('Служба подтвердила настройку');
                redraw();
            });
            return;
        }
        if(question)return;
        if(base&&!equal(base,s))return reset();
        if(id==='save'){
            if(s.canSave&&(!draft||equal(draft,s))&&['cluster','hud','area'].includes(group))
                question={group,was:pick(group,s),want:pick(group,s),save:true};
            return;
        }
        if(id==='apply'||id==='undo'){
            const want=id==='undo'?saved[group]:draft;
            if(permitted(s,want)&&!equal(want,s))
                question={group,was:pick(group,s),want:pick(group,want)};
            return;
        }
        acknowledgement=null;message='';
        if(group==='g32_hud'){
            if(['crop-left','crop-right','crop-center'].includes(id)){
                const current=draft||s;
                if(!profile.active(current)||!permitted(s,current)||!Number.isInteger(current.g32_crop_x))return;
                const max=profile.limit(current.g32_hud);
                const x=current.g32_crop_x+(id==='crop-left'?-10:10);
                if(!base)base=pick(group,s);
                draft=pick(group,current);
                draft.g32_crop_x=id==='crop-center'?0:Math.min(max,Math.max(-max,x));
                return;
            }
            if(id!=='import-profile'&&id!=='disable-profile')return;
            const value=id==='disable-profile'?profile.off:profile.profile(hud);
            if(!profile.allowed(s,value))return;
            const previous=(draft||s).g32_crop_x;
            base=pick(group,s);
            draft={g32_hud:value};
            if(previous!==undefined){
                const max=profile.limit(value);
                draft.g32_crop_x=Math.min(max,Math.max(-max,previous));
            }
            return;
        }
        if(!base)base=pick(group,s);
        if(!draft)draft=pick(group,s);
        if(group==='area'){
            if(id==='center'){draft.x=draft.y=0;}
            if(id==='auto')draft.width=0;
            const m=/^(width|x|y)([+-])$/.exec(id);
            if(m){
                const k=m[1],dir=m[2]==='+'?1:-1;
                if(k==='width')draft.width=Math.min(85,Math.max(20,(draft.width||55)+5*dir));
                else draft[k]=Math.min(800,Math.max(-800,draft[k]+dir*10));
            }
        }else if(/^option-[012]$/.test(id)){
            const option=choices[group][Number(id.slice(-1))];
            if(option!==undefined)draft[group]=option;
        }
    }
    return {snapshot,action,reset,observe};
}
module.exports={create,summary,choices,label,groups,labels,equal};
