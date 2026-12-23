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
const kombi = 'de.bmw.infotainment.KombiIF';
const bounded = (x,limit) => Number.isInteger(x) && x >= 0 && x < limit ? x : null;
const u32 = x => bounded(x,4294967295);
const enumCode = (x,names) => names.includes(x) ? x : bounded(x,255);
const time = v => ({hour:bounded(v.hour,24),minute:bounded(v.minute,60),second:bounded(v.second,60)});
// A reset year is a byte. Preserve it without guessing the epoch or time zone.
function trip(rows, units, third) {
    const matches = rows.filter(r=>r && (r.resetOption===4 || r.resetOption==='STARTOFDRIVING'));
    if (matches.length!==1) return null;
    const r=matches[0], reset=r.dateTimeReset, duration=r.dateTimeTrip;
    const out = {
        row:rows.indexOf(r), resetOption:r.resetOption,
        dateTimeReset:reset ? Object.assign({year:bounded(reset.year,255),month:bounded(reset.month,13),
            day:bounded(reset.day,32)},time(reset)) : null,
        dateTimeTrip:duration ? Object.assign({day:u16(duration.day)},time(duration)) : null,
        speedAverage:u16(r.speedAverage), tachoDigital:enumCode(units.tachoDigital,['DEFAULT','KILOMETERS','MILES'])
    };
    if (third) out.counterDistance=u32(r.counterDistance);
    return out;
}

// Separate deliveries. GWSZ may be the total odometer, not a trip distance.
const probes = {
    gwsz:{iface:interfaces[1],read:v=>({drivenDistance:u32(v.drivenDistance),unit:enumCode(v.unit,['KM','MLS'])})},
    statusBordcomputerTravelStart:{iface:kombi,read:v=>({
        year:u16(v.yearDepartureBC),month:bounded(v.monthDepartureBC,13),day:bounded(v.dayDepartureBC,32),
        hour:bounded(v.hourDepartureBC,24),minute:bounded(v.minuteDepartureBC,60)})},
    statusBordcomputerTravelData:{iface:kombi,read:v=>({
        rideDurationHours:bounded(v.rideDurationHours,4095),rideDurationMinutes:bounded(v.rideDurationMinutes,60),
        wayPassed:u16(v.wayPassed)})},
    statusRangeTankStatus:{iface:kombi,read:v=>({mileageKilometre:bounded(v.mileageKilometre,16777215)})}
};

// Each generation has a different struct. Keep reset periods separate, including
// when activeResetLogic is ambiguous. Only collect dates for the current drive.
function decode(iface, value) {
    const version = interfaces.indexOf(iface)+1;
    if (!version) return null;
    const v = value || {}, u = v.bcUnits || {}, third = version === 3;
    const rows = third ? v.bcData3 : v.bcData;
    const data = {
        active:period(v.activeResetLogic),
        unit:unit(third ? u.currentConsumptionCombustion : u.consumption),
        avgUnit:unit(third ? u.averageConsumptionCombustion : u.consumption),
        rows:null, trip:null
    };
    if (!Array.isArray(rows) || rows.length > (third ? 5 : 32)) return data;
    data.trip=trip(rows,u,third);
    data.rows = rows.map(row=>{
        const r = row || {};
        if (version === 1) return [period(r.resetOption),u16(r.currentConsumption),null,u16(r.consumptionAverage),null];
        return [period(r.resetOption),u16(r.consumptionCombustionCurrentDigit),u16(r.consumptionCombustionCurrentScale),
            u16(r.consumptionCombustionAverageDigit),u16(r.consumptionCombustionAverageScale)];
    });
    return data;
}
function channel() { return {service:'unknown',subscription:'unknown',received:0}; }
function receive(c,t,data) { c.received++; c.last=t; c.data=data; }
function snapshot(c,t) {
    const age=t-c.last;
    return {service:c.service, sub:c.subscription, n:c.received,
        ageMs:age>=0 ? age : null, data:age>=0 && age<7000 ? c.data : null};
}
function create(log) {
    const flow = new Flow(), samples = {};
    const channels = interfaces.map(channel), extra = {};
    Object.keys(probes).forEach(f=>{extra[f]=channel();});
    let trace = [], dropped = 0;
    let remaining = 60, next = 0;
    function options(iface) {
        const bc=channels[interfaces.indexOf(iface)], fields={};
        if (bc) fields.bcDataAll=bc;
        Object.keys(probes).forEach(f=>{if (probes[f].iface===iface) fields[f]=extra[f];});
        if (!Object.keys(fields).length) return undefined;
        return {
            pollMs:5000,
            onService:state=>{Object.keys(fields).forEach(f=>{fields[f].service=state;});},
            onSubscription:(name,state)=>{if (fields[name]) fields[name].subscription=state;}
        };
    }
    function feed(field, v, t, iface) {
        if (field === 'bcDataAll') {
            const data=decode(iface,v), channel=channels[interfaces.indexOf(iface)];
            if (channel && remaining) receive(channel,t,data);
            return data;
        }
        const probe=probes[field];
        if (probe && iface===probe.iface) {
            const data=probe.read(v || {});
            if (remaining) receive(extra[field],t,data);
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
        const bc = {}, travel = {};
        channels.forEach((c,i)=>{bc[interfaces[i].split('.').pop()]=snapshot(c,t);});
        Object.keys(extra).forEach(f=>{travel[f]=snapshot(extra[f],t);});
        log.info('fuel check ' + JSON.stringify({
            seq:60-remaining, at:t, bc, travel, injection:trace.map(x=>[x[0]-t,x[1]]), dropped,
            current:get('currentConsumption',3000), average:get('averageConsumption',60000),
            bc1:get('bc1',60000), speed64:get('speed',3000), countsPerSec:flow.rateAt(t)
        }));
        trace = []; dropped = 0;
    }
    return {feed,tick,options};
}
module.exports = {create,decode,interfaces};
