'use strict';
// A single transaction for both control screens. Never queue another write
// behind a pending one or treat a successful setter as physical feedback.
const monitor = require('./monitor');
const FIELDS = monitor.FIELDS.concat(monitor.REAR), FRESH_SECONDS=monitor.FRESH_SECONDS;
const { time } = require('./parking');
const FIELD = 'operationStratificationSeatHeating';
const CHANNELS = [0,1,3,4];
const HEAT_AND_VENT=CHANNELS.concat([6,7]), ALL=HEAT_AND_VENT.concat([2,5]);
const expand=s=>Object.assign({},s,{rows:s.rows.concat(s.rear||[])});
const checked=i=>i>=6?HEAT_AND_VENT:CHANNELS;
const valid = n => Number.isInteger(n) && n >= 0 && n <= 3;

function encode(index, level) {
    if (!HEAT_AND_VENT.includes(index) || !valid(level)) throw Error('Invalid climate request');
    const value = {}, idle = 'KEINE_AKTION';
    for (const zone of ['Driver','Passenger','DriverRear','PassengerRear']) {
        value['oPStratificationSeatHeaterAIC'+zone] = 31;
        for (const kind of ['Heater','Climate']) value['oPFunctionStageSeat'+kind+'AIC'+zone] = idle;
    }
    for (const zone of ['Driver','Passenger']) {
        value['oPFunctionStageNeckHeaterAIC'+zone] = idle;
        value['oPFunctionNeckHeaterAIC'+zone] = idle;
    }
    value.operationSeatHeaterAIC3Tier = idle;
    const name = 'oPFunctionStageSeat'+(index===1||index===4?'Climate':'Heater')+'AIC'+
        (FIELDS[index].side?'Passenger':'Driver')+(index>=6?'Rear':'');
    value[name] = 'STUFE_'+level;
    return value;
}

