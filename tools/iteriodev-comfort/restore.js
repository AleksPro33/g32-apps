'use strict';
// The restore path has no transport, actuator, or shell interface.
const fs = require('fs');
const path = require('path');
const amb = require('./ambient');
const { validData } = require('./transfer-schema');
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const ks = Object.keys(a);
    return ks.length === Object.keys(b).length && ks.every(k => own(b, k) && same(a[k], b[k]));
}
const emptySide = () => ({driver:null, passenger:null});
function profile(d) {
    return {ambient:d.ambient, memories:d.memories, exit:d.exit, pre:emptySide(), out:emptySide(), room:null,
        settings:{easyExit:false}};
}
function emptyProfile() {
    return profile({ambient:amb.settings(), memories:{driver:[null,null,null], passenger:[null,null,null]}, exit:emptySide()});
}
function diskProfile(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
}
function syncPath(file) {
    const fd = fs.openSync(file, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
let sequence = 0;
// All clients share one event loop. Verify the small staged file and parking signal again just before rename.
// If confirmation fails after rename, disallow stale in-memory saves until the service reloads its file.
function apply(q, current, file, guard, uncertain) {
    if (!q || Object.keys(q).length !== 3 || q.op !== 'restoreG32' || typeof q.id !== 'string' ||
        q.id.length !== 16 || !/^[0-9a-f]+$/i.test(q.id) || !validData(q.data)) return 'invalid';
    const blocked = guard();
    if (blocked) return blocked;
    const next = profile(q.data), empty = emptyProfile(), allowed = d => same(next, d) || same(empty, d);
    if (!allowed(current)) return 'occupied';
    let temp, committed = false;
    try {
        const disk = diskProfile(file);
        if (disk !== undefined && !allowed(disk)) return 'occupied';
        // A retransmission does not replace the file or change its identity. An older
        // ordinary save may not have synced it, so still confirm durable storage.
        if (same(next, current) && same(next, disk)) {
            syncPath(file);
            syncPath(path.dirname(file));
            return same(next, diskProfile(file)) ? guard() : 'storage';
        }
        const bytes = JSON.stringify(next);
        const candidate = file + '.restore-' + process.pid + '-' + (++sequence);
        const fd = fs.openSync(candidate, 'wx', 0o600);
        temp = candidate;
        try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
        finally { fs.closeSync(fd); }
        if (fs.readFileSync(temp, 'utf8') !== bytes) return 'storage';
        const beforeRename = diskProfile(file);
        if (beforeRename !== undefined && !allowed(beforeRename)) return 'occupied';
        const stop = guard();
        if (stop) return stop;
        fs.renameSync(temp, file);
        committed = true;
        temp = null;
        syncPath(path.dirname(file));
        if (fs.readFileSync(file, 'utf8') !== bytes) throw Error('readback mismatch');
        Object.assign(current, next);
        return null;
    } catch (e) {
        if (committed) uncertain();
        return 'storage';
    } finally {
        if (temp) { try { fs.unlinkSync(temp); } catch (e) { /* private stale stage */ } }
    }
}
module.exports = { apply, emptyProfile };
