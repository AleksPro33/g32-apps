'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const {load} = require('../apps/g32_lab/catalog');
const {channels}=require('../apps/g32_lab/passive');
const eq = assert.deepStrictEqual;
const path = '/etc/oap/someip/someip-interfaces.json';
const limit = 24 * 1024 * 1024;
const climate = 'de.bmw.infotainment.climate.Climate';
const names = ['DR', 'PS', 'DRR', 'PSR'].map(side => 'statusSeatHeating' + side);
const [dr, ps, drr, psr] = names;
const read = {getter: {}}, notify = {notifier: true}, both = {getter: 1, notifier: {}};
const config = {fields: {[dr]: both, [ps]: read, [drr]: notify, [psr]: {setter: {}}, other: both}};
const db = {interfaces: {
    'de.bmw.body.Door': {fields: {lockState: read}},
    'de.bmw.chassis.Motion': {fields: {speed: notify}},
    'de.bmw.body.Light': {fields: {beam: both}},
    [climate + '2']: {fields: {[dr]: both}},
    [climate]: {fields: {[psr]: both, [drr]: notify, [ps]: notify, [dr]: both, other: read}},
    Misc: {fields: [{name: 'Z', getter: true}, {name: 'A', notifier: 1}, {name: 'A', notifier: 1}, null]},
    Skipped: {fields: {write: {setter: true}, invalid: {getter: [], notifier: -1}}, methods: {get: {}}}
}};

// No real file access, signal subscriptions or data requests.
function run(state, options = {}) {
    const stream = new EventEmitter(), calls = [], results = [];
    const text = options.text === undefined ? JSON.stringify(db) : options.text;
    const io = {
        stat(p, done) {
            eq(p, path);
            done(options.error && {code: options.error}, {
                isFile: () => !options.directory, size: options.size === undefined ? text.length : options.size
            });
        },
        createReadStream(p, opts) {
            eq(p, path);
            eq(opts, {encoding: 'utf8', start: 0, end: limit});
            stream.bytesRead = options.bytes || text.length;
            return stream;
        }
    };
    const signals = {loadConfig(iface) {
        calls.push(iface);
        if (options.missingConfig) throw Error('missing');
        return options.config || config;
    }};
    load(signals, result => results.push(result), io);
    if (options.noRead) eq(stream.listenerCount('data'), 0);
    else {
        if (options.failure) stream.emit('error', {code: options.failure});
        if (options.closed) stream.emit('close');
        stream.emit('data', text.slice(0, 5));
        stream.emit('data', text.slice(5));
        stream.emit('end');
        stream.emit('close');
    }
    eq(calls,Array.from(new Set(channels.map(q=>q.iface))));
    eq(results.length, 1);
    const result = results[0];
    eq(result.state, state);
    if (state !== 'ok') {
        eq(result.interfaces, 0);
        eq(result.rows.map(r => r.name),channels.map(q=>q.field));
    }
    return result;
}

const {interfaces, rows} = run('ok');
eq(interfaces, 6);
eq(rows.map(r => r.name), names.concat([dr, 'other', 'beam', 'speed', 'lockState', 'A', 'Z']));
eq(rows.slice(4).map(r => r.group), ['Сиденья', 'Климат', 'Свет', 'Движение', 'Кузов', 'Прочее', 'Прочее']);
eq(rows[0], {iface: climate, name: dr, read: true, notify: true, allowed: true, group: 'Сиденья'});
eq(rows.filter(r => r.allowed).map(r => r.name), [dr, drr]);
assert(!run('ok', {missingConfig: true}).rows.some(r => r.allowed));
eq(run('ok', {config: {fields: [{name: ps, notifier: {}}]}}).rows.filter(r => r.allowed).map(r => r.name), [ps]);
eq(run('ok', {text: '{"interfaces":{}}'}).rows, []);

// Exercise the full Hunter list using synthetic getter/notifier metadata.
const hunter = require('../apps/live_data/hunter_fields').fields;
const catalog = {interfaces: {}};
for (const iface of Object.keys(hunter)) {
    const table = {};
    for (const name of hunter[iface]) table[name] = both;
    catalog.interfaces[iface] = {fields: table};
}
const full = run('ok', {text: JSON.stringify(catalog)});
eq(full.interfaces, Object.keys(hunter).length);
eq(full.rows.length, Object.keys(hunter).reduce((n, iface) => n + hunter[iface].length, 0));
eq(full.rows.slice(0, 4).map(r => r.name), names);

const fallback = run('missing', {error: 'ENOENT', noRead: true});
eq(fallback.rows.filter(r=>names.includes(r.name)).map(r => [r.read, r.notify, r.allowed]),
    [[true, true, true], [true, false, true], [false, true, true], [false, false, false]]);
assert(run('denied', {error: 'EACCES', noRead: true, missingConfig: true}).rows.every(r => !r.allowed && !r.read && !r.notify));
run('denied', {failure: 'EPERM'});
run('error', {failure: 'EIO'});
run('error', {closed: true});
run('format', {directory: true, noRead: true});
run('format', {size: 0, noRead: true});
run('format', {text: 'not JSON'});
run('format', {text: '{"interfaces":[]}'});
run('large', {size: limit + 1, noRead: true});
run('large', {size: limit, bytes: limit + 1});
run('large', {text: JSON.stringify({interfaces: {Test: {fields: {['a'.repeat(513)]: read}}}})});
const fields = {};
for (let i = 0; i <= 32768; i++) fields['f' + i] = read;
run('large', {text: JSON.stringify({interfaces: {Test: {fields}}})});
console.log('OK: catalog, fallback, size limits, '+full.interfaces+' services and '+full.rows.length+' simulated fields.');
