'use strict';
// No transport here. Only the visible dashboard may ask the shared pump for a job.
const B57 = require('./b57');
const sootRow = B57.summary([]).find(r => r.key === '44BE');
// Same B57 profile and state priority as apps/dpf. Only the mode bit proves activity.
const modeRow = {key:'467E', e:{id:0x467E}, bytes:4, k:1, o:0};
const requestRow = {key:'44BB', e:{id:0x44BB}, bytes:1, k:1, o:0};
const fresh = (r, now, ms) => r && r.ok && now >= r.t && now - r.t < ms ? r.n : null;
function regeneration(data, now) {
    const mode = fresh(data[modeRow.key], now, 20000);
    if (mode === null) return null;
    if (mode & 2) return 'active';
    const request = fresh(data[requestRow.key], now, 20000);
    return request === null || request > 6 ? null : request >= 4 ? 'requested' : 'idle';
}

function create(B1 = require('./kit/gszfb1')) {
    let egs, dde, pending, atf, nextAt, did, first, moved;
    function reset() {
        egs = dde = pending = atf = first = null;
        moved = false;
        nextAt = 0;
        did = 0x6000;
    }
    reset();
    function sync(units) {
        const box = units.find(u => !u.demo && u.addr === 0x18 && u.index === B1.index && u.variant === 'GSZFB1');
        const engine = units.find(B57.matches);
        if (box !== egs || engine !== dde) {
            if (box !== egs) reset();
            else if (pending && pending.addr === 0x12) pending = null;
            egs = box;
            dde = engine;
        }
    }
    function next(units, now) {
        sync(units);
        if (pending || !Number.isFinite(now)) return null;
        if (egs && !egs.silent && did && now >= nextAt) {
            nextAt = now + 10000;
            pending = {addr: egs.addr, did};
        } else if (dde && !dde.silent) {
            const data = dde.b57 || {};
            const mode = fresh(data[modeRow.key], now, 10000);
            for (const row of [sootRow,modeRow,requestRow]) {
                if (row === requestRow && (mode === null || (mode & 2))) continue;
                const r = data[row.key], interval = row === sootRow ? 30000 : 10000;
                if (r && now >= r.t && now - r.t < interval) continue;
                if (!B57.due(r, now)) continue;
                pending = {addr:dde.addr, did:row.e.id};
                break;
            }
        }
        return pending;
    }
    function accept(job, reply, now) {
        if (!pending || pending !== job) return;
        pending = null;
        if (reply === undefined || !Number.isFinite(now)) return;
        if (job.addr === 0x12) {
            // Share the result and unsupported-channel state with the B57 engine page.
            if (!dde.b57) dde.b57 = {};
            const row = [sootRow, modeRow, requestRow].find(r=>r.e.id === job.did);
            const result = B57.sample(row, reply, now);
            const previous = dde.b57[requestRow.key];
            if (row === modeRow && previous && previous.ok && (!result.ok || (result.n & 2)))
                delete dde.b57[requestRow.key];
            dde.b57[row.key] = result;
            return;
        }
        const sample = B1.decode(did === 0x6000 ? '6000' : 'DA12', reply);
        atf = null;
        if (!sample.ok) {
            const nrc = reply && reply.length === 3 && reply[0] === 0x7f && reply[1] === 0x22 ? reply[2] : null;
            if (nrc === 0x33) did = null;
            else if ([0x11, 0x12, 0x31].includes(nrc)) did = did === 0x6000 ? 0xDA12 : null;
            else nextAt = now + 30000;
            return;
        }
        const n = sample.values[0];
        if (did === 0xDA12) {
            if (first === null) first = n;
            if (n !== first) moved = true;
            if (!moved) return;
        }
        atf = {ok: true, n, t: now};
    }
    function values(units, now) {
        sync(units);
        return {
            atf: egs && !egs.silent ? fresh(atf, now, 20000) : null,
            soot: dde && !dde.silent && dde.b57 ? fresh(dde.b57[sootRow.key], now, 60000) : null,
            regen: dde && !dde.silent && dde.b57 ? regeneration(dde.b57, now) : null,
        };
    }
    return {next, accept, values, reset};
}

module.exports = {create};
