'use strict';
// A real ReadOnlyDiag and transaction layer, with synthetic native transport
// and Comfort grants only. Run after building the Warm-Up preview.
const assert = require('assert');
const load = name => require('../dist/warmup/source/javascript/' + name);
const queue = load('kit/g32-queue'), create = load('atf-background');
const eq = assert.strictEqual, step = () => new Promise(resolve => setImmediate(resolve));
const clock = Date.now, take = queue.take;

async function check() {
    let ms = 100000, mode = 'ok', onReply, onPanic, available, dispatch, shutdowns = 0;
    Date.now = () => ms;
    const calls = [], tickets = [], log = [], rows = [], fields = {}, services = {};
    const handle = { shutdown() { shutdowns++; } };
    queue.take = async opts => {
        tickets.push(opts);
        if (mode === 'busy') throw Error('G32_QUEUE_BUSY');
        const grant = { valid: () => true, release() {} };
        if (mode === 'cache') Object.assign(grant, {data:[98,96,0,131], age:600});
        return grant;
    };
    const signals = {
        async watch(iface, id, f, logger, opts) {
            assert(opts.latestOnly);
            Object.assign(fields, f);
            services[id] = opts.onService;
            return handle;
        },
        async proxy() {
            return { shutdown: handle.shutdown, callMethod(name, args, timeout) {
                calls.push([name, args.targetAddress, args.serviceID, ...args.udsData, timeout]);
                onReply([0,0,0,0,0,0,24,0,0,98,96,0, mode === 'bad' ? 255 : 130]);
                return 'NO_ERROR';
            } };
        },
        on(p, name, fn) { onReply = fn; },
        onAvailable(p, fn) { available = fn; fn(true); },
        call(p, name, args, timeout) {
            if (mode === 'defer') return new Promise((ok, fail) => {
                dispatch = () => { try { ok(p.callMethod(name, args, timeout)); } catch (e) { fail(e); } };
            });
            return p.callMethod(name, args, timeout);
        }
    };
    const atf = create({signals, onPanic: fn => { onPanic = fn; },
        log: {info: s => log.push(s), warn: s => log.push(s)}}, (v, at) => rows.push([v, at]));
    let repeat = false;
    const pulse = async delta => { ms += delta; if (repeat) car(10); atf.rpm(850); await step(); };
    async function run(delta) { await pulse(delta); await pulse(150); await pulse(150); }
    const car = n => fields.VehicleCondition({statusConditionVehicle:n});
    const power = n => fields.powerStateDetailed(n);
    atf.rpm(0); atf.rpm(850); await pulse(5000); await pulse(1);
    eq(onReply, undefined);
    await pulse(300); await pulse(200); eq(tickets.length, 0);
    car(10); await pulse(500); eq(tickets.length, 0);
    power(99); await pulse(200); eq(tickets.length, 1);
    assert.deepStrictEqual(rows, [[90, ms]]);
    assert.deepStrictEqual(tickets[0], {priority:'lab', wait:0, ttl:5500, key:'18:22:6000', age:750});
    repeat = true;
    for (let n = 0; n < 13; n++) await pulse(1000);
    eq(tickets.length, 1);
    mode = 'cache'; await pulse(1000);
    assert.deepStrictEqual(rows[1], [91, ms - 600]); eq(calls.length, 1);
    atf.basic(83); await run(15000); eq(tickets.length, 2);
    mode = 'busy'; await run(5500); eq(tickets.length, 3); eq(calls.length, 1);
    await run(15000); eq(tickets.length, 3);
    mode = 'bad'; await run(15000); eq(rows.length, 2); eq(calls.length, 2);
    mode = 'ok'; await run(31000); eq(tickets.length, 4);
    atf.visible(true); await run(60000); eq(tickets.length, 4);
    repeat = false;
    atf.visible(false); car(12); await run(1000);
    car(10); power(7); await run(1000);
    power(99); services['1']('offline'); car(10); await run(1000);
    services['1']('online'); car(10); onPanic(true); await run(1000);
    onPanic(false); available(false); await run(1000);
    eq(tickets.length, 4);
    available(true); await run(5000); eq(tickets.length, 4);
    repeat = true; await run(1000); eq(rows.length, 3);
    mode = 'defer';
    for (const cancel of [() => atf.visible(true), () => atf.basic(88), () => atf.rpm(0),
        () => car(1), () => power(7), () => { ms += 3100; }, () => atf.stop()]) {
        atf.visible(false); atf.basic(null); car(10); power(99);
        dispatch = null; await run(15000); assert(dispatch);
        cancel(); dispatch(); await step();
        eq(calls.length, 3); eq(rows.length, 3);
    }
    await run(60000); eq(shutdowns, 3); eq(tickets.length, 12);
    for (const args of calls) assert.deepStrictEqual(args, ['sendTasuRequest',24,34,96,0,1500]);
    eq(log.filter(s => /deg C/.test(s)).length, 1);
    assert(log.some(s => s.includes('backing off')));
    let attempts = 0;
    const recovering = create({signals:Object.assign({}, signals, {
        proxy() {
            if (++attempts === 1) throw Error('TASU starting');
            return signals.proxy();
        }
    }), log:{ info() {}, warn() {} }}, (v, at) => rows.push([v, at]));
    async function burst(delta) {
        ms += delta;
        for (let i = 0; i < 3; i++) { ms += 150; recovering.rpm(850); await step(); }
    }
    mode = 'ok';
    await burst(0); eq(attempts, 1);
    await burst(30000); eq(attempts, 1);
    await burst(30000); eq(attempts, 2);
    car(10); power(99);
    await burst(10); eq(calls.length, 4); eq(rows.length, 4);
    recovering.stop();
    console.log('Warmup ATF background: guards, low priority, cache, pacing, backoff, delayed sends and shutdown OK');
}
function restore() { Date.now = clock; queue.take = take; }
check().then(restore, e => { restore(); console.error(e); process.exitCode = 1; });
