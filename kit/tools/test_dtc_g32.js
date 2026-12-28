'use strict';
// In-memory archive, transport and MGU. Exercise the real render loop and text metrics.
const assert = require('assert');
const path = require('path');
const Module = require('module');
const fs = require('fs');
const {theme} = require('../runtime/themes');
const cov = require('../../apps/dtc_scanner/coverage');
const app = path.resolve(__dirname, '../../apps/dtc_scanner');
const old = { at: 1650000000000, demo: false, ecus: [{addr: 0x53, nrc: null, dtcs: []}] };
let saved = JSON.stringify(old), impl, tab, render, click, modeChanged, frame, reply;
let checks = 0;
const eq = (a, b) => { assert.strictEqual(a, b); checks++; };
const noop = () => {};
const disk = {
    readFileSync(name) { if (name.endsWith('last_scan.json')) return saved; throw Error('missing'); },
    writeFileSync(name, data) { if (name.endsWith('last_scan.json')) saved = data; }
};
class FakeDiag {
    async init() { this.available = false; return this; }
    async physical() { return null; }
    async functional(sid, params) {
        eq(sid, 0x19);
        if (reply instanceof Error) throw reply;
        if (params[0] === 0x17) return new Map([[0x59,[0x59,0x17,1,255,1,2,3,9]]]);
        return reply;
    }
}
const original = Module._load;
Module._load = function (req, parent, main) {
    if (req === './locale.json' && process.env.DTC_PREVIEW && parent.filename.endsWith('/runtime/i18n.js'))
        return require('../../dist/dtc_scanner/source/javascript/kit/locale.json');
    if (req === 'fs' && parent.filename.endsWith('/runtime/fonts.js')) return {
        readFileSync(name, encoding) {
            return fs.readFileSync(name.endsWith('/cyrillic.json') ?
                path.resolve(__dirname, '../localization/fonts/cyrillic-ru.json') : name, encoding);
        }
    };
    if (req === './kit/mgu') return { run: (i) => { impl = i; } };
    if (req === 'fs' && parent.filename === path.join(app, 'main.js')) return disk;
    if (req === './kit/diag') return Object.assign({}, require('../runtime/diag'), { Diag: FakeDiag });
    if (req.startsWith('./kit/')) return original.call(this, path.join(__dirname, '../runtime', req.slice(6)), parent, main);
    return original.call(this, req, parent, main);
};
const {Recorder} = require('../runtime/record');
let latest;
function preview(file) {
    if (!process.env.DTC_PREVIEW) return;
    const cv = new (require('../runtime/canvas').Canvas)(1600, 520);
    require('../runtime/record').play(latest.words(), cv);
    cv.roundRect(1200, 1, 200, 30, 8, '#412c17');
    cv.text('СТЕНД', 1300, 23, 21, '#ffc078', {align: 'center', font: 'label', literal: true});
    fs.writeFileSync(path.join(process.env.DTC_PREVIEW, file + '.png'), cv.png());
}
require(path.join(app, 'main.js'));
const settings = {demo: 'auto', scope: 'current', autoScan: false, info: true, plausibility: false};
const tick = () => new Promise((resolve) => setImmediate(resolve));
let own = true;
function canvas(w, h) {
    const cv = new Recorder(w, h), text = cv.text.bind(cv);
    cv.own = own;
    cv.labels = [];
    cv.text = (str, x, y, size, colour, opts) => {
        const width = text(str, x, y, size, colour, opts);
        const align = opts && opts.align;
        const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
        cv.labels.push({str: String(str), y, x: left, right: left + width});
        return width;
    };
    return cv;
}
const ctx = {
    dataDir: '/virtual', log: {info: noop, warn: noop, error: noop}, canvas, theme,
    settings: {get: (k) => settings[k], onChange: (fn) => { modeChanged = fn; }},
    signals: {watch: async () => ({shutdown: noop})},
    ui: {isVisible: () => true, text: noop, image: async (name, cv) => { frame = cv.labels; latest = cv; },
        onVisible: noop, onClick: (key, fn) => { if (key === 'BTN_SCAN') click = fn; }},
    onTab: (fn) => { tab = fn; }, onLayout: noop, onScroll: noop, hideButton: noop,
    loop: (name, fps, fn) => { render = fn; return {kick: noop}; }
};
const has = (s) => frame.some((r) => r.str.indexOf(s) >= 0);
async function show(i) {
    tab(i); await render();
    const rows = frame.filter((r) => r.y >= 120 && r.y <= 505);
    rows.forEach((a) => {
        assert(a.x >= 0 && a.right <= 1600, JSON.stringify(a));
        const overlap = rows.find((b) => a !== b && Math.abs(a.y - b.y) < 8 && a.right > b.x && b.right > a.x);
        assert(!overlap, JSON.stringify([a, overlap]));
    });
}
async function scan(result) { reply = result; click(); await tick(); await show(0); }
(async () => {
    eq(require(path.join(app, 'app.json')).settings.find((s) => s.key === 'demo').default, 'off');
    eq(cov.demo('auto'), false); eq(cov.demo('on'), true); eq(cov.demo('off'), false);
    eq(cov.read(old.ecus[0]), false);
    await impl.start(ctx); await tick(); await show(0);
    eq(has('Прошлый скан'), true);
    await show(1); eq(has('Нет данных о предупреждениях'), true);
    await scan(new Error('offline')); eq(has('Сбой · прошлый'), true); eq(has('DEMO'), false);
    await scan(new Map()); eq(saved, JSON.stringify(old));
    settings.info = false;
    await scan(new Map([[0x53, [0x7F, 0x19, 0x22]]]));
    eq(has('Память ошибок не прочитана'), true); eq(saved, JSON.stringify(old));
    await show(2); eq(has('NRC 22'), true); eq(has('Нет ответа'), true); eq(has('OK'), false);
    settings.info = true;
    await scan(new Map([[0x53, [0x59, 2, 255, 1, 2, 3, 9, 2, 3, 4, 8]], [0x6E, [0x59, 2, 255]], [0x6D, [0x59, 2, 255, 1]]]));
    const s = cov.summary(JSON.parse(saved));
    eq(s.read, 2); eq(s.unknown, 31); eq(s.info, 1); eq(s.active, 1); eq(s.stored, 2);
    eq(has('Активна'), true); eq(has('Сохранена'), true); eq(has('Фильтр 0C'), true);
    eq(frame.filter(r => r.str === 'Активна').length, s.active);
    eq(has('Инфо · активна'), true);
    preview('faults');
    await show(2); eq(has('Нет чтения'), true); eq(has('6E'), true); eq(has('53'), true);
    preview('coverage');
    own = false; await show(0); await show(2);
    settings.demo = 'on'; modeChanged(); await show(0); eq(has('Активна'), false);
    settings.demo = 'auto'; modeChanged(); await show(0); eq(has('Активна'), true);
    await scan(new Map([[0x53, [0x7F, 0x19, 0x22]], [0x6E, [0x59, 2, 255]]]));
    eq(has('ушло 2'), false);
    console.log('dtc G32: ' + checks + ' checks, layout checked in both modes');
})().catch((e) => { console.error(e); process.exitCode = 1; });
