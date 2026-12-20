'use strict';

// Local descriptive thresholds only. No raw samples enter a saved summary.
const MAX_GAP = 3000, STILL = 1, REARM = 5, STOP_MS = 2000;
const ACCEL = 2.5, BRAKE = 3, RELEASE = 1;
const totals = ['distanceKm', 'movingMs', 'stoppedMs', 'stops', 'hardAccel', 'hardBrake', 'assessedMs'];

function merge(sessions) {
    const result = {distanceKm: 0, movingMs: 0, stoppedMs: 0, stops: 0,
        hardAccel: 0, hardBrake: 0, assessedMs: 0, maxKmh: 0, meanKmh: 0};
    for (const s of sessions) {
        if (!s || !Number.isFinite(s.maxKmh) || s.maxKmh < 0 || s.maxKmh > 300 ||
            !totals.every(k => Number.isFinite(s[k]) && s[k] >= 0)) continue;
        for (const k of totals) result[k] += s[k];
        result.maxKmh = Math.max(result.maxKmh, s.maxKmh);
    }
    if (result.movingMs) result.meanKmh = result.distanceKm * 3600000 / result.movingMs;
    return result;
}

function create() {
    const data = merge([]);
    let last = null, start = null, episode = 0, armed = false, stillMs = 0;
    function gap() {
        last = start = null;
        episode = stillMs = 0;
        armed = false;
    }

    // A one-second baseline damps speed quantisation at high message rates.
    // Count each sustained episode once, with hysteresis before re-entry.
    function assess(point) {
        const dt = point.t - start.t;
        if (dt < 1000) return;
        if (dt > MAX_GAP) {
            start = last;
            if (point.t - start.t < 1000) return;
        }
        const elapsed = point.t - start.t;
        if (point.moving > start.moving) {
            data.assessedMs += point.moving - start.moving;
            const a = (point.v - start.v) * 1000 / (3.6 * elapsed);
            if (a >= ACCEL) {
                if (episode !== 1) data.hardAccel++;
                episode = 1;
            } else if (a <= -BRAKE) {
                if (episode !== -1) data.hardBrake++;
                episode = -1;
            } else if (episode * a <= RELEASE) episode = 0;
        } else episode = 0;
        start = point;
    }

    function sample(t, v) {
        if (!Number.isFinite(t) || !Number.isFinite(v) || v < 0 || v > 300) return gap();
        if (last && t === last.t) return;
        if (last && (t < last.t || t - last.t > MAX_GAP)) gap();
        const point = {t, v, moving: data.movingMs};
        if (!last) {
            last = start = point;
            armed = v >= REARM;
            return;
        }
        const dt = t - last.t;
        // Allow 2 km/h of quantisation on top of a 12 m/s² plausibility limit.
        // Reject the spike itself, including it neither in distance nor peak.
        if (Math.abs(v - last.v) > 2 + 12 * 3.6 * dt / 1000 ||
            Math.abs(v - start.v) > 2 + 12 * 3.6 * (t - start.t) / 1000) return gap();
        data.maxKmh = Math.max(data.maxKmh, v, last.v);
        if (last.v <= STILL && v <= STILL) {
            data.stoppedMs += dt;
            stillMs += dt;
            if (armed && stillMs >= STOP_MS) {
                data.stops++;
                armed = false;
            }
        } else {
            stillMs = 0;
            if (v >= REARM) armed = true;
            data.movingMs += dt;
            point.moving = data.movingMs;
            data.distanceKm += (last.v + v) * dt / 7200000;
        }
        assess(point);
        last = point;
    }
    return {sample, gap, summary: () => merge([data])};
}

module.exports = {create, merge};
