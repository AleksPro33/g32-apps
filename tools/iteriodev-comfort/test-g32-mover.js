'use strict';
// No host or vehicle: mock transport records calls and lets tests release queued work.
const assert = require('assert');
const {Mover, parseHall} = require('./seat');
const next = () => new Promise(resolve => setImmediate(resolve));
async function exercise() {
    let response, allow = true, resume;
    const calls = [];
    const mover = new Mover({send: async (target, sid, data, ms, cleanup, low, gate, beforeWrite) => {
        if (sid === 0x22) return response();
        if (sid === 0x10) return [];
        if (data[3]) {
            await new Promise(resolve => { resume = resolve; });
            assert.strictEqual(gate, beforeWrite);
            if (gate()) throw Error('cancelled');
            calls.push('move');
        } else {
            calls.push('stop');
            if (rejectStop) throw Error('unconfirmed');
        }
        return [];
    }}, () => allow);
    let rejectStop = false;
    try {
        response = () => [0x62,0xd7,2,0x81,1,0x82,1];
        await mover.read('driver',true);
        const first = mover.sampleAt.driver.SLV;
        assert(first > 0);
        response = () => { throw Object.assign(Error('no response'),{code:'timeout'}); };
        await mover.read('driver',true).then(()=>assert.fail(),e=>assert.strictEqual(e.code,'timeout'));
        assert.strictEqual(mover.sampleError.driver.SLV,'timeout');
        assert.strictEqual(mover.sampleAt.driver.SLV,first);
        response = () => [0x62,0xd7,2,0x81,2,0x82];
        assert.deepStrictEqual(parseHall(response()),{SLV:0x8102});
        await mover.read('driver',true);
        assert.strictEqual(mover.sampleError.driver.SLV,undefined);
        assert.strictEqual(mover.sampleError.driver.SHV,'missing');
        const run = () => mover.drive('driver','SLV',1,()=> 'done',{parkedOnly:true});
        for (const loss of ['P','stop']) {
            const pending = run();
            await next();
            if (loss==='P') allow=false;
            else mover.halt();
            resume();await pending;
            assert.deepStrictEqual(calls.splice(0),['stop','stop']);
            allow=true;
        }
        rejectStop=true;
        const last=run();await next();resume();
        assert.strictEqual(await last,'stop unconfirmed');
        assert.strictEqual(mover.stopUnconfirmed,true);
        assert.strictEqual(await run(),'stop unconfirmed');
        assert.deepStrictEqual(calls,['move','stop','stop']);
        console.log('G32 Mover: sample freshness, cancellation at dispatch, two STOP failures and inhibited restart OK');
    } finally { clearInterval(mover.idle);clearTimeout(mover.failTimer); }
}
exercise().catch(e=>{console.error(e.stack);process.exitCode=1;});
