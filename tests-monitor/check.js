'use strict';
// Test the actual staged app and Russian runtime, with synthetic /proc and clocks.
const fs = require('fs'), path = require('path'), assert = require('assert');
const Module = require('module'), realLoad = Module._load;
const stage = path.resolve(__dirname, '../dist/sys_monitor/source/javascript');
const load = name => require(path.join(stage, name));
const out = process.env.G32_PREVIEW;
const spec = load('kit/app-spec.json'), proc = load('procs');
const { Canvas } = load('kit/canvas'), { theme } = load('kit/themes');
const { Recorder, play } = load('kit/record');
const { SampleSampler } = require('./sample');
assert.strictEqual(spec.version, '1.0.15');
assert.strictEqual(spec.title, 'Сила ГУ');
assert(!fs.existsSync(path.join(stage, 'sample.js')));
assert.strictEqual(proc.parseMeminfo('MemTotal: 4000 kB'), null);
assert.strictEqual(proc.parseMeminfo('MemTotal: 4000 kB\nMemFree: 500 kB').used, 3500*1024);
assert.strictEqual(proc.parseMeminfo('MemTotal: 4000 kB\nMemFree: 500 kB').approx,true);
assert.strictEqual(proc.parseMeminfo('MemTotal: 4000 kB\nMemAvailable: 600 kB').swapTotal,null);
let app, visibility, change, draw, tab, image, labels, next;
let wall = 100000, tick = 0, mode = 'offline', reads = 0;
const options = {theme:'m_tricolour', group:true, interval:2, demo:'on'};
class Probe extends SampleSampler {
    available() { return mode !== 'offline'; }
    sample() {
        reads++;
        if (mode === 'error') throw Error('private test details');
        if (mode === 'invalid') return null;
        const s = super.sample();
        if (mode === 'partial') { s.mem.approx = true; s.hidden = 1; s.cpu = null; }
        if (mode === 'limited') { s.restricted = true; s.procs = []; }
        return s;
    }
}
Module._load = function(req) {
    if (req === './kit/mgu') return {run: i => { app = i; }};
    if (req === './procs') return Object.assign({}, proc, {Sampler: Probe});
    return realLoad.apply(this, arguments);
};
try { load('app'); } finally { Module._load = realLoad; }
const noop = () => {};
const ctx = {
    spec, dataDir: '/virtual/data', theme: () => theme(options.theme),
    log: {debug:noop, info:noop, warn:noop, error:(tag,e)=>{throw e;}},
    ui: {isVisible:()=>true, onVisible:f=>{visibility=f;}, onClick:noop, image:(name,c)=>{image=c;}},
    settings: {get:k=>options[k], onChange:f=>{change=f;}},
    canvas(w,h) {
        const c = new Recorder(w,h), text = c.text.bind(c);
        labels = [];
        c.text = function(label,...args) { labels.push(String(label)); return text(label,...args); };
        return c;
    },
    loop:(n,rate,f)=>{draw=f;}, onTab:f=>{tab=f;}, onScroll:noop
};
const has = s => labels.some(v=>v.includes(s));
function shot(name) {
    assert(!has('private test details'));
    if (!out) return;
    const cv = new Canvas(1600,520);
    play(image.words(),cv);
    cv.roundRect(710,2,172,30,7,'#402911');
    cv.text('СТЕНД',796,25,20,'#ffc078',{font:'label',align:'center',literal:true});
    fs.writeFileSync(path.join(out,'monitor-'+name+'.png'),cv.png());
}
function advance(ms) { wall += ms; tick += ms; }
function poll(value) {
    const timer = next;
    assert(timer); next = null;
    advance(timer.ms); mode = value; timer.fn();
}
async function run() {
    Date.now = () => wall;
    process.hrtime = () => [Math.floor(tick/1000), tick%1000*1000000];
    global.setTimeout = (fn,ms) => (next={fn,ms});
    global.clearTimeout = t => {if(t===next) next=null;};
    let visible = false;
    ctx.app = {};
    ctx.ui.isVisible = name => name === 'MAIN' && visible;
    assert.strictEqual(app.deferHiddenRhmi,true);
    assert.strictEqual(spec.screens[0].deferBarUntilVisible,true);
    await app.start(ctx);
    assert(!image && !next);
    await tab(0);
    assert(!image && !next);
    visible = true;
    visibility('MAIN',true);
    assert(image && next);
    assert(has('Нет доступа')); assert.strictEqual(reads,0); assert(!has('MainApp')); shot('missing');
    poll('valid'); assert(has('Только что')); assert(has('Сила ГУ'));
    poll('valid'); poll('valid'); assert(has('ГБ из ')); assert(has('Процессов ')); shot('overview');
    await tab(1); shot('cpu'); await tab(2); shot('processes');
    poll('error'); assert(has('Ошибка чтения')); assert(has('2 с назад')); assert(!has('MainApp')); shot('error');
    poll('invalid'); assert(has('4 с назад'));
    poll('offline'); assert(has('6 с назад'));
    await tab(0); poll('partial'); assert(has('Оценка ОЗУ')); assert(has('Неполный список')); shot('partial');
    poll('limited'); assert(has('Неполный список'));
    poll('valid'); advance(4999); await draw(); assert(has('4 с назад'));
    advance(1); await draw(); assert(has('Нет свежих данных')); assert(!has('MainApp'));
    poll('valid'); wall -= 500; await draw(); assert(has('Время изменилось'));
    poll('valid'); tick += 5100; await draw(); assert(has('Нет свежих данных'));
    poll('valid'); options.interval=10; change('interval');
    assert.strictEqual(next.ms,10000); advance(15000); await draw(); assert(has('15 с назад'));
    options.interval=-1; change('interval'); assert.strictEqual(next.ms,2000);
    visible=false; visibility('MAIN',false); assert(!next);
    image=null; await tab(0); assert(!image);
    visible=true;
    mode='offline'; visibility('MAIN',true); assert(has('Показаний ещё нет'));
    poll('valid'); assert(has('Только что')); visibility('MAIN',false); assert(!next);
    console.log('Сила ГУ: отсутствие /proc, частичные данные, 3 вкладки, ошибка, таймеры, часы, скрытие и восстановление OK');
}
run().catch(e=>{console.error(e); process.exitCode=1;});
