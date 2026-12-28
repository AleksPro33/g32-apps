'use strict';
// Run in a standalone Node process after a preview build. Exercise the real
// ReadOnlyDiag, transaction, grant and queue wire format with no native I/O.
const assert = require('assert'), net = require('net');
const load = name => require('../dist/warmup/source/javascript/' + name);
const create = load('atf-background'), queue = load('kit/g32-queue');
const eq = assert.strictEqual, step = () => new Promise(resolve => setImmediate(resolve));
const clock = Date.now, connect = net.createConnection;
const positive = [0x62, 0xf1, 0x50, 0x0f, 0x1f, 0xe8];
const request = ['sendTasuRequest', 0x12, 0x22, 2, 0xf1, 0x50];
const lease = { v: 1, op: 'take', priority: 'lab', wait: 0, ttl: 5500 };

function session(options) {
    const s = Object.assign({ ms: Date.UTC(2026, 11, 28, 12), needed: true, front: true, active: 10, power: 99,
        calls: [], takes: [], times: [], releases: [], accepted: [], temps: [], busy: 0 }, options);
    Date.now = () => s.ms;
    // Unknown DIDs require a lease but cannot use the Comfort value cache.
    // Intercept the socket rather than take() to test exactly what goes on the wire.
    net.createConnection = () => {
        const events = {};
        Promise.resolve().then(() => events.connect());
        return {
            on(name, fn) { events[name] = fn; },
            write(line) {
                s.takes.push(JSON.parse(line));
                s.times.push(s.ms);
                const busy = s.busy > 0;
                if (busy) s.busy--;
                const grant = busy ? {v:1, ok:false, reason:'busy'} : {v:1, ok:true};
                if (s.unsolicitedCache) Object.assign(grant, {data:positive, age:100});
                const deliver = () => events.data(Buffer.from(JSON.stringify(grant) + '\n'));
                if (s.delay === 'grant') s.grant = deliver;
                else deliver();
            },
            end(line) { if (line) s.releases.push(JSON.parse(line)); },
            destroy() {}, setTimeout() {}, unref() {}
        };
    };
    const fields = {}, log = { info() {}, warn() {} };
    const signals = {
        async watch(iface, id, f) {
            Object.assign(fields, f);
            if (f.powerStateDetailed) f.powerStateDetailed(s.power);
            if (f.VehicleCondition) f.VehicleCondition({statusConditionVehicle:s.active});
            return {};
        },
        async proxy() {
            return { callMethod(name, args) {
                s.calls.push([name, args.targetAddress, args.serviceID, args.udsDataLength, ...args.udsData]);
                const data = args.targetAddress === 0x18 ? [0x62,0x60,0,120] : s.data || positive;
                const send = () => s.emit([0,0,0,0,0,0,args.targetAddress,0,0].concat(data));
                if (s.delay === 'reply') s.reply = send;
                else send();
                return 'NO_ERROR';
            } };
        },
        on(p, name, fn) { s.emit = fn; },
        onAvailable(p, fn) { fn(true); },
        call(p, name, args, timeout) {
            if (s.delay !== 'send') return p.callMethod(name, args, timeout);
            return new Promise((ok, fail) => {
                s.send = () => { try { ok(p.callMethod(name, args, timeout)); } catch (e) { fail(e); } };
            });
        }
    };
    const engine = {
        needsDde() { return s.needed; },
        acceptDde(uds) {
            s.accepted.push(Array.from(uds));
            s.needed = false;
            return true;
        }
    };
    const reader = s.reader = create({signals, log, onPanic(fn) { s.panic = fn; }}, v => s.temps.push(v), engine);
    reader.visible(s.front);
    s.run = async (count, until) => {
        for (let i = 0; i < count; i++) {
            s.ms += 250;
            if (fields.VehicleCondition && !s.silent) fields.VehicleCondition({statusConditionVehicle:s.active});
            if (s.passive) reader.basic(81);
            reader.rpm(850);
            await step();
            if (until && s[until]) break;
        }
    };
    s.sleep = () => fields.powerStateDetailed(7);
    return s;
}

