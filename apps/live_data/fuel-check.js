'use strict';
// Hunter only. Compare the existing subscriptions without using an unverified scale
// for the gauges or trip totals. Do not retain the complete vehicle structs.
const Flow = require('./signals').Flow;
const u16 = n => Number.isInteger(n) && n >= 0 && n < 65535 ? n : null;
const unit = u => Number.isInteger(u) && u >= 0 && u < 255 ? u :
    typeof u === 'string' && /^(CONSUMPTION_|VERBRAUCH_IN_)[A-Z0-9_]{1,32}$/.test(u) ? u : null;
function create(log) {
    const flow = new Flow(), samples = {};
    let remaining = 60, next = 0;
    function feed(field, v, t) {
        if (!remaining || !v || typeof v !== 'object') return;
        if (field === 'statusInjectionVolume') return flow.feed(v.injectionVolumeFuelEngine,t);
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
        log.info('fuel check ' + JSON.stringify({
            current:get('currentConsumption',3000), average:get('averageConsumption',60000),
            bc1:get('bc1',60000), speed64:get('speed',3000), countsPerSec:flow.rateAt(t)
        }));
    }
    return {feed,tick};
}
module.exports = {create};
