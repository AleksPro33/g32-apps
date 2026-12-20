'use strict';
const assert = require('assert');
const {create, keys, iface} = require('../apps/g32_lab/receiver');
const equal = assert.deepStrictEqual;
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
    let done;
    const promise = new Promise(resolve => { done = resolve; });
    return {promise, done};
}

// Simulate the Kit manualRead contract. Nothing here opens a connection.
function fixture(access, get, pending) {
    const state = {values:[], codes:[], calls:[], watches:[], closes:0};
    const fields = {};
    access.forEach((mode,i) => {
        if (mode) fields[keys[i]] = {getter:mode.includes('r'), notifier:mode.includes('s')};
    });
    state.signals = {
        loadConfig(name) { equal(name,iface); return {fields}; },
        async watch(name, instance, handlers, logger, options) {
            state.watches.push({name, instance, handlers, logger, options});
            options.onService('unknown');
            options.onService('online');
            Object.keys(handlers).forEach(key => {
                options.onSubscription(key, fields[key].notifier ? 'ok' : 'skipped');
            });
            if (pending) await pending.promise;
            return {
                available:true,
                proxy:{getValue(key,ms) {
                    state.calls.push(key);
                    return get(keys.indexOf(key),ms);
                }},
                shutdown() { state.closes++; }
            };
        }
    };
    state.rx = create(state.signals, (i,v,source) => state.values.push([i,v,source]), (i,c) => {state.codes[i]=c;});
    return state;
}

async function contract() {
    equal(iface,'de.bmw.infotainment.climate.Climate');
    equal(keys,['DR','PS','DRR','PSR'].map(s => 'statusSeatHeating'+s));
    const manifest = require('../apps/g32_lab/app.json').signals;
    equal(Object.keys(manifest[iface]).filter(k => /^statusSeatHeating/.test(k)),keys);
    keys.forEach(k => equal(manifest[iface][k],'rs'));
    const f = fixture(['rs','r','s',null],i => i === 0 ? 0 : {statusSeatHeaterPS:'STUFE_2'});
    await f.rx.read();
    equal(f.watches.length,0);
    f.rx.start(); f.rx.start(); await tick();
    equal(f.watches.length,1);
    const w = f.watches[0];
    equal([w.name,w.instance,w.logger,w.options.manualRead,w.options.pollMs],[iface,'1',null,true,undefined]);
    equal(Object.keys(w.handlers),keys.slice(0,3));
    equal(f.calls,keys.slice(0,2));
    equal(f.values,[[0,0,'read'],[1,2,'read']]);
    equal(f.codes,['listening','readOnly','listening','missing']);
    const event = w.handlers[keys[2]];
    event({outer:[{statusSeatHeaterDRR:'STUFE_3'}]});
    event('1');
    f.codes[2] = 'stale'; // the experiment aged out this sample
    event(1);
    equal(f.codes[2],'listening');
    equal(f.values.slice(2),[[2,3,'event'],[2,1,'event'],[2,1,'event']]);
    const cycle = {}; cycle.outer = cycle;
    for (const bad of [false,null,4,-1,1.5,'STUFE_4','RESERVIERT',{},cycle,
        {statusSeatHeaterDR:1},{statusSeatHeatingPSR:{level:1}},[{level:0},{level:1}]]) {
        event(bad);
        equal(f.values[f.values.length-1],[2,null,'event']);
        equal(f.codes[2],'bad');
    }
    event(0); equal(f.codes[2],'listening');
    await f.rx.stop(); await f.rx.stop();
    const n = f.values.length;
    w.options.onService('offline'); event(1); await f.rx.read();
    equal([f.closes,f.values.length,f.codes[2]],[1,n,'listening']);
}

async function ordering() {
    const hold = deferred();
    const f = fixture(['rs','r','r','r'],i => i === 0 ? hold.promise : i);
    f.rx.start(); await tick();
    const w = f.watches[0];
    f.rx.read(); f.rx.read(); await tick();
    equal(f.calls,[keys[0]]);
    w.handlers[keys[0]](3);
    hold.done(0); await tick();
    equal(f.calls,keys);
    equal(f.values,[[0,3,'event'],[1,1,'read'],[2,2,'read'],[3,3,'read']]);
    await f.rx.stop();

    const late = deferred();
    const g = fixture(['r'],() => g.calls.length === 1 ? late.promise : 2);
    g.rx.start(); await tick();
    const options = g.watches[0].options;
    options.onService('offline'); await g.rx.read();
    equal(g.codes[0],'offline');
    options.onService('online');
    late.done(3); await tick();
    equal(g.values,[[0,2,'read']]);
    await g.rx.stop();
}

async function errors() {
    const f = fixture(['rs','r','s','rs'],i => {
        if (i===1) throw Error('rejected');
        return Promise.reject(Error('timeout'));
    });
    f.rx.start(); await tick();
    equal(f.codes,['timeout','failed','listening','timeout']);
    const w = f.watches[0];
    w.options.onSubscription(keys[2],'failed');
    w.handlers[keys[0]](1);
    await f.rx.read();
    equal(f.codes,['listening','failed','failed','timeout']);
    equal(f.values,[[0,1,'event']]);
    await f.rx.stop();
    const g = fixture(['s']);
    g.signals.watch = () => ({error:'native unavailable'});
    g.rx.start(); await tick(); equal(g.codes[0],'failed');
    await g.rx.stop();
    g.signals.watch = () => { throw Error('setup'); };
    g.rx.start(); await tick(); equal(g.codes[0],'failed');
    await g.rx.stop();
    const late = deferred();
    const h = fixture(['r','r'],() => late.promise);
    h.rx.start(); await tick();
    await new Promise(resolve => setTimeout(resolve,750));
    equal(h.codes[0],'timeout');
    await h.rx.read();
    equal(h.calls,[keys[0]]);
    late.done(2); await tick(); equal(h.values,[]);
    await h.rx.read();
    equal(h.values,[[0,2,'read'],[1,2,'read']]);
    await h.rx.stop();
}

async function restart() {
    const setup = deferred(), read = deferred();
    const f = fixture(['rs'],() => read.promise,setup);
    f.rx.start(); await tick();
    const old = f.watches[0];
    f.rx.stop(); f.rx.start(); await tick();
    equal(f.watches.length,1);
    setup.done(); await tick();
    equal([f.watches.length,f.closes,f.calls.length],[2,1,1]);
    old.handlers[keys[0]](3); old.options.onService('offline');
    equal(f.values,[]); equal(f.codes[0],'listening');
    await f.rx.stop();
    read.done(1); await tick();
    equal(f.closes,2); equal(f.values,[]);
}

(async () => {
    await contract();
    await ordering();
    await errors();
    await restart();
    console.log('G32 Lab receiver: contract, decoding, ordering, errors, shutdown and restart OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
