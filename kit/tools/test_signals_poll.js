'use strict';
// kit/signals: a watch's re-read (opts.pollMs) stops when the watch is shut down (it went on asking a proxy that was
// shut down; the Fault Scanner and Service now shut their cluster watches when their page is left). No SDK, fake
// native module; Node 8 too:
//   node kit/tools/test_signals_poll.js
const path = require('path');
const Module = require('module');
let gets = 0, shut = 0;
const subscriptions=[];
const fake = {
    buildProxy: async () => ({
        init: async () => {}, subscribeToAvailability: (fn) => fn(true), isAvailable: () => true,
        subscribe: ({name}) => {
            subscriptions.push(name);
            if(name==='denied')throw Object.assign(Error('rejected'),{code:'E_TEST'});
        },
        getValue: async () => { gets++; return {}; }, shutdown: () => { shut++; },
    }),
};
// the interface's config, as build.py puts it next to the app (a made-up interface: one field with a getter)
const fs = require('fs');
const readFile = fs.readFileSync;
fs.readFileSync = function (f) {
    if (/de_test_Poll\.json$/.test(String(f))) return JSON.stringify({ fields: {
        value: { getter: true }, live: { getter:true,notifier:true }, denied:{notifier:true}
    } });
    return readFile.apply(this, arguments);
};
const load = Module._load;
Module._load = function (req, parent, isMain) { return req === 'someip' ? fake : load.call(this, req, parent, isMain); };
const signals = require(path.join(__dirname, '..', 'runtime', 'signals'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL ' + m); } };
(async () => {
    const w = await signals.watch('de.test.Poll', '1', { value: () => {} }, null, { pollMs: 20 });
    ok(!w.error, 'watched (' + w.error + ')');
    await sleep(120);
    const before = gets;
    ok(before >= 3, 'polled while watched (' + before + ')');
    await w.shutdown();
    await sleep(20); const at = gets;
    await sleep(150);
    ok(gets === at && shut === 1, 'shut down: no more reads (' + at + ' -> ' + gets + '), the proxy shut down (' + shut + ')');
    // watching(): the app's watches on an interface, from the call until shut down (once) or failed
    const n = () => signals.watching('de.test.Poll');
    ok(n() === 0, 'none left after the shutdown (' + n() + ')');
    const a = signals.watch('de.test.Poll', '1', {}), b = await signals.watch('de.test.Poll', '1', {});
    ok(n() === 2, 'two watches, one counted while being set up (' + n() + ')');
    await b.shutdown(); await b.shutdown();
    ok(n() === 1, 'shut down twice: counted off once (' + n() + ')');
    await (await a).shutdown();
    await signals.watch('de.test.None', '1', {});
    ok(n() === 0 && signals.watching('de.test.None') === 0, 'none left, a failed watch not counted');
    const start=gets;
    subscriptions.length=0;
    let problem;
    const observed=[],states=[];
    const manual=await signals.watch('de.test.Poll','1',{value(){},live(){},denied(){},missing(){}},null,
        {manualRead:true,onSubscribeError:(f,e)=>{problem=f+' '+e.code;},
            onService(state){states.push(state);throw Error('observer failed');},
            onSubscription(f,state){observed.push(f+' '+state);throw Error('observer failed');}});
    await sleep(20);
    ok(gets===start && subscriptions.join(',')==='live,denied','manual mode has no implicit read or getter-only subscriptions');
    ok(problem==='denied E_TEST','error retains field name and native error code');
    ok(states.join(',')==='unknown,online,online' && manual.available,'callback and initial service check survive a broken observer');
    ok(observed.join(',')==='value skipped,live pending,live ok,denied pending,denied failed,missing skipped',
        'subscription observers cannot block a field or replace its result');
    await manual.shutdown();
    // Resolve real promises in reverse order. No real car or elapsed-time guesses.
    const pending=[], got=[];
    let event, available, epoch=1;
    fake.buildProxy=async()=>({
        init:async()=>{}, subscribeToAvailability:fn=>{available=fn;},
        isAvailable:()=>true, subscribe:o=>{event=o.onReceive;},
        getValue:()=>new Promise(resolve=>pending.push(resolve))
    });
    const step=()=>new Promise(resolve=>setImmediate(resolve));
    const guarded=await signals.watch('de.test.Poll','1',{live:v=>got.push(v)},null,
        {latestOnly:true,readEpoch:()=>epoch});
    event(25); pending.shift()(24); await step();
    ok(got.join() === '25','late pressure get must not replace an event');
    available(true); available(true); await step();
    pending.pop()(26); pending.pop()(23); await step();
    ok(got.join() === '25,26','only the newest request is accepted');
    available(true); await step(); epoch++; pending.shift()(21); await step();
    available(true); await step(); available(false); pending.shift()(20); await step();
    available(true); await step(); await guarded.shutdown(); pending.shift()(19); event(18); await step();
    ok(got.join() === '25,26','old units, offline proxy and shutdown discard late callbacks');
    console.log('signals poll: ' + (fails ? fails + ' FAILED' : 'ok'));
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
