'use strict';
// In-memory controller -> service -> Mover -> UDS -> hmictl. Delays below are
// inputs, not vehicle measurements. No sockets, child processes or live bus.
const assert = require('assert'), EE = require('events');
const {bench, payload} = require('./drive');
const {fixture, tick} = require('../tools/iteriodev-comfort/test-standing');
const {Mover} = require('../tools/iteriodev-comfort/seat');
const uds = require('../tools/iteriodev-comfort/uds');
const flush = async () => { await tick(); await new Promise(resolve => setImmediate(resolve)); await tick(); };
const packet = (target, bytes) => {
    const b = Buffer.from([240,242,113,1,15,11,target,0,bytes.length].concat(bytes));
    return 'ev 0xf8a6 0x8001 ' + b.length.toString(16).padStart(8,'0') + b.toString('hex') + '000c00000000\n';
};
async function trial(mode, rtt) {
    const f = fixture(null, null, uds), {diag, mover:m} = f.h;
    const b = bench(), control = b.control, status = payload(), replies = [], logs = [], writes = [];
    Object.assign(status.state.seats,{g32Guard:1,g32JogAck:1,stopUnconfirmed:false});
    f.fakefs.appendFileSync = (file, line) => logs.push(line);
    Object.setPrototypeOf(m, Mover.prototype);
    Object.assign(m, new Mover(diag, () => true, null, m.changed));
    clearInterval(m.idle);
    m.sess.driver = Date.now();
    m.hall = () => true; m.axes = () => ['SLV']; m.found.driver = 'ok'; m.pos.driver.SLV = 33000;
    const c = new EE();
    c.setEncoding = () => {};
    c.write = line => {
        const reply = JSON.parse(line);
        if (reply.jogStopG32) { replies.push(reply.jogStopG32.result); s.data(reply); }
    };
    const send = q => c.emit('data', JSON.stringify(q) + '\n');
    const advance = ms => { f.advance(ms); b.advance(ms); };
    assert(control.press(0,'SLV',1));
    const s = b.socket;
    s.data(status); advance(180);
    f.connect(c); send(s.frames[0]); await flush();
    const helper = f.children[0], emit = data => helper.stdout.emit('data',data);
    helper.stdin.write = line => writes.push(line.trim());
    const positive = packet(0x6d,[0x6e,0xd7,8]);
    assert.strictEqual(diag.cur.sid,0x2e);
    if (mode === 'queued') diag.send(0x12,0x22,[0x42,1],5000,false,true);
    emit('ok\n' + positive); await flush();
    if (mode === 'queued') {
        // A position read awaited by drive() is still behind an active relay.
        // Releasing must not freeze either request or start another MOVE.
        assert(writes.shift().includes(' f21222'));
        assert.strictEqual(diag.q[0].sid,0x22);
        control.release(); send(s.frames[1]);
        emit('ok\n'+packet(0x12,[0x62,0x42,1,1])); await flush();
    }
    assert.strictEqual(diag.cur.sid,0x22);
    const hall = packet(0x6d,[0x62,0xd7,2,128,20]);
    assert(writes.shift().includes(' f26d22'));
    emit('ok\n');
    if (mode !== 'read') { emit(hall); await flush(); }
    const begin = b.clock();
    if (mode !== 'queued') { control.release(); send(s.frames[1]); }
    if (mode === 'read') {
        diag.send(0x12,0x22,[0x42,1],5000,false,true);
        advance(50); emit(hall);
    }
    await flush();
    if (mode === 'relay') diag.send(0x12,0x22,[0x42,1],5000,false,true);
    if (mode === 'getter' || mode === 'lost') f.h.hmi('get background',true);
    if (mode === 'lost') c.emit('close');
    const busy = mode === 'gatewayBusy' || mode === 'gatewayStuck';
    const expectedStops = busy ? 4 : 2;
    let stops = 0, ready, background = 0;
    for (let i=0; i<10; i++) {
        const line = writes.shift();
        if (!line) break;
        if (line === 'get background') {
            if (!process.env.COMFORT_BASELINE) assert.strictEqual(stops,2);
            advance(240); background++; emit('ok\n');
        } else if (line.includes(' f21222')) {
            advance(240); background++; emit('ok\n'+packet(0x12,[0x62,0x42,1,1]));
        } else if (line.includes(' f26d22')) {
            assert.strictEqual(stops,expectedStops); emit('ok\n'+hall);
        } else {
            assert.strictEqual(line,uds.line(0x6d,0x2e,[0xd7,8,0,0,0]));
            ++stops;
            assert(!replies.length && control.status().stopping);
            assert(!control.press(0,'SLV',-1));
            if (mode === 'lateAck' && stops === 1) {
                advance(rtt);
                emit(positive); await flush();
                assert(!writes.length);
                emit(positive); await flush(); // STOP2 queued but not written
                assert(!replies.length);
                emit('ok\n'+positive+positive.slice(0,5));
                await flush(); emit(positive.slice(5)); await flush();
                assert(!replies.length, 'old events cannot confirm STOP2');
                continue;
            }
            if (mode === 'pending' && stops === 1) {
                f.h.hmi('get background',true);
                emit('ok\n'+packet(0x6d,[0x7f,0x2e,0x78]));
                await flush();
                assert(!writes.length);
                const expiry = f.timers.find(t => t.ms===1000);
                assert(expiry);
                advance(1000); expiry.f(); await flush();
                assert.strictEqual(writes.shift(),'get background');
                emit('ok\n'); await flush();
                assert(!replies.length && control.status().stopping);
            } else emit('ok\n');
            await tick();
            assert(!replies.length);
            advance(rtt);
            if (busy && (stops <= 2 || mode === 'gatewayStuck')) emit('ev 0xf8a6 0x8001 00000005f0f27f0121\n');
            else if (mode === 'failure' && stops === 1) emit(packet(0x6d,[0x7f,0x2e,0x22]));
            else emit(positive + positive); // duplicate in the same chunk must not acknowledge STOP2
        }
        await flush();
        if (replies.length && ready === undefined) ready = b.clock() - begin;
    }
    assert.strictEqual(stops,expectedStops); assert(!diag.cur && !diag.q.length);
    assert.strictEqual(background, ['read','relay','getter','lost'].includes(mode) ? 1 : 0);
    assert.strictEqual(s.frames.length,2);
    if (mode === 'lost') {
        assert(!replies.length); advance(1500);
        assert(!control.press(0,'SLV',-1)); return;
    }
    if (mode === 'gatewayStuck') {
        assert.deepStrictEqual(replies,['uncertain']);
        assert(m.stopUnconfirmed && control.status().blocked);
        advance(6000); assert(!control.press(0,'SLV',-1)); return;
    }
    if (mode === 'gatewayBusy') {
        assert(!m.stopUnconfirmed);
        assert.deepStrictEqual(replies,['rest']); assert(control.status().cooldown);
        advance(1500); assert(control.press(0,'SLV',-1)); return;
    }
    if (mode === 'failure') {
        assert.deepStrictEqual(replies,['rest']); assert(control.status().cooldown);
        return;
    }
    assert.deepStrictEqual(replies,['confirmed']); assert(!control.status().cooldown);
    assert(control.press(0,'SLV',-1)); b.socket.data(status); advance(179);
    assert(!b.socket.frames.length); advance(1); assert.strictEqual(b.socket.frames[0].op,'jogG32');
    console.log(mode, 'rtt='+rtt, 'ready='+ready, 'nextJog='+(ready+180));
    if (!process.env.COMFORT_BASELINE) {
        assert.strictEqual(ready, rtt*2 + (mode==='read'?50:mode==='pending'?1000:0));
        assert(logs.some(l => l.includes('manual timing') && l.includes('total='+ready+'ms')));
    }
}
(async () => {
    for (const mode of ['quiet','relay','getter','read','failure']) await trial(mode,220);
    await trial('quiet',300);
    if (!process.env.COMFORT_BASELINE) {
        await trial('lateAck',220);
        await trial('pending',100);
        await trial('lost',220);
        await trial('queued',220);
        await trial('gatewayBusy',205);
        await trial('gatewayStuck',205);
    }
})().catch(e=>{ console.error(e); process.exitCode=1; });
