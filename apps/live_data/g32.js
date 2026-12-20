'use strict';

// G32 630d, pre-LCI. A matching address alone cannot select an engine layout.
function engineCatalog(index, variant, demo, available) {
    if (demo) return available('DME8FF_R') ? 'DME8FF_R' : null;
    if (index !== '0F1FE8' || variant !== 'D83BX7C0') return null;
    return available(variant) ? variant : null;
}

function fresh(sample, now, limit) {
    return !!sample && Number.isFinite(sample.t) && sample.t <= now && now - sample.t < limit;
}

// These are display limits, not guarantees about the ECU's sampling frequency.
function signalAge(id) {
    return /^(rpm|speed|gear|gearDisp|torque|power|torquePct|powerPct|boost|pedal|gLong|gLat|yaw|pitch|roll|steer|braking)$/.test(id) ? 5000 : 60000;
}

function demoEnabled(value) { return value === 'on'; } // legacy Auto is live-only

module.exports = { engineCatalog, fresh, signalAge, demoEnabled };
