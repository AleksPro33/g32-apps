'use strict';

// Getters are refreshed every 15 seconds. Allow two missed polls; check each source separately.
const MAX_AGE = 45000;
const idOf = value => {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
    const id = Number(value);
    return Number.isInteger(id) && id >= 0 && id < 65535 ? id : null;
};
function instrumentMessage(item, russian) {
    if (!item || typeof item !== 'object') return null;
    const value = item.cCListElement || item.cCMessageStruct ||
        (item.cCMessageWithSymbol && item.cCMessageWithSymbol.cCMessage) || item;
    const id = idOf(value.cCIdentifer !== undefined ? value.cCIdentifer : value.cCIdentifier);
    // A nonempty text can accompany the cluster's placeholder 0 or 65535.
    if (id === null || id === 0) return null;
    const name = (russian && /[А-Яа-яЁё]/.test(value.cCName) && value.cCName) || value.cCShortName || value.cCName;
    return {id, name: typeof name === 'string' ? name.trim() : '', color: value.cCColor};
}
function masterMessage(item) {
    if (!item || typeof item !== 'object') return null;
    const id = idOf(item.ccmId), state = item.activeState;
    if (id === null || [0, 1, 'AKTIV', 'INAKTIV'].indexOf(state) < 0) return null;
    return {id, active: state === 0 || state === 'AKTIV', ecu: item.requestorDiagAddr};
}
function snapshot(input, parse, at) {
    if (!Array.isArray(input)) return null;
    const rows = new Map();
    for (const item of input) {
        const row = parse(item);
        if (!row) return null;  // A malformed list cannot establish an all-clear.
        rows.set(row.id, row);
    }
    return {at, rows};
}
class CheckControl {
    constructor() { this.reset(); }
    reset() { this.master = null; this.list = null; this.message = null; }
    masterList(value, at) { this.master = snapshot(value, masterMessage, at); }
    instrumentList(value, at, russian) {
        this.list = null;
        if (!Array.isArray(value)) return;
        const rows = new Map();
        for (const item of value) {
            const row = instrumentMessage(item, russian);
            if (row) rows.set(row.id, row);
        }
        // An empty array is the cluster's empty list; an array containing only sentinels conveys no count.
        if (!value.length || rows.size) this.list = {at, rows};
    }
    instrumentEvent(value, at, russian) {
        const row = instrumentMessage(value, russian);
        this.message = row ? {at, row} : null;
    }
    fresh(sample, now) { return !!sample && now >= sample.at && now - sample.at <= MAX_AGE; }
    freshness(now) {
        return (this.fresh(this.master, now) ? 4 : 0) + (this.fresh(this.list, now) ? 2 : 0) +
            (this.fresh(this.message, now) ? 1 : 0);
    }
    view(now) {
        const bits = this.freshness(now);
        const list = bits & 2 ? this.list.rows : null;
        const message = bits & 1 ? this.message.row : null;
        if (bits & 4) {
            const rows = Array.from(this.master.rows.values()).filter(m => m.active).map(m => {
                const label = list && list.get(m.id), detail = message && message.id === m.id && message;
                return Object.assign({}, m, {name: (detail && detail.name) || (label && label.name),
                    color: (detail && detail.color) || (label && label.color)});
            });
            return {source: 'master', rows};
        }
        if (list) return {source: 'list', rows: Array.from(list.values())};
        if (message) return {source: 'message', rows: [message]};
        return {source: 'unknown', rows: []};
    }
}
module.exports = {CheckControl, MAX_AGE};