async function check() {
    eq(queue.key(0x12, 0x22, [0xf1,0x50]), undefined);
    eq(queue.key(0x18, 0x22, [0x60,0]), '18:22:6000');
    for (const flags of [{front:true}, {front:false, passive:true}, {front:true, passive:true}]) {
        const s = session(flags);
        await s.run(8); // 1.75 s elapsed since the first packet
        eq(s.takes.length, 0);
        await s.run(40);
        assert.deepStrictEqual(s.accepted, [positive]);
        await s.run(520);
        assert.deepStrictEqual(s.takes, [lease]);
        assert.deepStrictEqual(s.calls, [request]);
        assert.deepStrictEqual(s.releases, [{v:1, op:'done'}]);
        eq(s.temps.length, 0);
        s.reader.stop();
    }

    const busy = session({busy:1});
    await busy.run(16); eq(busy.takes.length, 1); eq(busy.calls.length, 0);
    await busy.run(520);
    assert.deepStrictEqual(busy.takes, [lease, lease]);
    assert.deepStrictEqual(busy.calls, [request]);
    assert.deepStrictEqual(busy.accepted, [positive]);
    busy.reader.stop();
    const rewind = session({busy:1});
    await rewind.run(16); eq(rewind.takes.length, 1);
    rewind.ms -= 3600000;
    await rewind.run(20); eq(rewind.takes.length, 1);
    await rewind.run(1); assert.deepStrictEqual(rewind.accepted, [positive]);
    rewind.reader.stop();
    const cached = session({unsolicitedCache:true});
    await cached.run(16); eq(cached.takes.length, 1);
    eq(cached.calls.length, 0); eq(cached.accepted.length, 0);
    cached.reader.stop();
    const denied = session({busy:1000});
    await denied.run(1440);
    assert.deepStrictEqual(denied.times.map(ms => ms - denied.times[0]), [0,5000,20000,65000]);
    eq(denied.calls.length, 0); eq(denied.accepted.length, 0);
    denied.reader.stop();
    for (const data of [[0x7f,0x22,0x31], positive.slice(0,5), positive.concat(0)]) {
        const malformed = session({data});
        await malformed.run(16);
        eq(malformed.accepted.length, 0); eq(malformed.calls.length, 1);
        malformed.data = positive;
        await malformed.run(32);
        assert.deepStrictEqual(malformed.accepted, [positive]);
        malformed.reader.stop();
    }

    // Both streams share the link. DDE remains valid across visibility changes,
    // but EGS is suppressed until the dashboard closes.
    const mixed = session({front:false});
    await mixed.run(4);
    assert.deepStrictEqual(mixed.temps, [80]);
    mixed.reader.visible(true);
    await mixed.run(100);
    assert.deepStrictEqual(mixed.accepted, [positive]); eq(mixed.temps.length, 1);
    mixed.reader.visible(false);
    await mixed.run(12);
    assert.deepStrictEqual(mixed.temps, [80,80]);
    eq(mixed.calls.length, 3); eq(mixed.accepted.length, 1);
    mixed.reader.stop();
    for (const delay of ['send','reply']) {
        const flip = session({delay});
        await flip.run(40, delay); assert(flip[delay]);
        flip.reader.visible(false); flip.reader.basic(80); flip.reader.visible(true);
        flip[delay](); await step();
        assert.deepStrictEqual(flip.calls, [request]);
        assert.deepStrictEqual(flip.accepted, [positive]);
        flip.reader.stop();
    }

    for (const flags of [{needed:false}, {active:1}, {power:7}, {paused:true}]) {
        const s = session(flags);
        if (flags.paused) s.panic(true);
        await s.run(40);
        eq(s.takes.length, 0); eq(s.calls.length, 0);
        s.reader.stop();
    }
    const known = session();
    await known.run(6); known.needed = false; await known.run(24);
    eq(known.takes.length, 0); known.reader.stop();
    const queued = session({delay:'grant'});
    await queued.run(40, 'grant'); assert(queued.grant);
    queued.needed = false;
    queued.grant(); await step();
    eq(queued.calls.length, 0); eq(queued.accepted.length, 0); queued.reader.stop();
    for (const delay of ['send', 'reply']) {
        for (const invalidate of [s => { s.needed = false; }, s => s.reader.rpm(0),
            s => s.sleep(), s => s.panic(true), s => { s.ms += 3500; }, s => s.reader.stop()]) {
            const s = session({delay});
            await s.run(40, delay);
            assert(s[delay], 'missing deferred ' + delay);
            invalidate(s); s[delay](); await step();
            eq(s.calls.length, delay === 'send' ? 0 : 1, 'stale dispatch ' + invalidate);
            eq(s.accepted.length, 0, 'stale DDE result ' + invalidate);
            eq(s.releases.length, 1);
            s.reader.stop();
        }
    }
    console.log('Warmup DDE: uncached lab F150, RPM, passive/MAIN, switching, busy 5/15/45s, malformed, cancel and late Vehicle2 OK');
}
function restore() { Date.now = clock; net.createConnection = connect; }
check().then(restore, e => { restore(); console.error(e); process.exit(1); });
