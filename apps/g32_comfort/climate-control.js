'use strict';
// Candidate typed legacy Climate contract. No diagnostic traffic. The installed
// manifest has no setter and no channel has a validated G32 profile.
const { FIELDS } = require('./monitor');
const { time } = require('./parking');
const FIELD = 'operationStratificationSeatHeating';
const CHANNELS = [0,1,3,4];
const G32 = Object.freeze([]);
const valid = n => Number.isInteger(n) && n >= 0 && n <= 3;

function encode(index, level) {
    if (!CHANNELS.includes(index) || !valid(level)) throw Error('Invalid climate request');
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
    const name = 'oPFunctionStageSeat'+(index%3 ? 'Climate' : 'Heater')+'AIC'+(index>=3 ? 'Passenger' : 'Driver');
    value[name] = 'STUFE_'+level;
    return value;
}

function create(signals, source, safe, profile=G32, clock=time) {
    let pending=null, result='', inFlight=false;
    const enabled = profile.length > 0;
    function ready(i, snap) {
        if (!CHANNELS.includes(i) || !profile.includes(i) || !snap.online || snap.checking ||
            snap.modes[FIELDS[i].side] !== 'manual' || !safe()) return false;
        return CHANNELS.every(k => {
            const row=snap.rows[k];
            return row && !row.stale && row.data && row.data.known && valid(row.data.level) &&
                Number.isInteger(row.seq) && row.age !== null && row.age >= 0 && row.age < 6;
        });
    }
    function finish(reason) {
        result=reason;
        pending=null;
    }
    function check(snap) {
        const p=pending;
        if(!p)return;
        const now=clock();
        if(now<p.at || now-p.at>=5500)return finish('Нет подтверждения');
        if(snap.epoch!==p.epoch || !ready(p.index,snap) || source.climateProxy()!==p.proxy)
            return finish('Связь прервана');
        if(CHANNELS.some(k=>k!==p.index && snap.rows[k].data.level!==p.before[k]))
            return finish('Изменились другие настройки');
        const row=snap.rows[p.index];
        if(row.seq>p.seq && row.data.level!==p.before[p.index]){
            if(row.data.level!==p.level)return finish('Уровень отличается');
            if(p.accepted)finish('Получен нужный уровень');
        }
    }
    function request(index,level) {
        if(pending || inFlight || !valid(level) || !CHANNELS.includes(index))return false;
        const snap=source.snapshot();
        if(!ready(index,snap))return false;
        const row=snap.rows[index];
        if(row.data.level===level){finish('Уже установлено');return false;}
        try {
            const cfg=signals.loadConfig(FIELDS[index].iface);
            const proxy=source.climateProxy();
            if(!proxy || !cfg.fields[FIELD] || !cfg.fields[FIELD].setter)return false;
            const p=pending={index,level,proxy,seq:row.seq,epoch:snap.epoch,at:clock(),
                accepted:false,before:snap.rows.map(r=>r.data && r.data.level)};
            result='Ждём ответ BMW';
            inFlight=true;
            Promise.resolve(signals.set(proxy,FIELD,encode(index,level),3000)).then(reply=>{
                inFlight=false;
                if(pending!==p)return;
                if(reply===false || (reply && (reply.error || reply.accepted===false)))return finish('Запрос отклонён');
                p.accepted=true;
                check(source.snapshot());
            },()=>{
                inFlight=false;
                if(pending===p)finish('Ошибка запроса');
            });
            return true;
        } catch(e) {inFlight=false;finish('Команда недоступна');return false;}
    }
    function view(snap) {
        check(snap);
        return {result, pending, enabled, allowed:pending || inFlight ? [] : CHANNELS.filter(i=>ready(i,snap))};
    }
    return {enabled, request, view, cancel:()=>finish('')};
}
module.exports={create, encode, FIELD, CHANNELS};
