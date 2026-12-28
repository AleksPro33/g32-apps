'use strict';
// Run after the Warm-Up preview build. No live proxy, diagnostic socket or vehicle.
const assert = require('assert');
const load = name => require('../dist/warmup/source/javascript/' + name);
const { Gearbox, Moving } = load('gearbox');
const { ReadOnlyDiag } = load('kit/readonly-diag');
const eq = assert.strictEqual, log = { info() {}, warn() {} };
const ctx = { settings: { get: () => '0F21D0' } };
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fallback(invalid) {
    const calls = [], g = new Gearbox(ctx, log);
    g.link = { read: async (target, did) => {
        eq(target, 0x18);
        calls.push(did);
        if (did === 0xDA12) return [0x62, 0xda, 0x12, 0, 130 + calls.length];
        if (calls.length > 2) return [0x62, 0x60, 0, 130];
        if (invalid instanceof Error) throw invalid;
        return invalid;
    } };
    try {
        for (let n = 0; n < 3; n++) { await g._poll(); assert(g.timer); eq(g.temp(), null); }
        await g._poll(); eq(g.temp(), 86); eq(g.label(), 'EGS DA12');
        for (let n = 0; n < 4; n++) await g._poll();
        eq(g.temp(), 90); eq(g.label(), 'EGS 6000');
        assert.deepStrictEqual(calls, [0x6000, 0x6000, 0xda12, 0xda12, 0xda12, 0xda12, 0xda12, 0x6000]);
    } finally { g.stop(); }
}

async function check() {
    for (const invalid of [null, [0x7f, 0x22], [0x62, 0x60, 0, 255], [0x62, 0xda, 0x12, 0, 100], Error('timeout')])
        await fallback(invalid);
    const disabled = new Gearbox({settings: {get: () => 'off'}}, log);
    const calls = [];
    disabled.link = {read: async (ecu, did) => { calls.push(did); return null; }};
    for (let n = 0; n < 5; n++) await disabled._poll();
    disabled.stop();
    assert.deepStrictEqual(calls, Array(5).fill(0x6000));
    const m = new Moving(false);
    m.put(50, 1000); m.put(80, 21000); eq(m.get(21000), null);
    m.put(81, 21200); eq(m.get(21200), 81);
    m.put(85, 200); eq(m.get(200), null);

    let visible = true, change, emit, pending, service, basic, shutdown = 0;
    // The test must never try to acquire a real grant, even on a host running the service.
    load('kit/g32-queue').required = () => false;
    const signals = {
        watch: async (iface, id, fields, logger, opts) => {
            if (fields.basicDataSet) {
                assert(opts.latestOnly); service = opts.onService;
                basic = raw => fields.basicDataSet({valueTemperatureTransmissionOil:raw});
            }
            return { shutdown: () => { shutdown++; } };
        },
        proxy: async () => ({}), on: (p, key, fn) => { emit = fn; },
        onAvailable: (p, fn) => fn(true),
        call: () => { emit([0,0,0,0,0,0,0x18,0,0,0x7f,0x22,0x78]); return 'NO_ERROR'; }
    };
    const g = new Gearbox({signals, ui: { onVisible: f => { change = f; } }}, log, () => visible).start();
    await tick();
    eq(g.link.hardTimeoutMs, 12000);
    eq(new ReadOnlyDiag(signals, log).hardTimeoutMs, 0);
    const bounded = await new ReadOnlyDiag(signals, log, {hardTimeoutMs: 40}).init();
    let watchdog;
    try {
        const fail = new Promise((resolve, reject) => {
            watchdog = setTimeout(() => reject(Error('NRC 78 did not time out')), 1000);
        });
        eq(await Promise.race([bounded.read(0x18, 0x6000), fail]), null);
        eq(bounded.stats.missed, 1);
    } finally { clearTimeout(watchdog); }
    basic(100); basic(101); eq(g.temp(), 53);
    service('offline'); eq(g.temp(), null);
    basic(105); eq(g.temp(), null);
    let cancels = 0, reads = 0;
    g.link = { ready: true, cancel: () => { cancels++; },
        read: () => new Promise(resolve => { pending = resolve; reads++; }) };
    const old = g._poll();
    visible = false; change('MAIN', false); eq(cancels, 1);
    await g._poll(); eq(reads, 1); eq(g.timer, null);
    visible = true; change('MAIN', true);
    const timer = g.timer; assert(timer);
    pending([0x62, 0x60, 0, 100]); await old; eq(g.temp(), null); eq(g.timer, timer);
    const last = g._poll();
    g.stop(); eq(cancels, 2);
    pending([0x62, 0x60, 0, 120]); await last;
    basic(106); basic(107);
    eq(g.timer, null); eq(g.temp(), null); eq(shutdown, 1);
    console.log('Warmup EGS: malformed, fallback, recovery, pending deadline, expiry, visibility and stop OK');
}
check().catch(e => { console.error(e); process.exit(1); });
