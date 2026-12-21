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
// At 80 ms RTT the last redundant motor refresh used to take the slot of
// the reading preceding STOP and leave this seat 12 counts beyond target.
async function timedRecall(){
    const fs=require('fs'),vm=require('vm'),mod={exports:{}};
    let clock=100000,pos=33000,dir=0;
    const advance=()=>{clock+=40;pos+=dir*6;};
    vm.runInNewContext(fs.readFileSync(require.resolve('./seat'),'utf8'),{
        module:mod,require,Buffer,Date:{now:()=>clock},setInterval:()=>1,
        setTimeout(fn,n){clock+=n;Promise.resolve().then(fn);return 1;},clearTimeout(){}
    });
    const m=new mod.exports.Mover({send:async(unit,sid,data)=>{
        advance();
        const n=pos;
        if(sid===0x2e)dir=data[3]===1?1:data[3]===2?-1:0;
        advance();
        return sid===0x22?[0x62,0xd7,0x02,n>>8,n&255]:[sid+0x40];
    }},()=>true);
    for(const target of [33600,33000]){
        assert.strictEqual(await m.recall('passenger',{SLV:target}),'done');
        assert.strictEqual(dir,0);
        assert(Math.abs(pos-target)<=8,'final error '+(pos-target));
    }
    console.log('Timed seat recall: 80 ms RTT, stopped and within eight counts both ways');
}
exercise().then(timedRecall).catch(e=>{console.error(e.stack);process.exitCode=1;});
