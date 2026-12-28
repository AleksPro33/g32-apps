'use strict';

const assert = require('assert');
const { Diag, parseDtcReply, replyTo } = require('../runtime/diag');
const log = { info() {}, warn() {} };

function testParser() {
    const standard = [2, 12], info = [0x17, 12, 1];
    const good = parseDtcReply(Buffer.from([0x59, 2, 4, 1, 2, 3, 5]), standard);
    assert.deepStrictEqual(good, {ok: true, nrc: null, available: 4, dtcs: [{code: '010203', status: 5}]});
    assert.strictEqual(parseDtcReply([0x59, 2, 12], standard).ok, true);
    for (const mask of [0, 1]) {
        const p = parseDtcReply([0x59, 2, mask], standard);
        assert.strictEqual(p.ok, false);
        assert.strictEqual(p.available, mask);
    }
    assert.strictEqual(parseDtcReply([0x59, 0x17, 1, 4], info).ok, true);
    assert.strictEqual(parseDtcReply([0x59, 0x17, 2, 4], info).ok, false);
    for (const uds of [null, [], [0x59, 2], [0x59, 2, 4, 1], [0x59, 2, 256],
        [0x59, 2, 4, 0, 1, -1, 0], [0x59, 2, 4, 1, 2, 3, undefined], [0x59, 2, '4']]) {
        assert.strictEqual(parseDtcReply(uds, standard).ok, false);
    }
    for (const params of [null, [], [2], [2, '12'], [0x17, 12]]) {
        assert.strictEqual(parseDtcReply([0x59, 2, 12], params).ok, false);
    }
    assert.strictEqual(parseDtcReply([0x7f, 0x19, 0x31], standard).nrc, 0x31);
    assert.strictEqual(parseDtcReply([0x7f, 0x22, 0x31], standard).nrc, null);
}

async function testLink() {
    let watches = 0, proxies = 0, subscriptions = 0, availability = 0, receive, feed;
    const sig = {
        watch: async () => { watches++; },
        proxy: async () => { if (++proxies === 1) throw Error('proxy'); return {}; },
        on: async (p, event, fn) => { subscriptions++; receive = fn; },
        onAvailable: async (p, fn) => { if (++availability === 1) throw Error('availability'); fn(false); },
        call: async () => { feed(); return 'NO_ERROR'; }
    };
    const d = new Diag(sig, log);
    await Promise.all([d.init(), d.init()]);
    assert(d.error && !d.p);
    await d.init();
    assert(d.error && !d.p);
    await Promise.all([d.init(), d.init()]);
    await d.init();
    assert.deepStrictEqual([watches, proxies, subscriptions, availability], [2, 2, 1, 2]);
    assert.strictEqual(d.error, null);
    assert.strictEqual(d.available, false);
    const frame = (ecu, uds) => receive({errorCode: 'NO_ERROR', udsResponse: [0,0,0,0,0,0,ecu,0,0].concat(uds)});
    const did = [0xf1, 0x50];
    feed = () => {
        frame(0x18, [0x62, 0xf1, 0x50, 7]); frame(0x12, [0x62, 0xf4, 0x0c, 1]);
        frame(0x12, [0x7f, 0x19, 0x31]); frame(0x12, [0x62, 0xf1, 0x50, 3]);
    };
    assert.deepStrictEqual(await d.physical(0x12, 0x22, did, 100, replyTo(0x22, did)), [0x62, 0xf1, 0x50, 3]);
    const good = [0x59, 0x17, 1, 4], wrong = [0x59, 0x17, 2, 4];
    feed = () => {
        frame(0x12, [0x7f, 0x19, 0x78]); frame(0x18, good); frame(0x18, [0x7f, 0x19, 0x31]);
        frame(0x18, wrong); frame(0x40, wrong);
        setTimeout(() => frame(0x12, good), 55);
    };
    const got = await d.functional(0x19, [0x17, 12, 1], {idleMs: 15, maxMs: 250});
    assert.deepStrictEqual([...got], [[0x12, good], [0x18, good]]);
    let keep;
    feed = () => { keep = setInterval(() => frame(0x12, [0x7f, 0x19, 0x78]), 5); };
    const start = Date.now();
    try { await d.functional(0x19, [2, 12], {idleMs: 15, maxMs: 50}); }
    finally { clearInterval(keep); }
    assert(Date.now() - start < 500);
    assert.strictEqual(d.listenerCount('frame'), 0);
    assert.strictEqual(d.listenerCount('tasError'), 0);

    // A native call waiting to dispatch must not start after the scan times out.
    let delayed, sent = 0;
    d.p.callMethod = () => { sent++; };
    sig.call = endpoint => new Promise(resolve => { delayed = () => resolve(endpoint.callMethod()); });
    let failure;
    try { await d.functional(0x19, [2, 12], {maxMs: 25}); } catch (e) { failure = e; }
    assert(failure && /deadline/.test(failure.message));
    assert.throws(delayed, /deadline/);
    assert.strictEqual(sent, 0);
    assert.strictEqual(d.listenerCount('frame'), 0);
}

async function testQueueRevocation() {
    const queue = require('../runtime/g32-queue');
    const take = queue.take, required = queue.required;
    let valid = true, releases = 0, sent = 0;
    queue.required = () => true;
    queue.take = async () => ({ valid: () => valid, release: () => { releases++; } });
    try {
        const d = new Diag({call: async endpoint => {
            valid = false; // Queue revoked between scheduling and native dispatch.
            return endpoint.callMethod();
        }}, log);
        d.available = true;
        d.p = {callMethod: () => { sent++; return 'NO_ERROR'; }};
        let error;
        try { await d.functional(0x19, [2, 12], {maxMs: 200}); } catch (e) { error = e; }
        assert(error && /G32_QUEUE_REVOKED/.test(error.message));
        assert.deepStrictEqual([sent, releases, d.listenerCount('frame')], [0, 1, 0]);
    } finally { queue.take = take; queue.required = required; }
}

(async () => { testParser(); await testLink(); await testQueueRevocation(); console.log('DTC reply, shared bus, recovery and deadline checks passed.'); })()
    .catch(e => { console.error(e); process.exitCode = 1; });
