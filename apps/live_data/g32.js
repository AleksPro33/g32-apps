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
    if (id === 'oil' || id === 'coolant' || /^pt?[FR][LR]$/.test(id)) return 25000;
    return /^(rpm|speed|gear|gearDisp|torque|power|torquePct|powerPct|boost|pedal|gLong|gLat|yaw|pitch|roll|steer|braking)$/.test(id) ? 5000 : 60000;
}

function demoEnabled(value) { return value === 'on'; } // legacy Auto is live-only

// CDS is shared by the two overview screens. Never override it with an older OBD response.
function engineReading(id, cds, obd, now) {
    const rpm = id === 'rpm';
    const valid = x => x && Number.isFinite(x.n);
    const hasCds = valid(cds) && fresh(cds, now, signalAge(id));
    if (valid(obd) && fresh(obd, now, rpm ? 2000 : 10000) &&
        (!hasCds || (obd.t > cds.t && !fresh(cds, now, rpm ? 1000 : 10000)))) {
        return { n: obd.n, source: 'OBD' };
    }
    return hasCds ? { n: cds.n, source: 'CDS' } : { n: null, source: null };
}

// Keep known PIDs usable if a later bitmap timed out. Resume from that
// bitmap only, and never query a PID until its support bit was received.
async function probePids(u, ask) {
    const have = (u.obd || []).slice();
    for (let base = u.obdBase || 0; base <= 0xC0; base += 0x20) {
        u.obdBase = base;
        u.obdRetry = Date.now() + 15000;
        const r = await ask(base);
        if (!r || r[0] !== 0x41 || r[1] !== base || r.length < 6) {
            u.obdRetry = Date.now() + (r === undefined ? 1000 : 15000);
            return false;
        }
        for (let i = 0; i < 32; i++) if (r[2 + (i >> 3)] & (0x80 >> (i & 7))) have.push(base + 1 + i);
        u.obd = have;
        if (have.indexOf(base + 0x20) < 0) break;
        u.obdBase = base + 0x20;
    }
    u.obdRetry = 0;
    return true;
}

// Aggregate delivery intervals in memory. Do not retain payloads, VIN or trip data.
function cadence() {
    let rows = Object.create(null);
    function feed(key, t) {
        const r = rows[key];
        if (!r || t < r.last) { rows[key] = { first:t, last:t, count:1, max:0 }; return; }
        r.max = Math.max(r.max, t - r.last);
        r.last = t;
        r.count++;
    }
    function flush() {
        const batch = rows;
        rows = Object.create(null);
        return Object.keys(batch).map(k => {
            const r = batch[k];
            return k + '=' + r.count + (r.count > 1 ? '/' + Math.round((r.last-r.first)/(r.count-1)) + '/' + r.max : '');
        }).join(' ');
    }
    return {feed, flush};
}

function obdInterval(key) {
    if (key === 'OBD 0C') return 500;
    if (key === 'OBD 05') return 5000;
    if (key === 'OBD 42') return 2000;
    return 1000;
}

module.exports = { engineCatalog, fresh, signalAge, demoEnabled, engineReading, probePids, cadence, obdInterval };
