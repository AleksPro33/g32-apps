'use strict';
// Run after build.py ambient_config --language ru --preview-only.
const assert = require('assert');
const path = require('path');
const {headUnit} = require('./hu-stub');
const stage = process.env.TEST_APP || path.resolve(__dirname, '../../dist/ambient_config');
const load = name => require(path.join(stage, 'source/javascript', name));
const {Canvas} = load('kit/canvas');
const {RenderClient} = load('kit/renderd');
const {Recorder} = load('kit/record');

process.env.MGU_RENDERER = 'software';
const packets = [], stills = [];
const hu = headUnit(stage, {dataDir: __dirname, image(name, cv) {
    assert.strictEqual(name, 'MAIN_GFX');
    stills.push(cv);
    return new Promise(() => {}); // HMI handle is deliberately never returned
}});
const d = hu.display;
let now = 0, visible = true, onVisible, onPanic;
hu.ui.isVisible = name => visible && name === 'MAIN';
hu.ui.onVisible = fn => { onVisible = fn; };
hu.ctx.onPanic = fn => { onPanic = fn; };
const startup = load('startup').createStartup(hu.ctx, 1600, 520, () => {}, {now: () => now});
const gpu = new RenderClient(hu.spec.id, hu.log, {native:true});
gpu._write = packet => { packets.push(packet); return true; };
function connect() {
    gpu.ready = gpu.native = gpu.touch = true;
    gpu.info = {frontGate:true};
    d.gpu = gpu;
    d._place();
    d._syncVisible();
}
function show(on) {
    visible = on;
    d._syncVisible();
    onVisible('MAIN', on);
}
function draw(ms) {
    now += ms;
    assert(!startup.pending(), 'submit first ID7 frame immediately');
    const r = hu.ctx.canvas(1600, 520).clear('#04080a');
    load('cockpit-assets').draw(r, 'cabin', 185, 90, 700, 390);
    r.target(10, 10, 50, 50, () => {}, 'sample');
    return startup.present(r, true);
}
const ids = () => packets.filter(b => b.readUInt32LE(0) === 10).map(b => b.readUInt32LE(8));
function layerAlpha() {
    const words = d.app.words;
    const rect = Array.from(words).findIndex((op,i) => op === 2 && words[i+3] === 0x44f00000 && words[i+4] === 0x44340000);
    return rect < 0 ? 0 : words[rect+5] & 255;
}

connect();
draw(0);
assert.deepStrictEqual(ids(), [9101,9301,9300]);
const types = packets.map(b => b.readUInt32LE(0));
assert(types.indexOf(10) < types.indexOf(7) && types.indexOf(7) < types.indexOf(3));
assert.strictEqual(layerAlpha(), 255);
assert(startup.blocked() && startup.animating());
assert.strictEqual(d.pageTargets.length, 0);
const first = stills[0];
assert(first instanceof Canvas);
const expected = new Canvas(1600,520).clear('#000207');
load('opening').art(expected,836,278,1);
assert(Buffer.from(first.d).equals(Buffer.from(expected.d)));
// Count the separated bright letter silhouettes on the actual HMI bitmap.
// An incomplete large light atlas used to produce only three letters (LHT).
let letters = 0, previousLit = false;
for (let x = 120; x < 590; x++) {
    let lit = false;
    for (let y = 201; y < 298 && !lit; y++) lit = first.d[(y * first.w + x) * 4] > 170;
    if (lit && !previousLit) letters++;
    previousLit = lit;
}
assert.strictEqual(letters, 5, 'all five letters of LIGHT are visible');
const cabin = packets.find(b => b.readUInt32LE(0) === 10 && b.readUInt32LE(8) === 9101);
assert.strictEqual(cabin.readUInt32LE(12), 700);
assert.strictEqual(cabin.readUInt32LE(16), 390);
assert.strictEqual(cabin.length, 20 + 700 * 390 * 4);
const probe = new Recorder(1600,520).image(9101, 21, 34, 700, 390);
const input = probe.words().slice();
const wire = load('cockpit-render').wire(gpu, probe).words();
assert.deepStrictEqual(Array.from(wire), [18,input[3],input[4],input[5],input[6],0,9101]);
assert.deepStrictEqual(probe.words(), input);
assert.strictEqual(load('cockpit-render').wire({native:false},probe),probe);
const sample = Buffer.alloc(4);
load('cockpit-render').premultiplyRgba([255,64,0,128],sample,0);
assert.deepStrictEqual(Array.from(sample),[128,32,0,128]);
draw(100);
assert.strictEqual(ids().length,3);
gpu.ready = gpu.onScreen = false;
gpu._reset();
d._lost();
draw(90);
connect();
draw(100);
assert.deepStrictEqual(ids().slice(3), [9101,9301,9300]);
gpu.onScreen = true;
draw(20);
assert.strictEqual(layerAlpha(),255);
draw(170);
assert.strictEqual(layerAlpha(),128);
assert.strictEqual(d.pageTargets.length,0);
draw(170);
assert.strictEqual(layerAlpha(),0);
assert(!startup.blocked() && !startup.animating());
assert.strictEqual(d.pageTargets.length,1);
assert(d.app.images.has(9101) && !d.app.images.has(9301));
show(false);show(true);
gpu.onScreen = false;
draw(1);
assert.strictEqual(layerAlpha(),255);
draw(2001);
assert(!startup.blocked() && !startup.animating());
assert.strictEqual(d.pageTargets.length,1);
assert(stills[stills.length-1] !== first);
show(false);show(true);
draw(0);
onPanic(true);
draw(1);
assert(!startup.blocked() && !startup.animating());
assert.strictEqual(d.pageTargets.length,1);
console.log('PASS Light opening: original headlamp/credit, HMI, FRAME before SHOW, native cabin payload, reconnect, fade, fallback and Stop all');
process.exit(0);
