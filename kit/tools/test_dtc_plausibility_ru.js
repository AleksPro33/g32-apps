'use strict';
// Exercise all three pages with the real demo, recording visible labels and graph axes.
const assert = require('assert');
const path = require('path');
const Module = require('module');
const kit = path.resolve(__dirname, '../runtime');
const original = Module._load;
let language = 'ru';
let labels = [];
const noop = () => {};
const gauges = {
    panel: (cv, t, x, y, w, h, title) => { if (title) labels.push(title); },
    pill: (cv, t, x, y, w, h, title) => labels.push(title),
    chart: (cv, t, x, y, w, h, o) => {
        if (o.xFmt) labels.push(o.xFmt(o.xMin), o.xFmt(0));
        if (o.yFmt) labels.push(o.yFmt(o.yMin));
        return { X: () => 0, Y: () => 0 };
    },
    niceStep: () => 1, clamp: (v, min, max) => Math.min(max, Math.max(min, v))
};
Module._load = function (request, parent, isMain) {
    if (request === './kit/mgu') return { run: noop };
    if (request === './kit/i18n') return { getLanguage: () => language };
    if (request === './kit/gauges') return gauges;
    if (request.indexOf('./kit/') === 0) request = path.join(kit, request.slice(6));
    return original.call(this, request, parent, isMain);
};
const demo = require('../../apps/dtc_scanner/main')._makePlausibilityDemo(7200000);
const view = require('../../apps/dtc_scanner/plausibility_view');
Module._load = original;
const cv = { textWidth: (s, size) => s.length * size / 2, text: (s) => labels.push(s),
    circle: noop, roundRect: noop, fillRect: noop };
function page(i) {
    labels = [];
    view.draw(cv, {}, i, demo, { now: demo.now, demo: true });
    return labels.join(' ');
}
const pages = [page(0), page(1), page(2)];
pages.forEach((s) => assert(!/[a-z]{2}/i.test(s), s));
assert(/Масло .*ниже антифриза/.test(pages[0]));
assert(/Ускорение: пауза/.test(pages[0]));
assert(/Расхождения за последние 30 минут/.test(pages[1]));
assert(/Для сверки оставьте сканер открытым/.test(pages[2]));
language = 'en';
assert(/below the coolant/.test(page(0)));
assert(/cannot say which one is wrong/.test(page(2)));
console.log('Plausibility demo: Russian checks, history and help; English control passed');
