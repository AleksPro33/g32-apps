'use strict';
// Use the very same Vehicle2 subscription for the strict video gate and
// the battery check. Unknown speed is not proof the battery is charging.
function time() {
    const hr = process.hrtime();
    return { wall: Date.now(), mono: hr[0] * 1000 + hr[1] / 1e6 };
}
function recent(now, last, limit) {
    if (!last) return false;
    const a = now.wall - last.wall, b = now.mono - last.mono;
    return a >= 0 && b >= 0 && Math.max(a, b) <= limit;
}
function monitor(ctx, log, Parked, now) {
    now = now || time;
    let speedAt = null, chargeAt = null, charge = null;
    const signals = {
        watch(iface, instance, handlers, logger, options) {
            return ctx.signals.watch(iface, instance, {
                statusCarSpeed2(v) {
                    const raw = v && v.speedVehicleCentreOfGravity;
                    if (!Number.isFinite(raw) || raw < 0 || raw >= 65535) { speedAt = null; return; }
                    speedAt = now();
                    handlers.statusCarSpeed2(v);
                }
            }, logger, options).catch(() => ({ error: 'Speed unavailable' }));
        }
    };
    const gate = Parked.watch({signals}, log, {strict:true, now:() => now().wall});
    ctx.signals.watch('de.bmw.infotainment.vehicle.CDS', '1', {
        statusBattery2(v) {
            const raw = v && v.conditionBatteryChargingCondition;
            if (!Number.isFinite(raw) || raw <= 0 || raw > 100) { chargeAt = null; return; }
            chargeAt = now(); charge = raw;
        }
    }, log, {pollMs:10000}).catch(() => log.warn('Battery unavailable'));
    function movement() {
        if (!recent(now(), speedAt, Parked.STALE_MS)) { speedAt = null; return null; }
        return gate.moving();
    }
    function state() {
        if (!recent(now(), chargeAt, 25000)) chargeAt = null;
        return { moving:movement(), charge:chargeAt ? charge : null };
    }
    function guard(limit) {
        const s = state();
        if (!limit || s.moving === true) return null;
        if (s.charge === null) return 'unknown';
        return s.charge < limit ? 'pause' : s.charge < limit + 5 ? 'warn' : null;
    }
    return {state, guard, moving:() => movement() !== false};
}
module.exports = {monitor};
