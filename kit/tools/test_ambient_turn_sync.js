'use strict';
// node kit/tools/test_ambient_turn_sync.js -- no vehicle, no real timers for the lamp signals.
const assert = require('assert');
const { TurnSync, shiftOf } = require('../../apps/ambient_config/turn-sync');
const { Control } = require('../../apps/ambient_config/control');
const { Lights } = require('../../apps/ambient_config/lights');
const L = require('../../apps/ambient_config/lin');
const log = { info() {}, warn() {} };
let checks = 0;
const check = (v, msg) => { assert(v, msg); checks++; };
function rig(values, diag) {
    let time = 0, pending = null;
    const clock = {
        now: () => time, clear: () => { pending = null; },
        set: (fn, delay) => { pending = { fn, at: time + delay }; return pending; },
    };
    const advance = (ms) => {
        const end = time + ms;
        while (pending && pending.at <= end) { time = pending.at; pending.fn(); }
        time = end;
    };
    const prefs = Object.assign({ turnGlow: true, turnRgb: [255, 100, 0] }, values);
    const settings = { get: (k) => prefs[k] };
    const known = [5, 7, 9, 12, 16, 19].map((id, i) => Object.assign(L.place(id, L.BDC_G11), { bus: 0, nad: i + 1 }));
    const lights = new Lights({ log, known, diag, now: clock.now });
    if (!diag) lights._holds.add('simulation');
    const control = new Control({ lights, settings, log });
    const sync = control.sync = new TurnSync(control, clock);
    const handlers = {};
    sync.watch({ watch: async (name, id, fields) => { handlers[name] = fields; } }, log);
    const body = handlers['de.bmw.body.Light'], cds = handlers['de.bmw.infotainment.vehicle.CDS2'];
    const direction = (side) => body.StatusFunctionsIndicators({ activeFunctionIndicateDirection: side });
    const lamp = (lit, fast) => body.Indicators({ statusIndicateDirection: lit, frequencyIndicateDirection: fast ? 2 : 1 });
    const at = (i) => lights.at(lights.lights[i]);
    return { body, cds, control, sync, lights, prefs, direction, lamp, advance, at, idle: () => !pending };
}

const a = rig();
a.lamp(3);
check(!a.at(0) && a.idle(), 'lock flash alone ignored');
a.direction('TIPPBLINKEN_LINKS');
a.lamp('BLINKER_LINKS_EIN');
check(a.at(0).rgb.join() === '255,100,0' && a.at(2).bright === 100, 'G11 left top lines in chosen colour');
check(!a.at(1) && !a.at(3) && !a.at(5), 'door bottom, right side and dash left alone');
a.advance(230); a.lamp('BEIDE_BLINKER_AUS');
check(a.at(0).bright === 0, 'lamp off beats the timer');
a.advance(100); a.cds.statusIndicate(1);
check(a.at(0).bright === 0, 'late copy on second interface ignored');
a.advance(410); a.lamp(1);
check(a.at(0).bright === 100 && a.sync.period === 740, 'rise measures 740 ms');
a.advance(80); a.lamp(1);
check(a.sync.period === 740 && a.sync.count === 2, 'echo ignored');
a.advance(320);
check(a.at(0).bright === 100, 'wait for lamp off even after half period');
a.lamp(0); a.advance(340); a.lamp(1);
check(a.at(0).bright === 100, 'third tap blink');
a.direction(0);
check(a.idle() && !a.at(0), 'cancellation releases all door lights immediately');

const b = rig();
b.body.StatusFunctionsIndicators2({ activeFunctionIndicateDirection: 8 });
b.cds.statusIndicate({ statusIndicateDirection: 2 });
check(!b.at(0) && b.at(3).bright === 100, 'secondary direction plus CDS2');
b.advance(300); b.cds.statusIndicate(0); b.advance(400); b.cds.statusIndicate(2);
check(b.sync.source === 'CDS2' && b.sync.period === 700, 'CDS2 period');
b.advance(320); b.cds.statusIndicate(0); b.advance(400);
check(b.at(3).bright === 0, 'no invented extra blink after loss');
b.advance(500);
check(!b.at(3) && b.idle(), 'missing stream releases and stops');
b.direction(1); b.lamp(3);
check(b.at(0).bright === 100 && b.at(3).bright === 100, 'hazards both sides');
b.advance(280); b.lamp(0);
check(b.at(0).bright === 0 && b.at(3).bright === 0, 'hazards off together');
b.prefs.hazardRed = true; b.control.signals();
check(b.at(5).rgb.join() === '255,0,0' && b.at(5).bright === 15, 'red hazard mode retained');
b.advance(380); b.lamp(3);
check(b.at(5).bright === 100, 'red pulse aligned');
b.control.away(true); b.lamp(3); b.direction(7); b.control.away(false);
check(!b.at(0) && b.idle(), 'sleep clears timers and stale signal');

