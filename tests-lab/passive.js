'use strict';
const assert = require('assert');
const eq = assert.deepStrictEqual;
const {channels,create} = require('../apps/g32_lab/passive');
const manifest = require('../apps/g32_lab/app.json').signals;
const keys = channels.map(c => c.key);
eq(keys,'speed heatDR heatPS heatDRR heatPSR ventDR ventPS turn turn2 stalk stalk2 lamps msa brake knob'.split(' '));
const config = {};
for (const c of channels) {
    const flags = manifest[c.iface][c.field];
    eq(flags,/^heat/.test(c.key) || c.key === 'knob' ? 'rs' : 's');
    if (!config[c.iface]) config[c.iface] = {fields:{}};
    config[c.iface].fields[c.field] = {getter:flags === 'rs',notifier:true};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
    const f = {values:[], states:{}, watches:[],closed:0,gets:0};
    f.signals = {
        loadConfig:iface => config[iface],
        async watch(iface,instance,handlers,log,options) {
            f.watches.push({iface,instance,handlers,log,options});
            options.onService('online');
            Object.keys(handlers).forEach(field => options.onSubscription(field,'ok'));
            if (f.delay) await f.delay;
            return {proxy:{getValue(){f.gets++;}},shutdown(){ f.closed++; }};
        }
    };
    f.rx = create(f.signals,(k,v) => f.values.push([k,v]),(k,s) => {f.states[k] = s;});
    f.watch = k => f.watches.find(w => w.iface === channels[keys.indexOf(k)].iface);
    f.send = (k,v) => f.watch(k).handlers[channels[keys.indexOf(k)].field](v);
    f.good = (k,v,n) => {
        const before = f.values.length;
        f.send(k,v);
        eq(f.values.slice(before),[[k,n]]);
        eq(f.states[k],'listening');
    };
    f.bad = (k,v) => {
        const before = f.values.length;
        f.send(k,v);
        eq(f.values.length,before);
        eq(f.states[k],'invalid');
    };
    return f;
}
async function values() {
    const f = fixture();
    eq(f.watches.length,0);
    await f.rx.start(); await f.rx.start();
    eq(f.watches.length,6);
    for (const w of f.watches) {
        eq([w.instance,w.log,w.options.manualRead,w.options.pollMs],['1',null,true,undefined]);
        eq(Object.keys(w.handlers).sort(),Object.keys(config[w.iface].fields).sort());
    }
    f.good('speed',{speedVehicleCentreOfGravity:65},65/64);
    f.good('speed',{speedVehicleCentreOfGravity:0},0);
    for (const raw of [null,false,65535,65536,-1,1.2,'0',NaN]) f.bad('speed',{speedVehicleCentreOfGravity:raw});
    for (const k of keys.slice(1,7)) {
        f.good(k,0,0);
        const field = channels[keys.indexOf(k)].field.replace('Heating','Heater');
        f.good(k,{outer:[{[field]:'STUFE_3'}]},3);
        f.bad(k,[{level:0},{level:1}]);
        f.bad(k,'STUFE_4');
        f.bad(k,{statusSeatClimateOther:{level:1}});
    }
    f.good('turn',{activeFunctionIndicateDirection:8},2);
    f.good('turn2',{controlIndicateDirection:8},3);
    f.good('turn',{activeFunctionIndicateDirection:'DAUERBLINKEN_LINKS'},1);
    f.bad('turn',{activeFunctionIndicateDirection:255,controlIndicateDirection:1});
    f.good('stalk',{operationColumnStalks:8},1);
    f.good('stalk2',{operationColumnStalks:2},2);
    f.good('stalk',0,0);
    f.bad('stalk',3);
    f.good('lamps',{statusIndicateDirection:'BEIDE_BLINKER_AUS'},0);
    f.good('lamps',{statusIndicateDirection:3},3);
    f.good('brake',{statusContactHandBrake:1},0);
    f.good('brake',{statusContactHandBrake:'HANDBREMSE_ANGEZOGEN'},1);
    f.bad('brake',{statusContactHandBrake:0});
    f.good('msa',{statusFunctionMSA:'MSA_AKTIVIERT'},1);
    f.bad('msa',{statusFunctionMSA:3});
    f.good('knob',{frontRotaryEncoderPushButton:'DREHGEBER_KURZ_GEDRUECKT'},1);
    const n = f.values.length;
    f.send('knob',{frontRotaryEncoderPushButton:1,frontRotaryEncoderDeflection:2,frontRotaryEncoderOperation:99});
    eq(f.values.length,n);
    f.good('knob',{frontRotaryEncoderPushButton:2},2);
    f.good('knob',{frontRotaryEncoderPushButton:'KEINE_BETAETIGUNG'},0);
    f.bad('knob',{frontRotaryEncoderPushButton:15});
    f.good('knob',{frontRotaryEncoderPushButton:0},0);
    for (const k of keys) {
        f.bad(k,{other:0});
        f.bad(k,null);
        f.bad(k,'toString');
    }
    const service = f.watch('speed').options.onService;
    const count = f.values.length;
    service('offline'); f.send('speed',{speedVehicleCentreOfGravity:0});
    eq([f.states.speed,f.values.length],['offline',count]);
    service('online'); f.good('speed',{speedVehicleCentreOfGravity:64},1);
    await f.rx.stop(); await f.rx.stop();
    service('offline'); f.send('speed',{speedVehicleCentreOfGravity:64});
    eq([f.closed,f.gets,f.values.length,f.states.speed],[6,0,count+1,'listening']);
}
async function delayed() {
    const f = fixture();
    let done;
    f.delay = new Promise(resolve => { done = resolve; });
    f.rx.start(); await tick();
    f.rx.stop(); f.rx.start(); await tick();
    f.send('heatDR',2); eq(f.values,[]);
    done(); await f.rx.start();
    eq([f.closed,f.watches.length],[6,12]);
    f.send('heatDR',2); eq(f.values,[]);
    await f.rx.stop(); eq(f.closed,12);
}
async function missing() {
    const f = fixture();
    f.signals.loadConfig = iface => iface === channels[1].iface ?
        {fields:{statusSeatHeatingDR:{getter:true},statusSeatHeatingPS:{notifier:true}}} : config[iface];
    const watch = f.signals.watch;
    f.signals.watch = (iface,...args) => {
        if (iface === channels[0].iface) throw Error('unavailable');
        return watch(iface,...args);
    };
    await f.rx.start();
    eq([f.states.speed,f.states.heatDR,f.states.heatDRR,f.states.heatPS],['error','missing','missing','listening']);
    f.watch('heatPS').options.onSubscription('statusSeatHeatingPS','failed');
    eq(f.states.heatPS,'error');
    await f.rx.stop();
}
(async () => {
    await values(); await delayed(); await missing();
    console.log('G32 Lab passive: 15 channels, event-only access, invalid values, offline and restart OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