function key(i){return i===2?'seatMassageFL':i===5?'seatMassageFR':FIELD;}
function create(signals, source, safe, clock=time, onLog=null) {
    let pending=null, result='', resultChannel=null, inFlight=false, profile=null;
    const proxy=i=>FIELDS[i].pos?source.massageProxy():source.climateProxy();
    const fresh=r=>r&&!r.stale&&r.data&&Number.isInteger(r.seq)&&Number.isInteger(r.age)&&r.age>=0&&r.age<FRESH_SECONDS;
    let rights={};
    function reason(i,s,recheck=false) {
        if(!profile||!ALL.includes(i)||s.checking||!safe(i))return 'Управление закрыто';
        if(!profile[i])return 'Формат BMW отличается';
        if(!proxy(i))return 'Нет связи с BMW';
        try{
            if(recheck||rights[i]===undefined){
                const field=signals.loadConfig(FIELDS[i].iface).fields[key(i)];
                rights[i]=!!(field&&field.setter);
            }
            if(!rights[i]||typeof signals.set!=='function')return 'Нет права записи';
        }catch(_){return 'Нет доступа к BMW';}
        if(FIELDS[i].pos){
            const r=s.rows[i];
            if(!fresh(r)||!(r.data.known||r.data.reportedStrength||r.data.noStage))return 'Нет статуса массажа';
        }else{
            if(!s.online)return 'Климат не на связи';
            // Other channels in encode() use KEINE_AKTION, so only require the target channel to be fresh.
            const r=s.rows[i];
            if(!fresh(r)||!r.data.known||!valid(r.data.level)){
                return (r&&r.stale?'Устарел':'Нет данных')+' · '+['нагрев Л','обдув Л','','нагрев П','обдув П','','сзади Л','сзади П'][i];
            }
            return '';
        }
        return '';
    }
    function finish(message){pending=null;result=message;}
    function check(s) {
        const p=pending;
        if(!p)return;
        const dt=clock()-p.at;
        if(dt<0||dt>=5500)return finish('Нет подтверждения');
        if(s.epoch!==p.epoch||reason(p.index,s)||proxy(p.index)!==p.proxy)return finish('Проверка прервана');
        const i=p.index,r=s.rows[i],d=r.data;
        if(!FIELDS[i].pos&&checked(i).some(k=>k!==i&&s.rows[k].data&&s.rows[k].data.level!==p.before[k]))
            return finish('Изменились другие настройки');
        if(FIELDS[i].pos){
            const other=s.rows[i===2?5:2];
            if(p.other&&other.data&&other.data.raw!==p.other)return finish('Изменилось другое кресло');
        }else if(r.seq>p.seq&&d.level!==p.before[i]&&d.level!==p.level)return finish('Уровень отличается');
        if(!p.accepted||r.seq<=p.seq||d.raw===p.raw)return;
        if(!FIELDS[i].pos){
            if(d.level===p.level)finish('Получен нужный уровень');
        }else if(p.level===0){
            if(d.active===false)finish('BMW подтвердил отключение');
            else if(d.noStage)finish('Нет ступени · статус неизвестен');
        }else if(d.program===p.program&&(d.intensity||d.reportedStrength)===p.level){
            finish(d.active===true?'BMW подтвердил массаж':'Сила и программа получены');
        }
    }
    function request(index,level,program) {
        if(pending||inFlight||!valid(level)||!ALL.includes(index))return false;
        const snap=expand(source.snapshot()),why=reason(index,snap,true);
        if(why){result=why;resultChannel=index;return false;}
        const row=snap.rows[index],data=row.data;
        let payload;
        if(FIELDS[index].pos){
            const shape=profile[index];
            if(!shape.programs.includes(program))return false;
            if(level===0&&data.active===false){result='Уже выключено';resultChannel=index;return false;}
            if(level&&data.active===true&&data.program===program&&data.intensity===level){result='Уже установлено';resultChannel=index;return false;}
            // Structure requires a valid intensity and program even for INACTIVE.
            const intensity=level||data.intensity||data.reportedStrength||1;
            payload=Object.assign({},shape.idle,{[shape.on]:level?'MASSAGE_ACTIVE':'MASSAGE_INACTIVE',
                [shape.strength]:'STUFE_'+intensity,[shape.program]:'PROGRAMM_'+program});
        }else{
            if(data.level===level){result='Уже установлено';resultChannel=index;return false;}
            payload=encode(index,level);
        }
        const peer=snap.rows[index===2?5:2];
        const p=pending={index,level,program,other:peer.data&&peer.data.raw,proxy:proxy(index),seq:row.seq,raw:data.raw,epoch:snap.epoch,at:clock(),
            accepted:false,before:snap.rows.map(r=>r.data&&r.data.level)};
        result='Ждём ответ BMW';
        resultChannel=index;
        inFlight=true;
        // The kit serializes native operations. Recheck at actual dispatch,
        // including screen ownership, freshness and the original target state.
        const guarded={setValue(field,value,timeout){
            const now=expand(source.snapshot()),dt=clock()-p.at;
            let cancelWhy='';
            if(pending!==p)cancelWhy='superseded';
            else if(dt<0||dt>900)cancelWhy='timeout dt='+dt;
            else if(now.epoch!==p.epoch)cancelWhy='epoch changed';
            else {
                const rw=reason(index,now,true);
                if(rw)cancelWhy='reason='+rw;
                else if(proxy(index)!==p.proxy)cancelWhy='proxy changed';
                else if(now.rows[index].data.raw!==p.raw)cancelWhy='raw changed';
                else if(field!==key(index)||value!==payload)cancelWhy='payload mismatch';
                else if(!FIELDS[index].pos&&checked(index).some(k=>now.rows[k].data&&now.rows[k].data.level!==p.before[k]))cancelWhy='peer changed';
            }
            if(cancelWhy)throw Error('cancelled: '+cancelWhy);
            p.seq=now.rows[index].seq;
            return p.proxy.setValue(field,value,timeout);
        }};
        const fail=err=>{
            inFlight=false;
            if(onLog)try{onLog('climate set fail ch='+p.index+' lvl='+p.level+': '+(err&&(err.message||err.code)||String(err)));}catch(_){}
            if(pending===p)finish('Ошибка запроса BMW');
        };
        try {
            Promise.resolve(signals.set(guarded,key(index),payload,3000)).then(reply=>{
                inFlight=false;
                if(pending!==p)return;
                if(reply===false||(reply&&(reply.error||reply.accepted===false||reply.success===false)))
                    return finish('Запрос отклонён');
                p.accepted=true;
                check(expand(source.snapshot()));
            },fail);
            return true;
        }catch(_){fail();return false;}
    }
    function view(snap) {
        snap=expand(snap);
        check(snap);
        const reasons={};
        for(const i of ALL)reasons[i]=reason(i,snap);
        return {result,resultChannel,pending,enabled:!!profile,reasons,allowed:pending||inFlight?[]:ALL.filter(i=>!reasons[i])};
    }
    return {request,view,cancel(){if(pending)finish('Проверка прервана');},
        arm(schema){finish('');resultChannel=null;profile=schema;rights={};}};
}
module.exports={create,encode,FIELD,CHANNELS,ALL,HEAT_AND_VENT};