const c = rig();
c.direction(7); c.advance(330);
check(c.at(0).bright === 0, 'no lamp field: estimate from start');
c.advance(330);
check(c.at(0).bright === 100, 'estimated second flash');
c.direction(8);
check(!c.at(0) && c.at(3).bright === 100, 'direction change resets');
c.advance(60001);
check(c.idle() && !c.at(3), 'no traffic watchdog');
c.direction(7); c.advance(730); c.direction(7); c.advance(80); c.direction(7); c.advance(650); c.direction(7);
check(c.sync.source === 'repeat' && c.sync.period === 730, 'direction repeats without echo');
c.advance(20); c.lamp(1, true);
check(c.sync.source === 'Indicators' && c.sync.fast, 'lamp stream takes priority');
c.advance(182);
check(c.at(0).bright === 100 && c.sync.period === 365, 'fast signal halves the measured 730 ms period');
c.advance(1);
check(c.at(0).bright === 0, 'accelerated blink');
c.control.stop();
check(c.idle(), 'shutdown cancels timer');

const d = rig({ turnShift: 100 });
d.direction(7); d.lamp(1);
check(d.at(0).bright === 0, 'positive delay');
d.advance(100);
check(d.at(0).bright === 100, 'delayed rise');
d.advance(200); d.lamp(0); d.advance(99);
check(d.at(0).bright === 100, 'delayed fall held');
d.advance(1);
check(d.at(0).bright === 0, 'delayed fall applied');
d.prefs.turnShift = -75; d.sync.refresh(); d.advance(185);
check(d.at(0).bright === 100, 'early shift anticipates next blink');
d.direction(0); d.advance(1000);
check(!d.at(0) && d.idle(), 'no delayed write after cancellation');
check(shiftOf(-201) === 0 && shiftOf('1') === 0 && shiftOf(200) === 200, 'offset validation');
const e = rig({ turnSync: false });
e.direction(7);
e.lights._phase = false;
check(e.at(0).bright === 0, 'legacy blink phase off');
e.lights._phase = true;
check(e.at(0).bright === 100, 'legacy blink phase on');
const f = rig({ turnGlow: false });
f.direction(7); f.lamp(1);
check(!f.at(0), 'no light without opt-in');
const j = rig();
j.lamp(1); j.direction(7); j.advance(245); j.lamp(0);
check(j.at(0).bright === 0, 'direction arrived after the first rise');
j.advance(475); j.lamp(1);
check(j.sync.period === 720 && j.at(0).bright === 100, 'next pulse re-aligns');
j.prefs.doorRed = true;
j.control.doors(['driver front']);
const doorOverlay = j.lights._overs.get('doors');
j.lights._phase = true; // door warning is in its own lit frame
j.advance(300); j.lamp(0);
check(j.lights._overs.get('doors') === doorOverlay && j.at(0).rgb.join() === '255,0,0', 'open door keeps its priority over blink edges');
j.control.stop();
const k = rig();
k.direction(7); k.advance(770); k.direction(7);
check(k.sync.period === 770 && k.sync.count === 2, 'first full direction repeat measures the cycle');
k.direction(0);
const m = rig();
m.direction(7); m.control.doors(['driver front']);
m.lights._phase = false;
check(m.at(0).bright === 100, 'writer frames do not change the synced phase');
m.prefs.turnSync = false; m.sync.refresh();
check(m.at(0).bright === 0, 'switching back restores writer timing immediately');

