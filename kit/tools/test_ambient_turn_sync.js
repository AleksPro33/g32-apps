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
    const settings = { get: (k) => prefs[k], set: (k,v) => { prefs[k]=v; } };
    const known = [5, 7, 9, 12, 16, 19].map((id, i) => Object.assign(L.place(id, L.BDC_G11), { bus: 0, nad: i + 1 }));
    const lights = new Lights({ log, known, diag, now: clock.now });
    if (!diag) lights._holds.add('simulation');
    const control = new Control({ lights, settings, log });
    const sync = control.sync = new TurnSync(control, clock);
    const handlers = {};
    let service;
    sync.watch({ watch: async (name, id, fields, logger, opts) => {
        handlers[name] = fields;
        if(name==='de.bmw.body.Light')service=opts.onService;
    } }, log);
    const body = handlers['de.bmw.body.Light'], cds = handlers['de.bmw.infotainment.vehicle.CDS2'];
    const direction = (side) => body.StatusFunctionsIndicators({ activeFunctionIndicateDirection: side });
    const lamp = (lit, fast) => body.Indicators({ statusIndicateDirection: lit, frequencyIndicateDirection: fast ? 2 : 1 });
    const at = (i) => lights.at(lights.lights[i]);
    return { body, cds, control, sync, lights, prefs, direction, lamp, advance, at, service, idle: () => !pending };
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
// Recorded changes, milliseconds and decimal values only. Source:
// https://github.com/jaimeen77-cmyk/apps/blob/34abc66d4ed4f63abb46450b10c91d8b18cb714e/tests/cluster_redline/fixtures/cars/id65-g30-2026-12-02/probe-turns.txt#L254-L278
const changes=[[0,0],[21010,4],[21110,8],[32100,0],[40620,1],[40730,2],[49920,0],[51370,4],[51870,0]];
{
    const r=rig({turnShift:-150}),emit=r.body.IndicatorSteeringColumn;
    r.direction(6);emit(1);expectDoors(r,[5,9,12,16],'hazards own both sides');
    r.direction(0);emit(4);expectDoors(r,[5,9],'hazards alone do not prove a working left/right source');
    emit(0);r.advance(1764);expectDoors(r,[],'no early fourth pulse');
}
for(const name of ['IndicatorSteeringColumn','IndicatorSteeringColumnComplete']){
    const r=rig({turnFrontOnly:true});
    let now=0;
    const to=t=>{r.advance(t-now);now=t;};
    for(const [t,value] of changes){
        to(t);
        r.body[name]({operationColumnStalks:value});
        expectDoors(r,t===0||t===32100||t===49920?[]:t>=40620&&t<49920?[12]:[5],name+' change '+t);
    }
    // Last tap was released at 500 ms. Verify the three distinct pulses.
    for(const [t,lit] of [[51880,0],[52009,100],[52331,0],[52647,100],[52968,0]]){
        to(t);check(r.at(0).bright===lit,'tap phase '+t);
    }
    to(53284);expectDoors(r,[],'tap stops');
    to(54340);r.lamp(3);expectDoors(r,[],'no stalk signal for hazard button');
    const row=r.sync.monitor.snapshot(r.sync).stalks.find(a=>a.field===name);
    check(row.left && row.right && row.events===9,'two recorded sides');
}
{
    const r=rig(),emit=r.body.IndicatorSteeringColumn,mirror=r.body.IndicatorSteeringColumnComplete;
    for(const n of [null,undefined,NaN,{},-1,1.5,255,64,16,32,128,3,5,12,15,241,'4']){
        emit(n);expectDoors(r,[],'invalid, ambiguous or non-turn input');
    }
    emit(4);r.advance(90);emit(8);mirror(8);r.advance(250);
    check(r.at(0).bright===0,'detent did not restart phase');
    r.advance(300);check(r.at(0).rgb.join()==='255,100,0','chosen colour');
    mirror(0);expectDoors(r,[5,9],'mirror release ignored');
    emit(0);mirror(8);expectDoors(r,[],'delayed echo ignored');
    r.advance(200);mirror(2);expectDoors(r,[12,16],'other stream can lead next turn');
    r.direction(7);expectDoors(r,[5,9],'primary direction takes over');
    mirror(0);expectDoors(r,[5,9],'stalk release cannot end primary');
    r.direction(0);emit(1);expectDoors(r,[],'no shadow flash after primary');
    r.control.away(true);emit(2);r.control.away(false);expectDoors(r,[],'no stale wake');
    emit(2);expectDoors(r,[12,16],'new wake session');
    r.service('offline');expectDoors(r,[],'service disconnect');
    emit(8);expectDoors(r,[],'offline');
    r.service('online');emit(8);r.advance(60001);expectDoors(r,[],'missing release bounded');
    emit(2);r.prefs.turnGlow=false;r.sync.refresh();expectDoors(r,[],'off immediately');
    emit(1);expectDoors(r,[],'disabled');
    check(r.idle(),'no stale timer');
}
{
    const r=rig(),emit=r.body.IndicatorSteeringColumn;
    emit(4);r.advance(95);emit(0);r.advance(100);emit(1);
    expectDoors(r,[12,16],'tap reverses immediately');
    r.advance(500);r.lamp(1);check(!r.sync.source,'ignore opposite lamp for fallback');
    r.lamp(0);r.advance(140);r.lamp(2);check(r.sync.source==='Indicators','matching lamp timing');
    r.body.StatusFunctionsIndicators2({controlIndicateDirection:3});
    expectDoors(r,[5,9],'control enum steady left');
    r.body.StatusFunctionsIndicators2({controlIndicateDirection:2});
    expectDoors(r,[12,16],'control enum right tap');
    r.body.StatusFunctionsIndicators2({controlIndicateDirection:0});expectDoors(r,[],'control off');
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

// A primary message applies to one gesture, not the entire wake session.
for (const name of ['IndicatorSteeringColumn','IndicatorSteeringColumnComplete']) {
    const r=rig(),emit=r.body[name];
    r.direction(7); r.advance(100); r.direction(0);
    r.advance(149); emit(2); expectDoors(r,[],'no primary echo on either stalk');
    r.direction(0); r.advance(1); emit(2);
    expectDoors(r,[12,16],'repeated idle does not extend echo guard');
    r.advance(340); check(r.at(3).bright===0,'stalk dark phase');
    r.direction(8); check(r.at(3).bright===0,'primary confirmation cannot double flash');
    emit(0); check(r.sync.side==='right','release cannot cancel fresh primary');
    r.advance(1199); emit(8); expectDoors(r,[12,16],'fresh direction still wins');
    r.advance(1); emit(8); expectDoors(r,[5,9],'new gesture after missing primary OFF');
    emit(0); expectDoors(r,[],'release works after source change');
    r.direction(6); r.advance(2000); emit(8);
    expectDoors(r,[5,9,12,16],'stale directional fallback never overrides hazards');
    r.direction(0); emit(2); expectDoors(r,[12,16],'no guard after hazards');
    emit(0); r.advance(1000);
    r.sync.direction(7,1,true); r.advance(1200);
    expectDoors(r,[],'getter expiry');
    emit(2); expectDoors(r,[12,16],'stalk after getter expiry');
    r.service('offline'); r.service('online');
    r.direction(8); r.advance(1000); r.lamp(2); r.advance(300);
    emit(8); expectDoors(r,[12,16],'fresh lamp evidence keeps primary');
    r.direction(0); r.advance(5000); emit(8);
    expectDoors(r,[5,9],'confirmed regression after five seconds');
    r.control.stop();
}
{
    const r=rig({turnFrontOnly:true,blinkBoth:false});
    r.lights.lights=[7,10,14,17].map(id=>L.place(id,L.BDC_G11));
    r.direction(7); expectDoors(r,[],'missing front upper does not select bottom');
    r.prefs.turnFrontOnly=false; r.control.signals(); r.direction(8);
    expectDoors(r,[],'missing upper on either row does not select bottom');
    r.control.stop();
}
async function slow() {
    const queue = [], writes = [];
    const diag = { physical: (addr, sid, bytes) => new Promise((resolve) => {
        writes.push(bytes); queue.push((fail) => resolve(fail ? null : [0x6e, bytes[0], bytes[1]]));
    }) };
    const finish = async (fail) => { queue.shift()(fail); await Promise.resolve(); };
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
    const pair = { turnFrontOnly:true, blinkBoth:true, turnSync:true };
    const last = () => writes[writes.length - 1];
    const strip = (nad, bright) => check(queue.length === 1 && last()[2] === nad && last()[4] === bright,
        'expected strip ' + nad + ' brightness ' + bright + ', got ' + last());
    const stop = async (x) => {
        x.control.turn(null);
        for (let i=0; i<5 && queue.length; i++) await finish();
        check(!queue.length && !x.lights._last.size, 'paired lights released');
        x.lights.stop();
    };
    const p = rig(pair,diag);
    p.control.turn('left',true); strip(1,100);
    p.control.turn('left',false); await finish(); strip(2,100);
    await finish(); strip(1,0);
    p.control.turn('left',true); await finish(); strip(2,0);
    await finish(); strip(1,100);
    p.control.turn(null); await finish();
    check(last()[3]===0,'cancel while first strip in flight discards mate');
    await stop(p);
    const q = rig(pair,diag);
    q.control.turn('left',true);
    q.control.turn('left',false); q.control.turn('left',true);
    await finish(); strip(2,100);
    await finish(); check(!queue.length,'no backlog of obsolete phases');
    q.control.turn('left',false); q.control.turn('right',true);
    await finish(); check(last()[3]===0,'change side releases old strip');
    await finish(); await finish(); strip(4,100);
    await stop(q);
    const d = rig(pair,diag);
    d.control.turn('left',true);
    d.lights.carOwn('warning',l=>l.nad===2);
    d.control.turn('left',false); await finish(); strip(1,0);
    await stop(d);
    const e = rig(pair,diag);
    e.control.turn('left',true); e.prefs.blinkBoth=false; e.control.signals();
    await finish(); check(!queue.length,'changing to one strip cancels the second');
    await stop(e);
    const f = rig(pair,diag);
    f.control.turn('left',true); f.control.turn('left',false);
    await finish(true);
    strip(1,0); await finish(); strip(2,0);
    await stop(f);
    const held = rig(pair,diag);
    held.control.turn('left',true);
    const idle = held.lights.hold('test',true);
    held.control.turn('left',false); await finish(); await idle;
    check(!queue.length,'no deferred write while gateway is held');
    await held.lights.hold('test',false); strip(1,0);
    await stop(held);
    for (const skip of [false,true]) {
        const x=rig(pair,diag);
        if (skip) x.lights._last.set(x.lights.lights[1],{rgb:x.prefs.turnRgb,bright:100,hold:5,at:0});
        x.control.turn('left',true);
        const cmd=x.lights.command([1,2]);
        await finish();
        if (!skip) { strip(2,100); await finish(); }
        check(last().length===2,'queued command resumes immediately after pair');
        await finish(); await cmd; await stop(x);
    }
    const scene=rig(pair,diag);
    scene.lights.scene={kind:'solid',upper:{rgb:[10,25,55],bright:90},lower:{rgb:[40,50,70],bright:60}};
    scene.control.turn('left',true); strip(1,100);
    scene.control.turn('left',false); await finish(); strip(2,100);
    scene.control.turn(null); await finish();
    for(let i=0;i<8 && queue.length;i++) await finish();
    check(!queue.length && scene.lights._last.get(scene.lights.lights[0]).bright===90 &&
        scene.lights._last.get(scene.lights.lights[1]).bright===60,'separate zone brightness restored');
    scene.lights.stop();
    for (const delay of [80,200,350]) {
        const x = rig(pair,diag), start = writes.length;
        x.body.IndicatorSteeringColumn(8);
        for(let i=0;i<20;i++){
            let waited=0;
            while(!queue.length && waited++<640) x.advance(1);
            check(queue.length===1,'one request at a time');
            x.advance(delay); await finish();
        }
        for(let i=start;i<start+20;i+=2){
            const a=writes[i], b=writes[i+1];
            check(a[2]===1 && b[2]===2 && a.slice(3).join()===b.slice(3).join(),
                'same payload per pair at '+delay+' ms');
        }
        check(writes.slice(start).some(w=>w[4]===0),'both states reached');
        await stop(x);
    }
    // Interleaved discovery order across two buses and two doors. No dashboard broadcasts.
    for (const synced of [true,false]) {
        const x = rig({blinkBoth:true,turnSync:synced},diag);
        x.lights.lights=[7,9,19,5,10,20].map((id,i)=>Object.assign(L.place(id,L.BDC_G11),{bus:i<3?0:1,nad:i+1}));
        x.control.turn('left',synced?true:undefined);
        strip(4,100); await finish(); strip(1,100);
        await finish(); strip(2,100); await finish(); strip(5,100);
        await stop(x);
    }
    // Keep an active turn ahead of a changing profile. No real lights or timers.
    const look=(u,l)=>({kind:'solid',upper:{rgb:[10,25,55],bright:u},lower:{rgb:[40,50,70],bright:l}});
    for (const both of [false,true]) {
        const x=rig({turnFrontOnly:true,blinkBoth:both,turnSync:true,follow:true,
            mode_comfort:look(84,62),mode_sport:look(95,71),mode_eco:look(46,27)},diag);
        const drain=async()=>{for(let i=0;i<18 && queue.length;i++)await finish();check(!queue.length,'queue drains');};
        const verify=(u,l)=>x.lights.lights.forEach(light=>{
            const prev=x.lights._last.get(light);
            check(prev && prev.bright===(light.part==='upper'?u:l),'both zones restored to latest profile');
        });
        x.control.mode('comfort');await drain();verify(84,62);
        const start=writes.length;
        x.control.turn('left',true);strip(1,100);
        x.control.mode('sport');x.control.turn('left',false);await finish();
        if(both){strip(2,100);await finish();}
        strip(1,0);await finish();
        if(both){strip(2,0);await finish();}
        check(!queue.length,'profile does not occupy dark half');
        x.control.mode('eco');
        check(!queue.length && writes.slice(start).every(w=>w[2]===1 || (both && w[2]===2)),
            'no dashboard or unselected strip writes between edges');
        if(!both)check(x.lights._last.get(x.lights.lights[1]).bright===62,'bottom kept its previous brightness');
        x.control.turn('left',true);strip(1,100);
        x.control.turn(null);await finish();strip(1,46);
        await drain();verify(46,27);
        x.control.turn('left',true);await drain();
        x.control.turn('right',true);strip(4,100);await drain();
        check(x.lights._last.get(x.lights.lights[0]).bright===46,'old side restored during reversal');
        x.control.mode('comfort');x.control.turn(null);await drain();verify(84,62);
        x.control.turn('left',true);x.control.carColour();
        x.control.mode(null);await drain();
        check(x.lights._last.get(x.lights.lights[0]).bright===100,'stock selection cannot cancel an active blink');
        x.control.turn(null);await drain();check(!x.lights._last.size,'stock control returned after cancellation');
        x.lights.stop();
    }
    console.log('ambient turn sync: ' + checks + ' checks passed');
}
slow().catch((err) => { console.error(err); process.exitCode = 1; });
