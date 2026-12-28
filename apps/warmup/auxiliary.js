'use strict';

// All readings belong to one provider session. A hidden page must not be
// repopulated by a pending subscription or by an old getter after reopening.
const WHEELS = [['FL', 'Переднее левое'], ['FR', 'Переднее правое'],
    ['RL', 'Заднее левое'], ['RR', 'Заднее правое']];
const valid = (v, end) => Number.isInteger(v) && v >= 0 && v < end;

function pressures(actual, target, age) {
    let lowest = null, which = '', count = 0;
    for (const [k, name] of WHEELS) {
        const p = actual && actual['actualValuePressureTyre' + k + 'H'];
        const goal = target && target['targetPressureTyre' + k + 'H'];
        if (!valid(p, 65532) || !valid(goal, 65532) || !goal) continue;
        const ratio = p / goal;
        if (ratio > 1.6) continue;
        // Never discard zero or a very low reading in favour of a healthy wheel.
        count++;
        if (lowest === null || ratio < lowest) { lowest = ratio; which = name; }
    }
    return { lowest, which, count, age };
}

function auxiliary(ctx) {
    const readings = {};
    let session;
    function put(key, value) {
        readings[key] = value == null ? null : { value, at: Date.now() };
    }
    function watch(iface, fields, page) {
        const handlers = {};
        const current = () => !page || page === session;
        for (const field of Object.keys(fields)) {
            handlers[field] = value => { if (current()) fields[field](value || {}); };
        }
        const clear = () => Object.keys(handlers).forEach(f => handlers[f](null));
        const opts = { latestOnly: true, onService(state) {
            if (state === 'offline' || state === 'error') clear();
        } };
        if (page) opts.pollMs = 10000;
        const subscription = Promise.resolve(ctx.signals.watch(iface, '1', handlers, ctx.log, opts))
            .catch(e => { clear(); ctx.log.warn(iface + ': ' + e); });
        if (page) page.push(() => {
            clear();
            subscription.then(s => s && s.shutdown && s.shutdown()).catch(e => ctx.log.warn(iface + ': ' + e));
        });
    }
    // ExteriorTemperature is notification-only on ID7. Keep this subscription
    // across page changes, without extending the lifetime of a single event.
    watch('de.bmw.infrastructure.EnvironmentalInformation', {
        ExteriorTemperature: v => put('outside', valid(v.temperatureExterior, 255) ? v.temperatureExterior * 0.5 - 40 : null),
    });
    function visible(on) {
        if (!!session === !!on) return;
        if (!on) { session.forEach(stop => stop()); session = null; return; }
        session = [];
        watch('de.bmw.infotainment.vehicle.CDS', {
            statusBattery2: v => put('soc12', valid(v.conditionBatteryChargingCondition, 101) ? v.conditionBatteryChargingCondition : null),
        }, session);
        watch('de.bmw.infotainment.KombiIF', {
            statusRangeTankStatus: v => {
                put('range', valid(v.range, 4095) ? v.range : null);
                put('fuel', valid(v.fluidLevelFuelTank, 255) ? v.fluidLevelFuelTank : null);
            },
        }, session);
        watch('de.bmw.infotainment.vehicle.TPMS', {
            statusTyrePressure: v => put('actual', v),
            statusTargetTyrePressure: v => put('target', v),
        }, session);
    }
    function snapshot() {
        const now = Date.now();
        function get(key) {
            const r = readings[key];
            if (r && r.at <= now && now - r.at < (key === 'outside' ? 120000 : 30000)) return r.value;
            readings[key] = null;
            return null;
        }
        const actual = get('actual'), target = get('target');
        const age = actual && target ? Math.floor((now - Math.min(readings.actual.at, readings.target.at)) / 1000) : null;
        return { soc12: get('soc12'), range: get('range'), fuel: get('fuel'), outside: get('outside'),
            tyres: pressures(actual, target, age) };
    }
    return { visible, snapshot };
}
module.exports = { auxiliary, pressures };