// A front-only turn must not select a rear strip, a pillar or the dash even when
// the corresponding front line was not found. Use real location names for both BDCs.
function selected(r) {
    return r.lights.lights.filter((l) => r.lights.at(l)).map((l) => l.loc);
}
function expectDoors(r, ids, msg) {
    assert.deepStrictEqual(selected(r), ids, msg);
    checks++;
}
for (const sync of [true, false]) {
    const r = rig({ turnSync: sync, turnFrontOnly: true });
    r.direction(7);
    expectDoors(r, [5], 'G11 left front only');
    r.direction(8);
    expectDoors(r, [12], 'G11 right front only');
    r.direction(1);
    expectDoors(r, [5, 12], 'hazards on both front doors');
    r.prefs.turnFrontOnly = false; r.control.signals();
    expectDoors(r, [5, 9, 12, 16], 'both rows during hazards');
    r.direction(7);
    expectDoors(r, [5, 9], 'both rows on the left');
    r.direction(8);
    expectDoors(r, [12, 16], 'both rows on the right');
    r.prefs.drive = 'rhd'; r.prefs.turnFrontOnly = true; r.control.signals();
    expectDoors(r, [5], 'RHD right turn uses driver front');
    r.prefs.blinkBoth = true; r.control.signals();
    expectDoors(r, [5, 7], 'second strip does not enable rear doors');
    r.prefs.hazardRed = true; r.direction(1);
    expectDoors(r, [5, 7, 12], 'front-only red hazard');
    check(r.at(0).rgb.join() === '255,0,0', 'red hazard colour');
    r.prefs.turnFrontOnly = false; r.control.signals();
    expectDoors(r, [5, 7, 9, 12, 16, 19], 'original red cabin mode');
    r.prefs.turnFrontOnly = true; r.control.signals();
    expectDoors(r, [5, 7, 12], 'front-only switch during red hazard');
    r.direction(0);
    expectDoors(r, [], 'cancellation releases all selected doors');
}
const front = rig({ turnFrontOnly: true });
front.lights.lights = [5, 7, 9, 12, 16, 19, 25, 98, 99].map((id) => L.place(id));
front.direction(7); front.lamp(1);
expectDoors(front, [5], 'G05 front line only');
front.prefs.blinkBoth = true; front.control.signals();
expectDoors(front, [5, 98], 'G26 second front line only');
front.advance(275); front.lamp(0);
front.prefs.turnFrontOnly = false; front.control.signals();
check(front.at(2).bright === 0 && front.sync.fall === 275, 'switch keeps the current unlit phase');
front.advance(385); front.lamp(1);
check(front.at(2).rgb.join() === '255,100,0', 'the rear rejoins with the same colour');
front.prefs.doorRed = true; front.control.doors(['driver front', 'driver rear']);
front.lights._phase = true;
front.prefs.turnFrontOnly = true; front.control.signals();
check(front.at(0).rgb.join() === '255,0,0' && front.at(2).rgb.join() === '255,0,0', 'both open-door warnings keep priority');
front.control.doors([]);
front.lights.lights = [9, 16, 19, 25].map((id) => L.place(id));
expectDoors(front, [], 'missing front line never spills to the rear or dash');
front.lights.lights = [7, 9, 19, 25].map((id) => L.place(id));
expectDoors(front, [7], 'fallback is confined to the front door');
front.control.stop();

async function slow() {
    const queue = [], writes = [];
    const diag = { physical: (addr, sid, bytes) => new Promise((resolve) => {
        writes.push(bytes); queue.push(() => resolve([0x6e, bytes[0], bytes[1]]));
    }) };
    const finish = async () => { queue.shift()(); await Promise.resolve(); };
    const g = rig({}, diag);
    g.direction(7); g.lamp(1); g.advance(250); g.lamp(0);
    check(queue.length === 1 && writes[0][2] === 1, 'single writer starts with the front strip');
    await finish();
    check(writes[1][2] === 1 && writes[1][4] === 0, 'discard stale rear write when phase changes during request');
    g.direction(0); await finish();
    check(writes[2][3] === 0, 'release scheduled');
    await finish(); g.lights.stop();
    const h = rig({}, diag);
    h.direction(7); h.direction(0); await finish();
    check(queue.length === 1 && writes[writes.length - 1][3] === 0, 'first write completed after cancel is released');
    await finish(); h.lights.stop();
    check(!queue.length && !h.lights._last.size, 'no leftover command or retained lamp');
    const r = rig({}, diag);
    r.direction(7);
    await finish();
    check(writes[writes.length - 1][2] === 3, 'rear write is in flight');
    r.prefs.turnFrontOnly = true; r.control.signals();
    await finish();
    const release = writes[writes.length - 1];
    check(release[2] === 3 && release[3] === 0, 'release rear after its late acknowledgement');
    await finish();
    check(!queue.length && r.lights._last.size === 1 && r.lights._last.has(r.lights.lights[0]), 'front stays on');
    r.direction(0); await finish(); r.lights.stop();
    console.log('ambient turn sync: ' + checks + ' checks passed');
}
slow().catch((err) => { console.error(err); process.exitCode = 1; });
