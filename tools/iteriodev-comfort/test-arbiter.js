'use strict';
// Node 8.7.0. Real local Unix peers, fake hmictl, no vehicle I/O.
const assert = require('assert'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Uds } = require('./uds');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g32-'));
const endpoint = path.join(dir, 'q.sock');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const granted = { v: 1, ok: true }, revoked = { v: 1, revoke: true };
const request = { v: 1, op: 'take', priority: 'lab', wait: 1500, ttl: 2000 };
const wire = [], clients = new Set();
let moving = false, blocked = false;
const u = new Uds(line => { wire.push(line); return Promise.resolve('ok'); });
const server = u.share(endpoint, () => blocked, () => moving);
const listening = new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));

function connect(extra) {
    const s = net.connect(endpoint), frames = [];
    clients.add(s);
    s.on('close', () => clients.delete(s));
    let line = '', cursor = 0, error;
    s.on('error', e => { error = e; });
    s.on('data', chunk => {
        line += chunk.toString();
        let n;
        while ((n = line.indexOf('\n')) >= 0) {
            frames.push(JSON.parse(line.slice(0, n)));
            line = line.slice(n + 1);
        }
    });
    s.write(typeof extra === 'string' ? extra : JSON.stringify(Object.assign({}, request, extra)) + '\n');
    return {
        frames,
        async next() {
            for (let i = 0; i < 500; i++) {
                if (error) throw error;
                if (cursor < frames.length) return frames[cursor++];
                await sleep(5);
            }
            throw Error('missing response: ' + JSON.stringify(extra));
        },
        done: data => s.end(JSON.stringify({ op: 'done', data }) + '\n'),
        drop: () => s.destroy()
    };
}

async function take(extra) {
    const p = connect(extra);
    assert.deepStrictEqual(await p.next(), granted);
    return p;
}
async function refused(extra, reason) {
    assert.deepStrictEqual(await connect(extra).next(), { v: 1, ok: false, reason });
}
async function tests() {
    await listening;
    for (const extra of ['{\n', 'x'.repeat(513), { v: 2 }, { op: 'diag' }, { priority: 'urgent' },
        { wait: 5001 }, { ttl: 30001 }, { ttl: -1 }, { ttl: 0 }, { key: '12:22:f150' }, { key: '6d:2e:d708' }])
        await refused(extra, 'invalid');
    blocked = true;
    await refused({ wait: 0 }, 'busy');
    await refused({ wait: 30 }, 'timeout');
    blocked = false;
    moving = true;
    await refused({ wait: 30 }, 'timeout');
    moving = false;
    assert.deepStrictEqual(wire, []);

    const lease = await take(), lab = connect(), rec = connect({ priority: 'recorder' });
    const normal = connect({ priority: 'normal' }), ui = connect({ priority: 'interactive' });
    await sleep(30);
    lease.done();
    for (const p of [ui, normal, rec]) {
        assert.deepStrictEqual(await p.next(), granted);
        p.done();
    }
    assert.strictEqual((await lab.next()).reason, 'busy');
    await refused({}, 'busy');
    (await take({ priority: 'normal' })).done();
    await sleep(2030);
    const held = await take(), old = connect();
    await sleep(300);
    const fresh = connect({ priority: 'recorder' });
    await sleep(20);
    held.drop();
    assert.deepStrictEqual(await old.next(), granted);
    old.done();
    assert.deepStrictEqual(await fresh.next(), granted);
    fresh.done();

    const expires = await take({ ttl: 50 });
    assert.deepStrictEqual(await expires.next(), revoked);
    const key = '12:22:44be', raw = [0x62, 0x44, 0xbe, 0, 7], read = { key, age: 10000 };
    const source = await take({ key: key.toUpperCase() });
    const queued = connect(read);
    await sleep(20);
    source.done(raw);
    const cached = await queued.next();
    assert.deepStrictEqual(cached.data, raw);
    assert(cached.ok && cached.age >= 0 && cached.age <= 10000);
    (await take({ key, age: 0 })).done(raw);
    await sleep(25);
    (await take({ key, age: 1 })).done();
    u.arbiter.invalidate();
    for (const invalid of [[0x7f, 0x22, 0x78], [0x62, 0x44, 0xbd, 0, 7], [0x62, 0x44, 0xbe, 4],
        [0x62, 0x44, 0xbe, 255, 255], [0x62, 0x44, 0xbe, 256, 1], [0x61, 0x44, 0xbe, 0, 7]]) {
        (await take(read)).done(invalid);
    }
    (await take(read)).done();
    for (const pair of [['12:01:42', [0x41, 0x42, 0x35, 0]], ['18:22:6000', [0x62, 0x60, 0, 107]]]) {
        const query = { key: pair[0], age: 5000 };
        (await take(query)).done(pair[1]);
        assert.deepStrictEqual((await connect(query).next()).data, pair[1]);
    }
    const offline = await take(read);
    const waiting = connect();
    await sleep(25);
    u.arbiter.invalidate();
    assert.deepStrictEqual(await offline.next(), revoked);
    assert.strictEqual((await waiting.next()).reason, 'offline');
    offline.done(raw);
    (await take(read)).done();
    (await take({ key: '12:01:42', age: 10000 })).done();
    assert.deepStrictEqual(wire, []);

    const current = await take(read);
    const internal = u.send(0x12, 0x22, [0x44, 0xbe], 500, false, true);
    assert.strictEqual(wire.length, 0);
    const stop = u.send(0x6d, 0x2e, [0xd7, 8, 0, 0, 0]);
    assert.strictEqual(wire.length, 1);
    assert.strictEqual(u.cur.target, 0x6d);
    assert.deepStrictEqual(await current.next(), revoked);
    u.finish([0x6e]);
    await stop;
    await refused({ wait: 30 }, 'timeout');
    assert.strictEqual(wire.length, 1);
    current.done(raw);
    await refused({ wait: 35 }, 'timeout');
    assert.strictEqual(wire.length, 2);
    u.finish(raw);
    await internal;
    const motor = await take(read);
    const ambient = u.send(0x40, 0x22, [0xda, 0x5f]);
    moving = true;
    const move = u.send(0x6e, 0x10, [3]);
    assert.strictEqual(wire.length, 3);
    assert.strictEqual(u.cur.target, 0x6e);
    assert.deepStrictEqual(await motor.next(), revoked);
    motor.drop();
    u.finish([0x50, 3]);
    await move;
    moving = false;
    await refused({ wait: 35 }, 'timeout');
    assert.strictEqual(u.cur.target, 0x40);
    u.finish([0x62, 0xda, 0x5f]);
    await ambient;
    const last = await take();
    const release = u.send(0x40, 0x2e, [1], undefined, true);
    assert.strictEqual(wire.length, 5);
    assert.deepStrictEqual(await last.next(), revoked);
    u.finish([0x6e]);
    await release;
    u.beginShutdown();
    console.log('arbiter OK: protocol, timeout, priority, fairness, cache, disconnect, invalidation, STOP, movement and cleanup');
}
tests().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    clients.forEach(s => s.destroy());
    if (server.listening) u.beginShutdown();
    fs.rmdirSync(dir);
});
