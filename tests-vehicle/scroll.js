'use strict';
// No vehicle. Use the actual controller and Monitor with a synthetic process list.
const assert = require('assert');
const fs = require('fs'), path = require('path'), Module = require('module');
const G = require('../kit/runtime/gauges');
const { Display } = require('../kit/runtime/display');
const t = require('../kit/runtime/themes').theme();
const { menu } = require('../apps/g32_lab/screen');
const { SampleSampler } = require('../tests-monitor/sample');
// The Russian font atlas is only available after a localized preview build.
const stage = ['g32_lab', 'warmup'].map(id => path.resolve(__dirname, '../dist', id, 'source/javascript/kit'))
    .find(dir => fs.existsSync(path.join(dir, 'fonts/cyrillic.json')));
assert(stage, 'Build the Russian G32 Lab preview first');
const { Recorder } = require(path.join(stage, 'record'));

function lists() {
    const before = Date.now;
    let now = 10000;
    try {
        Date.now = () => now;
        for (const prefix of ['dtcScroll:', 'liveData:']) {
            for (const gap of [16, 250, 501, 2000]) {
                const key = prefix + gap, list = { y: 0, max: 120 };
                const draw = () => G.scrollPosition(key, list);
                assert.strictEqual(draw(), 0);
                now += gap;
                list.y = 70;
                let prev = draw();
                assert(prev > 0 && prev < 10, key + ' after idle ' + prev);
                for (let i = 0; i < 100; i++) {
                    now += 16;
                    const p = draw();
                    assert(p >= prev && p <= 70);
                    prev = p;
                }
                assert.strictEqual(prev, 70);
                now += 2000;
                list.y = 0;
                assert(draw() > 60);
                for (let i = 0; i < 12; i++) {
                    now += 250;
                    prev = draw();
                }
                assert.strictEqual(prev, 0);
                list.y = 70;
                now += 16;
                assert(draw() > 0);
                list.max = 0;
                assert.strictEqual(draw(), 0);
            }
        }
        // The original reset remains for telemetry.
        G.smooth('sensor', 0, 22);
        now += 501;
        assert.strictEqual(G.smooth('sensor', 70, 22), 70);
    } finally { Date.now = before; }
}

function strip() {
    const spec = require('../apps/g32_lab/app.json');
    let first;
    for (const text of ['Проверка', 'Запись включена', 'Только чтение']) {
        const c = new Recorder(1920, 720), page = {chrome:{}};
        G.frame(page, t, menu, 6, [{text:'G32 Lab  ' + spec.version}, {text, reserveText:'Запись включена'}]);
        G.header(c, t, 84, 0, 1256, 80, spec.title, menu, 6, page.chrome.tabs.badges, true, true);
        assert.strictEqual(c.tabRects.length, 7);
        if (!first) first = c.tabRects;
        assert.deepStrictEqual(c.tabRects, first);
    }
    console.log('Lab tab x:', first.map(r => Math.round(r.x)).join(','));
}

async function monitor() {
    const old = Module._load, noop = () => {};
    let app, tab, image, visibility;
    const d = Object.create(Display.prototype);
    Object.assign(d, {focusKey:'scroll', tickHandlers:[], buttons:()=>[], _tabList:()=>({tabs:[],sel:0}), log:{error:(tag,e)=>{throw e;}}});
    const proc = require('../apps/sys_monitor/procs');
    Module._load = function (req) {
        if (req === './kit/mgu') return {run: x => { app = x; }};
        if (req === './procs') return Object.assign({}, proc, {Sampler:SampleSampler});
        if (req === './kit/gauges') return G;
        if (req === './kit/canvas') return require('../kit/runtime/canvas');
        return old.apply(this, arguments);
    };
    try { require('../apps/sys_monitor/main'); } finally { Module._load = old; }
    const ctx = {
        spec:{title:'Сила ГУ'}, dataDir:'/virtual/data', theme:()=>t, log:{debug:noop, info:noop, warn:noop, error:d.log.error},
        ui:{isVisible:()=>true, onVisible:f=>{visibility=f;}, onClick:noop, image:(n,c)=>{image=c; d.pageScroll=c.scroll;}},
        settings:{get:k=>({group:true,interval:10})[k], onChange:noop},
        canvas:(w,h)=>Object.assign(new Recorder(w,h),{own:true}),
        loop:noop, onTab:f=>{tab=f;}, onScroll:f=>{d.onScroll=f;}
    };
    const turn = k => d._ccu({frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:0});
    const rows = () => image.targets.filter(q=>q.key.indexOf('row_')===0).map(q=>q.key);
    try {
        await app.start(ctx);
        await tab(2);
        const keys = rows();
        assert(keys.length >= 6);
        for (const k of [0,1,2,3,4,5,3,1]) {
            turn(k);
            assert.strictEqual(rows()[0], keys[k]);
        }
        d._scrollBy(45);
        assert.strictEqual(rows()[0], keys[1]);
        d._scrollBy(1);
        assert.strictEqual(rows()[0], keys[2]);
    } finally { if (visibility) visibility('MAIN',false); }
}

lists();
strip();
monitor().then(()=>console.log('Idle scroll, stable G32 Lab header, controller steps and touch OK'))
    .catch(e=>{console.error(e);process.exitCode=1;});
