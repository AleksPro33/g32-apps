'use strict';
// node kit/tools/test_ambient_startup.js. No car, timers, output files or renderer socket.
const assert = require('assert');
const { Canvas } = require('../runtime/canvas');
const { createStartup } = require('../../apps/ambient_config/startup');
let checks = 0;
function check(value, why) { assert(value, why); checks++; }

function rig(mode) {
    const d = { gpu: { ready: false, visible: false }, blocked: false,
        active: name => name === 'MAIN' && x.visible && d.gpu && d.gpu.ready && !d.blocked };
    const x = { d, visible: true, t: 0, frames: [], dirty: true, errors: [] };
    const ctx = {
        display: d, settings: { get: key => key === 'layout' ? mode : null },
        onLayout(fn) { x.changed = fn; },
        log: { warn(msg) { x.errors.push(msg); } },
        ui: {
            isVisible: name => name === 'MAIN' && x.visible,
            onVisible(fn) { x.show = v => { x.visible = v; fn('MAIN', v); }; },
            image(name, cv) {
                check(name === 'MAIN_GFX' && cv instanceof Canvas, 'plain image presented to HMI');
                x.frames.push(cv);
                if (x.fail) throw new Error('test image unavailable');
                return new Promise(() => {}); // slow HMI must not delay the GPU handoff
            },
        },
    };
    const s = x.s = createStartup(ctx, 1600, 520, () => { x.dirty = true; }, { Canvas, now: () => x.t });
    x.tick = () => {
        if (!x.dirty) return;
        if (s.pending()) {
            check(!s.paint(), 'splash never blocks the draw loop');
            return;
        }
        x.dirty = false;
        x.frames.push(d.active('MAIN') ? 'gpu' : 'software');
    };
    return x;
}

const id7 = rig();
id7.d.gpu.screen = {w:1920,h:720};
id7.show(false); id7.tick();
check(!id7.frames.length && id7.s.blocked(), 'no hidden ID7 splash or input');
id7.show(true); id7.tick();
check(id7.frames[0] === 'software', 'ID7 draws its page even before renderer readiness');
id7.d.gpu.ready = true; id7.changed(); id7.tick();
check(id7.frames[1] === 'gpu', 'ID7 submits a real frame before SHOW');
id7.show(false); id7.show(true); id7.tick();
check(id7.frames[2] === 'gpu', 'ID7 fresh frame on re-entry');
const cold = rig();
cold.show(false); cold.tick();
const img = cold.frames[0];
check(img.w === 1600 && img.h === 520, 'native logical size');
const pixels = (a,b) => img.d.subarray(4*a*img.w, 4*b*img.w);
check(pixels(222,275).some((n,i) => i%4===0 && n>180), 'visible wordmark');
check(pixels(300,326).some((n,i) => i%4===1 && n>200), 'accent light');
cold.t = 90000; cold.tick();
cold.show(true); cold.tick();
check(cold.s.pending() && cold.frames.length === 1, 'autostart did not consume the visible wait');
cold.d.gpu.ready = true; cold.changed(); cold.tick();
check(cold.frames.length === 1, 'HMI page transition still in progress');
cold.t += 350; cold.d.gpu.visible = true;
check(cold.s.blocked(), 'no touches on the logo just before the first full render');
cold.tick();
check(!cold.s.blocked(), 'input is available on the actual page');
check(cold.frames[1] === 'gpu' && !cold.s.pending(), 'no intermediate software page');
cold.show(false); cold.show(true); cold.tick();
check(cold.frames[2] === 'gpu', 'no splash on re-entry');
cold.changed(); cold.tick();
check(cold.frames[3] === 'gpu', 'redraw on relayout even after handoff');

const fast = rig();
fast.d.gpu.ready = fast.d.gpu.visible = true; fast.tick();
check(fast.frames[0] === 'gpu', 'already active');
const standard = rig('standard');
standard.tick();
check(standard.frames[0] === 'software', 'standard layout never waits');
const soft = rig();
soft.d.gpu = null; soft.tick();
check(soft.frames[0] === 'software', 'software mode never waits');
const blocked = rig();
blocked.d.blocked = true; blocked.tick();
check(blocked.frames[0] === 'software', 'blocked renderer cannot strand the page');

const slow = rig();
slow.tick(); slow.t = 749; slow.tick();
check(slow.frames.length === 1, 'one splash only');
slow.t++; slow.tick();
check(slow.frames[1] === 'software' && !slow.s.blocked(), 'deadline opens usable fallback');
slow.d.gpu.ready = slow.d.gpu.visible = true; slow.changed(); slow.tick();
check(slow.frames[2] === 'gpu', 'late renderer gets a new page');
const bad = rig();
bad.fail = true; bad.tick();
check(bad.errors.length === 1, 'splash rejection logged');
bad.t = 750; bad.tick();
check(bad.frames[1] === 'software', 'splash failure cannot prevent fallback');
console.log('ambient startup: ' + checks + ' checks passed');
