'use strict';
// On-wire schema shared with the G32 Comfort app. Accepts JSON values only.
const axes = ['SLV','SHV','LNV','SNV','KHV','STV','LBV','LKV'];
const wheel = ['HGT','LEN'];
const modes = ['1','2','3','4','5','6','7','8','9','10'];
const zone = /^(dash|doors|footwell|console|seats|roof)(\.(line|top|decor|bottom|other))?$/;
const sides = ['driver', 'passenger'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const keys = (value, expected) => object(value) && Object.keys(value).length === expected.length &&
    expected.every(key => own(value, key));
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const rgb = value => Array.isArray(value) && value.length === 3 && value.every(n => integer(n, 0, 255));

function validAmbient(a) {
    return keys(a, ['on', 'follow', 'bright', 'rgb', 'zones', 'modes']) &&
        typeof a.on === 'boolean' && typeof a.follow === 'boolean' && integer(a.bright, 5, 100) && rgb(a.rgb) &&
        object(a.zones) && Object.keys(a.zones).every(k => {
            const z = a.zones[k];
            return zone.test(k) && ((keys(z, ['off']) && z.off === true) || (keys(z, ['rgb']) && rgb(z.rgb)));
        }) && keys(a.modes, ['on', 'rgb']) && typeof a.modes.on === 'boolean' &&
        keys(a.modes.rgb, modes) &&
        Object.keys(a.modes.rgb).every(k => a.modes.rgb[k] === null || rgb(a.modes.rgb[k]));
}
function validPosition(p, side) {
    if (p === null) return true;
    if (!object(p) || !axes.some(axis => own(p, axis))) return false;
    return Object.keys(p).every(k => {
        if (k === 'wheel') return side === 'driver' && keys(p.wheel, wheel) &&
            wheel.every(axis => integer(p.wheel[axis], 1, 65534));
        return axes.includes(k) && integer(p[k], 8192, 57344);
    });
}
function validData(d) {
    return keys(d, ['ambient', 'memories', 'exit']) && validAmbient(d.ambient) &&
        keys(d.memories, sides) && keys(d.exit, sides) && sides.every(s => {
            const slots = d.memories[s];
            return Array.isArray(slots) && slots.length === 3 && slots.every(p => validPosition(p, s)) &&
                validPosition(d.exit[s], s);
        });
}
module.exports = { validData, validAmbient, validPosition };
