'use strict';
// Model the shared BDC writer. The grant can arrive after a phase change,
// independently of the time the body controller takes to acknowledge it.
const assert = require('assert');
const { Lights } = require('../../apps/ambient_config/lights');
const tick = () => new Promise(resolve => setImmediate(resolve));
const top = l => l.nad === 18;
const red = () => ({ rgb: [255, 0, 0], bright: 100 });
const green = on => ({ rgb: on ? [0, 230, 60] : [0, 0, 0], bright: on ? 100 : 0 });

function rig() {
    let time = 0, lit = true, pending = null;
    const history = [];
    const diag = { physical(target, sid, bytes, timeout, accept, opts) {
        assert.strictEqual(pending, null, 'one outstanding write');
        history.push([time, bytes[2], bytes[4]]);
        return new Promise((resolve, reject) => {
            pending = { bytes, accept, opts, resolve, reject };
        });
    } };
    const known = ['top', 'bottom', 'pocket'].map((part, i) =>
        ({ bus: 0, nad: 18 - i, name: 'Driver front door ' + part, part: i ? 'lower' : 'upper' }));
    const lights = new Lights({ diag, known, now: () => time, log: { info() {}, warn() {} } });
    function start(half, conflict) {
        lights.hold('setup', true);
        if (conflict) lights.overlay('doors', l => !top(l), red);
        lights.turnDeadline(half);
        lights.overlay('turn', top, () => green(lit), true, true);
        lights.hold('setup', false);
    }
    function edge(at, half) {
        time = at;
        lit = !lit;
        lights.turnDeadline(at + half);
        lights.turnEdge();
    }
    async function acknowledge(at) {
        time = at;
        const q = pending;
        pending = null;
        const reply = [0x6e, q.bytes[0], q.bytes[1]];
        assert(q.accept(reply));
        assert(q.opts.current(), 'keep late acknowledgement after phase change');
        q.resolve(reply);
        await tick();
    }
    async function cancelQueued(at) {
        time = at;
        const q = pending;
        pending = null;
        assert(!q.opts.current(), 'discard expired write before native dispatch');
        q.reject(new Error('cancelled'));
        await tick();
    }
    return { lights, history, start, edge, acknowledge, cancelQueued, request: () => pending };
}

// Run the actual grant/echo path with a fake ticket and native endpoint.
// LightDiag delegates this path to kit/runtime/diag unchanged.
async function lateEcho() {
    const queue = require('../runtime/g32-queue');
    const { Diag } = require('../runtime/diag');
    const { required, take } = queue;
    queue.required = () => true;
    queue.take = async () => ({ valid: () => true, release() {} });
    const sent = [], log = { info() {}, warn() {} };
    const link = new Diag({ call: async (p, method, data) => p.callMethod(data) }, log);
    link.available = true;
    link.p = { callMethod(data) { sent.push(data.udsData); return 'NO_ERROR'; } };
    let time = 0, on = true;
    const l = new Lights({ diag: link, log, now: () => time,
        known: [{ bus: 0, nad: 18, name: 'Driver front door top', part: 'upper' }] });
    const reply = () => link.emit('frame', { ecu: l.bdc, uds: [0x6e, sent[0][0], sent[0][1]] });
    try {
        l.turnDeadline(319);
        l.overlay('turn', top, () => green(on), true, true);
        await tick();
        assert.strictEqual(sent[0][4], 100);
        time = 319; on = false;
        l.turnDeadline(638);
        l.turnEdge();
        time = 325;
        reply();
        await tick();
        assert.strictEqual(l.writes, 1, 'arbiter retained the first echo');
        assert.strictEqual(sent[1][4], 0, 'next phase is current');
        l.overlay('turn', null);
        reply();
        await tick();
        assert.strictEqual(sent[2][3], 0, 'turn stopped while dark write was in flight');
        reply();
        await tick();
        assert.strictEqual(l.status.count, 0);
        assert.strictEqual(l._last.size, 0);
    } finally {
        l.stop();
        queue.required = required;
        queue.take = take;
    }
}

async function test() {
    await lateEcho();
    const ordinary = rig();
    ordinary.lights.overlay('doors', top, red);
    ordinary.lights.dim(0.5);
    assert(ordinary.request().opts.current(), 'ordinary redraw keeps previous queue behaviour');
    await ordinary.acknowledge(200);
    assert.strictEqual(ordinary.request().bytes[4], 50);
    ordinary.lights.stop();

    // The test car returned most commands in ~200 ms, one in 325 ms.
    // Do not fill the last ~120 ms before each edge with a new 200 ms job.
    const r = rig();
    r.start(319, true);
    let sent = 0;
    const delays = [197, 200, 202, 325, 199, 195, 202, 206, 178, 185];
    for (let i = 0; i < delays.length; i++) {
        assert.deepStrictEqual(r.history[i], [sent, 18, i % 2 ? 0 : 100]);
        const done = sent + delays[i], next = (i + 1) * 319;
        if (done >= next) r.edge(next, 319);
        await r.acknowledge(done);
        if (done < next) {
            assert.strictEqual(r.request(), null, 'reserve writer for next edge');
            r.edge(next, 319);
        }
        sent = Math.max(done, next);
    }
    assert.strictEqual(r.history.length, delays.length + 1);
    r.lights.overlay('turn', null);
    await r.acknowledge(sent + 200);
    assert.strictEqual(r.request().bytes[2], 18);
    assert.strictEqual(r.request().bytes[3], 0, 'release upper only');
    await r.acknowledge(sent + 400);
    assert.strictEqual(r.request().bytes[2], 17, 'resume suspended work');
    r.lights.stop();

    // A faster controller has spare time. Recheck the budget if the queue
    // does not grant the job immediately.
    const fast = rig();
    fast.start(319, true);
    await fast.acknowledge(95);
    assert.strictEqual(fast.request().bytes[2], 17);
    await fast.cancelQueued(255);
    assert.strictEqual(fast.lights.status.count, 0);
    assert.strictEqual(fast.request(), null);
    fast.edge(319, 319);
    assert.deepStrictEqual(fast.history[2], [319, 18, 0]);
    fast.lights.stop();

    const stale = rig();
    stale.start(319, false);
    stale.edge(319, 319);
    await stale.cancelQueued(350);
    assert.strictEqual(stale.lights.status.count, 0, 'a skipped frame is not a controller failure');
    assert.deepStrictEqual(stale.history, [[0, 18, 100], [350, 18, 0]]);
    stale.lights.stop();

    const silent = rig();
    silent.start(319, false);
    silent.edge(319, 319);
    await silent.cancelQueued(1500);
    assert.strictEqual(silent.lights.status.count, 1, 'keep backoff for missing replies');
    silent.lights.stop();

    const warning = rig();
    warning.start(319, false);
    warning.lights.overlay('doors', top, red);
    await warning.acknowledge(200);
    assert.deepStrictEqual(warning.request().bytes.slice(5, 8), [254, 0, 0], 'upper warning wins');
    warning.lights.stop();
    console.log('Turn priority OK: 319 ms half-cycles, 178–325 ms replies, late grant and cancellation');
}
test().catch(err => { console.error(err); process.exit(1); });
