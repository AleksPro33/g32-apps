'use strict';
// Observed mirror indications only. A partial interval does not establish a new activation.
const fs = require('fs');
const path = require('path');
const LIMIT = 100;
const validTime = at => Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000;
const active = raw => Number.isInteger(raw) && raw >= 1 && raw <= 4;

function read(file) {
    try { return fs.readFileSync(file, 'utf8'); }
    catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
    }
}

function decode(text) {
    const data = JSON.parse(text);
    const count = { left: 0, right: 0 };
    if (!data || data.version !== 1 || !Array.isArray(data.rows) ||
        !data.rows.every(r => r && validTime(r.at) && active(r.level) &&
            typeof r.partial === 'boolean' && (r.side === 'left' || r.side === 'right') &&
            ++count[r.side] <= LIMIT)) throw new Error('Invalid mirror history');
    return data.rows;
}

function replace(file, text) {
    const temp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
        try {
            fs.writeFileSync(fd, text);
            fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
        fs.renameSync(temp, file);
    } catch (e) {
        try { fs.unlinkSync(temp); } catch (_) { /* preserve the original error */ }
        throw e;
    }
}

function create(dataDir) {
    const file = dataDir ? path.join(dataDir, 'blind_history.json') : null;
    const h = { rows: [], error: null, sample, gap, flush };
    // null = no continuous observation, 0 = observed OFF, row = ongoing indication.
    const current = { left: null, right: null };
    let saved = null, dirty = false, blocked = false;
    if (file) {
        try {
            saved = read(file);
            if (saved !== null) h.rows = decode(saved);
        } catch (e) {
            blocked = true; // Keep recording in memory without replacing an unreadable archive.
            h.error = e;
        }
    }

    function gap() { current.left = current.right = null; }

    function observe(side, raw, at) {
        if (!active(raw)) {
            current[side] = raw === 0 ? 0 : null;
            return;
        }
        const row = current[side];
        if (row) {
            if (raw > row.level) {
                row.level = raw;
                dirty = true;
            }
            return;
        }
        current[side] = { at, side, level: raw, partial: row === null };
        h.rows.unshift(current[side]);
        dirty = true;
        let count = 0;
        for (let i = 0; i < h.rows.length; i++) {
            if (h.rows[i].side === side && ++count > LIMIT) {
                h.rows.splice(i, 1);
                break;
            }
        }
    }

    function sample(leftRaw, rightRaw, nowMs) {
        if (!validTime(nowMs)) return gap();
        observe('left', leftRaw, nowMs);
        observe('right', rightRaw, nowMs);
    }

    function flush() {
        if (!file || blocked || !dirty) return;
        try {
            if (read(file) !== saved) throw new Error('Mirror history changed on disk');
            const text = JSON.stringify({ version: 1, rows: h.rows });
            replace(file, text);
            saved = text;
            dirty = false;
            h.error = null;
        } catch (e) { h.error = e; } // Leave dirty for retry after transient write errors.
    }

    return h;
}

module.exports = { create };
