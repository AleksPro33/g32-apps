'use strict';
const fs = require('fs');
const {iface: CLIMATE, keys: HEATING} = require('./receiver');
const {channels} = require('./passive');
const PATH = '/etc/oap/someip/someip-interfaces.json';
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_ROWS = 32768;
const GROUPS = ['Сиденья', 'Климат', 'Свет', 'Движение', 'Кузов', 'Прочее'];
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Names are hints for browsing, never a source of permissions.
function group(iface, name) {
    const key = iface + '.' + name;
    if (/seat|massage|lumbar|backrest/i.test(key)) return 'Сиденья';
    if (/climate|aircond|hvac|defrost|heating|exteriortemperature/i.test(key)) return 'Климат';
    if (/light|lamp|beam|turnindicator|illumination/i.test(key)) return 'Свет';
    if (/chassis|driving|speed|brake|gear|powertrain|steeringangle|acceleration|rpm|velocity/i.test(key)) return 'Движение';
    if (/body|door|window|roof|mirror|tailgate|lock|wiper/i.test(key)) return 'Кузов';
    return 'Прочее';
}

function rights(field) {
    if (!object(field)) return 0;
    const valid = value => object(value) || value === true || (Number.isInteger(value) && value > 0);
    return (own(field, 'getter') && valid(field.getter) ? 1 : 0) |
        (own(field, 'notifier') && valid(field.notifier) ? 2 : 0);
}

// Check each profile interface once, with a stricter notification requirement for background fields.
function profile(signals) {
    const cache = Object.create(null);
    return channels.map(({iface,field})=>{
        if (!own(cache,iface)) {
            try { cache[iface]=signals.loadConfig(iface).fields; }
            catch (_) { cache[iface]=null; }
        }
        const fields=cache[iface];
        const def=Array.isArray(fields)?fields.find(f=>object(f)&&f.name===field):
            object(fields)&&own(fields,field)?fields[field]:null;
        return rights(def)&(iface===CLIMATE&&HEATING.includes(field)?3:2);
    });
}

function row(iface, name, flags, access) {
    const index = channels.findIndex(q=>q.iface===iface&&q.field===name);
    return {iface, name, read: !!(flags & 1), notify: !!(flags & 2),
        allowed: index >= 0 && !!(flags & access[index]), group: group(iface, name)};
}

function priority(item) {
    const index = item.iface === CLIMATE ? HEATING.indexOf(item.name) : -1;
    return index >= 0 ? index : HEATING.length + GROUPS.indexOf(item.group);
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function inspect(db, access) {
    if (!object(db) || !object(db.interfaces)) return {state: 'format'};
    const rows = [];
    let interfaces = 0;
    for (const iface of Object.keys(db.interfaces)) {
        const service = db.interfaces[iface];
        if (!iface || !object(service) || !service.fields || typeof service.fields !== 'object') continue;
        const fields = service.fields;
        const seen = new Set();
        for (const key of Object.keys(fields)) {
            const field = fields[key], flags = rights(field);
            if (!flags) continue;
            const name = Array.isArray(fields) ? field.name : key;
            if (!name || typeof name !== 'string' || seen.has(name)) continue;
            if (rows.length >= MAX_ROWS || iface.length > 512 || name.length > 512) return {state: 'large'};
            seen.add(name);
            rows.push(row(iface, name, flags, access));
        }
        if (seen.size) interfaces++;
    }
    rows.sort((a, b) => priority(a) - priority(b) || compare(a.iface, b.iface) || compare(a.name, b.name));
    return {state: 'ok', interfaces, rows};
}

function reason(err) {
    if (err.code === 'ENOENT') return 'missing';
    if (err.code === 'EACCES' || err.code === 'EPERM') return 'denied';
    return 'error';
}

function load(signals, callback, io = fs, parse = inspect) {
    let finished = false;
    function finish(state, text) {
        if (finished) return;
        finished = true;
        const access = parse === inspect ? profile(signals) : null;
        let result;
        if (state === 'ok') {
            try { result = parse(JSON.parse(text), access); }
            catch (_) { result = {state: 'format'}; }
            state = result.state;
        }
        if (state !== 'ok') result = {state, interfaces: 0,rows:[]};
        callback(result);
    }
    let stream;
    io.stat(PATH, (err, stat) => {
        if (finished) return;
        if (err) return finish(reason(err));
        if (!stat.isFile() || stat.size <= 0) return finish('format');
        if (stat.size > MAX_BYTES) return finish('large');
        // Inclusive end permits one overflow byte if the file grows after stat.
        stream = io.createReadStream(PATH, {encoding: 'utf8', start: 0, end: MAX_BYTES});
        let text = '';
        stream.on('error', error => finish(reason(error)));
        stream.on('data', chunk => { text += chunk; });
        stream.on('end', () => finish(stream.bytesRead > MAX_BYTES ? 'large' : 'ok', text));
        stream.on('close', () => finish('error'));
    });
    return () => {
        finished = true;
        if (stream && stream.destroy) stream.destroy();
    };
}

module.exports = {load, rights};
