'use strict';
// Run on staged packages. No sockets, SDK, vehicle data or real timers.
// Pass a single app's stage (used by the isolated RideTube packaging test),
// or build the twelve preview packages in dist first and run without arguments.
const assert = require('assert');
const path = require('path');
const catalog = require('../mgu-repo.json').components;
const stages = process.argv[2] ? [path.resolve(process.argv[2])] :
    catalog.filter(c => c.kind === 'app' && c.build.python && c.id !== 'jap_ridetube')
        .map(c => path.join(__dirname, '../dist', c.id));
const timers = new Set();
let now = 10000;
Date.now = () => now;
global.setTimeout = (cb, ms) => {
    const t = {cb, at: now + ms};
    timers.add(t);
    return t;
};
global.clearTimeout = t => timers.delete(t);
global.setInterval = () => ({unref(){}});
global.clearInterval = () => {};
function advance(ms) {
    const end = now + ms;
    for (;;) {
        const t = Array.from(timers).sort((a,b) => a.at - b.at)[0];
        if (!t || t.at > end) break;
        timers.delete(t); now = t.at; t.cb();
    }
    now = end;
}
const log = {info(){}, debug(){}, warn(){}, error(e){throw Error(String(e));}};
async function check(stage,mode) {
    const load = id => require(path.join(stage,'source/javascript/kit',id));
    const spec = load('app-spec.json'), theme = load('themes').theme();
    assert.strictEqual(spec.version,catalog.find(c=>c.id===spec.id).version);
    const main = spec.screens[0].name;
    const Display = load('display').Display, Client = load('renderd').RenderClient;
    const events = [], soft = [], bars = [];
    let visible = false, focus = true, settings = false, vis, foc;
    const ui = {
        onVisible(fn){ vis = fn; }, onFocus(fn){ foc = fn; },
        visible(name, on) { bars.push([name, on]); },
        isVisible(n){ return n === main ? visible : n === 'SETTINGS' && settings; }, hasFocus(){ return focus; }
    };
    const d = new Display(ui,log,spec,{onChange(){},get(k){
        if (k === 'renderer') return 'software';
        if (k === 'layout') return mode === 'standard' ? 'standard' : 'full';
    }}, () => theme);
    const g = new Client(spec.id,log,{native:true});
    g._write = b => {
        const type = b.readUInt32LE(0);
        if (type === 7) events.push(['FRAME',now]);
        if (type === 3) events.push([b.readUInt32LE(8) ? 'SHOW' : 'HIDE',now]);
        return mode !== 'backpressure' || type !== 7;
    };
    if (mode !== 'software') {
        g.ready = g.native = g.touch = true;
        g.info = {frontGate:mode !== 'noGate', controller:true};
        if (mode === 'id8') g.screen = {w:2880,h:960};
        d.gpu = g; d._place();
    }
    const show = v => { visible = v; vis(main,v); };
    function draw(color) {
        const r = d.canvas(1600,520).clear(theme.bg);
        load('gauges').frame(r,theme,[spec.title],0);
        if (mode === 'bare') r.chrome = null;
        r.fillRect(100,100,200,100,color);
        return d.present(main+'_GFX',r,(n,cv) => {
            const px = (x,y) => Array.from(cv.d.slice(4*(y*cv.w+x),4*(y*cv.w+x)+3)).join(',');
            soft.push([px(101,101),px(500,350)]);
            return mode === 'native' ? new Promise(()=>{}) : Promise.resolve();
        });
    }
    const start = now;
    const checkLoss = mode === 'native' && ['ambient_config','ambient_config2','g32_lab','zf8hp','g32_comfort'].includes(spec.id);
    function hiddenLoss() {
        // Shutdown closes the renderer while an autostart or AppStart screen is hidden.
        // A fallback write at this point can race an already stopped RHMI service.
        const before = bars.length;
        g.ready = g.native = false;
        d._lost();
        assert.strictEqual(bars.length, before, 'hidden renderer loss wrote ' + (bars.length-before) + ' RHMI buttons');
        g.ready = g.native = true;
        d._place();
        assert.strictEqual(bars.length, before, 'hidden reconnect wrote RHMI buttons');
    }
    if (checkLoss) hiddenLoss();
    if (spec.screens[0].deferBarUntilVisible) assert.strictEqual(bars.length, 0);
    show(true);
    if (spec.screens[0].deferBarUntilVisible) assert.strictEqual(bars.length, spec.screens[0].buttons.length);
    if (mode === 'cancel') {
        advance(20); show(false); advance(500); assert(!g.visible);
        assert(!events.some(e=>e[0] === 'SHOW')); return;
    }
    const p = draw('#ef2020');
    // Slow handle creation must not block the next GPU frame.
    assert.strictEqual(await Promise.race([p.then(()=>true), new Promise(r=>setImmediate(()=>r(false)))]),true);
    const first = soft[0];
    assert(first);
    if (mode === 'id8' || mode === 'bare') assert.strictEqual(first[0],first[1]);
    else assert.strictEqual(first[0],'239,32,32');
    advance(360);
    if (mode === 'software') { assert(!events.length); return; }
    const delay = events.find(e => e[0] === 'SHOW')[1] - start;
    assert.strictEqual(delay, mode === 'native' ? 0 : 350);
    assert.strictEqual(events[0][0],'FRAME');
    assert.strictEqual(events.filter(e=>e[0]==='SHOW').length,1);
    if (mode === 'native') {
        draw('#ee2020'); assert.strictEqual(soft.length,1);
        assert.strictEqual(events.filter(e=>e[0]==='FRAME').length,2);
        g.onScreen = true; show(false); advance(10);
        const reopen = now; show(true); draw('#2080ef'); g.onScreen = false; advance(360);
        assert.strictEqual(events.filter(e=>e[0]==='SHOW')[1][1],reopen);
        assert.strictEqual(soft[1][0],'32,128,239');
        focus = false; foc(main,false); advance(400); assert(!g.visible);
        focus = true; foc(main,true); draw('#2080ef'); advance(360); assert(g.visible);
        settings = true; vis('SETTINGS',true); advance(400); assert(!g.visible);
        show(false); settings = false; vis('SETTINGS',false); advance(400); assert(!g.visible);
    }
    show(false);
    if (checkLoss) {
        hiddenLoss();
        const before = bars.length;
        show(true);
        assert.strictEqual(bars.length-before, spec.screens[0].buttons.length);
        // A visible screen still needs the last image and its native buttons.
        draw('#2080ef'); advance(360);
        const frames = soft.length, n = bars.length;
        g.ready = g.native = false;
        d._lost();
        assert.strictEqual(soft.length, frames+1);
        assert.strictEqual(soft[frames][0], '32,128,239');
        const buttons = spec.screens[0].buttons;
        assert.deepStrictEqual(bars.slice(n), buttons.map(b => [b[0],true]));
        g.ready = g.native = true;
        d._place();
        assert.deepStrictEqual(bars.slice(n+buttons.length), buttons.map(b => [b[0],false]));
        show(false);
    }
    clearInterval(d.keepTimer);
}
async function run(){
    delete process.env.MGU_RENDERER;
    for (const stage of stages) {
        for (const mode of ['native','cancel','software','standard','noGate','backpressure','id8','bare'])
            await check(stage,mode);
        assert.strictEqual(timers.size,0);
        console.log('PASS',path.basename(stage),'8 opening scenarios',process.version);
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
