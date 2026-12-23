'use strict';
// Hunter only. Compare the existing subscriptions without using an unverified scale
// for the gauges or trip totals. Do not retain the complete vehicle structs.
const Flow = require('./signals').Flow;
const u16 = n => Number.isInteger(n) && n >= 0 && n < 65535 ? n : null;
const unit = u => u === 'DEFAULT' || (Number.isInteger(u) && u >= 0 && u < 255) ? u :
    typeof u === 'string' && /^(CONSUMPTION_|VERBRAUCH_IN_)[A-Z0-9_]{1,32}$/.test(u) ? u : null;
const prefix = 'de.bmw.infotainment.resetlogic.ResetLogic';
const interfaces = [prefix, prefix+'2', prefix+'3'];
const periods = ['DEFAULT','INDIVIDUAL','REFUEL','CHARGE','STARTOFDRIVING','LONGTERM','AVERAGE'];
const period = x => Number.isInteger(x) && x >= 0 && x < 255 ? x : periods.includes(x) ? x : null;

// Each generation has a different struct. Keep reset periods separate, including
// when activeResetLogic is ambiguous. Never store the full BC data or reset dates.
function decode(iface, value) {
    const version = interfaces.indexOf(iface)+1;
    if (!version) return null;
    const v = value || {}, u = v.bcUnits || {}, third = version === 3;
    const rows = third ? v.bcData3 : v.bcData;
    const data = {
        active:period(v.activeResetLogic),
        unit:unit(third ? u.currentConsumptionCombustion : u.consumption),
        avgUnit:unit(third ? u.averageConsumptionCombustion : u.consumption),
        rows:null
    };
    if (!Array.isArray(rows) || rows.length > (third ? 5 : 32)) return data;
    data.rows = rows.map(row=>{
        const r = row || {};
        if (version === 1) return [period(r.resetOption),u16(r.currentConsumption),null,u16(r.consumptionAverage),null];
        return [period(r.resetOption),u16(r.consumptionCombustionCurrentDigit),u16(r.consumptionCombustionCurrentScale),
            u16(r.consumptionCombustionAverageDigit),u16(r.consumptionCombustionAverageScale)];
    });
    return data;
}
function create(log) {
    const flow = new Flow(), samples = {};
    const channels = interfaces.map(()=>({service:'unknown',subscription:'unknown',received:0}));
    let trace = [], dropped = 0;
    let remaining = 60, next = 0;
    function options(iface) {
        const channel=channels[interfaces.indexOf(iface)];
        if (!channel) return undefined;
        return {
            pollMs:5000,
            onService:state=>{channel.service=state;},
            onSubscription:(name,state)=>{if (name==='bcDataAll') channel.subscription=state;}
        };
    }
    function feed(field, v, t, iface) {
        if (field === 'bcDataAll') {
            const data=decode(iface,v), channel=channels[interfaces.indexOf(iface)];
            if (channel && remaining) {
                channel.received++;
                channel.last=t;
                channel.data=data;
            }
            return data;
        }
        if (!remaining || !v || typeof v !== 'object') return;
        if (field === 'statusInjectionVolume') {
            const raw = v.injectionVolumeFuelEngine;
            // Bound the log even if the provider sends bursts. 65535 stays visible
            // in the trace, but is never used as a valid sample by Flow.
            if (trace.length < 64) trace.push([t,raw===65535 ? raw : u16(raw)]);
            else dropped++;
            return flow.feed(raw,t);
        }
        if (field === 'statusCarSpeed2') samples.speed = {t,raw:u16(v.speedVehicleCentreOfGravity)};
        if (field === 'statusBordcomputerAverage')
            samples.bc1 = {t,raw:u16(v.consumptionAverage1BC1),unit:unit(v.statusUnitOfMeasurementConsumptionBC)};
        if (field === 'currentConsumption' || field === 'averageConsumption')
            samples[field] = {t,digit:u16(v.consumptionCombustionCurrentDigit),
                scale:u16(v.consumptionCombustionCurrentScale),unit:unit(v.combustionUnit)};
    }
    function tick(t) {
        if (!remaining || t < next) return;
        next = t + 1000;
        remaining--;
        const get = (key,ttl) => {
            const x = samples[key];
            if (!x || t < x.t || t-x.t >= ttl) return null;
            const out = Object.assign({ageMs:t-x.t},x);
            delete out.t;
            return out;
        };
        const bc = {};
        channels.forEach((c,i)=>{
            const age = t-c.last;
            bc[interfaces[i].split('.').pop()] = {
                service:c.service, sub:c.subscription, n:c.received,
                ageMs:age>=0 ? age : null, data:age>=0 && age<7000 ? c.data : null
            };
        });
        log.info('fuel check ' + JSON.stringify({
            seq:60-remaining, at:t, bc, injection:trace.map(x=>[x[0]-t,x[1]]), dropped,
            current:get('currentConsumption',3000), average:get('averageConsumption',60000),
            bc1:get('bc1',60000), speed64:get('speed',3000), countsPerSec:flow.rateAt(t)
        }));
        trace = []; dropped = 0;
    }
    return {feed,tick,options};
}
module.exports = {create,decode,interfaces};
