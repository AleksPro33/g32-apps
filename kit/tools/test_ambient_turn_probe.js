'use strict';
const assert=require('assert');
const {probe,stage,stationary,decode}=require('../../apps/ambient_config/turn-probe');
const spec=require('../../apps/ambient_config/app.json').signals;
function bench(){
    let t=0,next=0;
    const queue=new Map(), lines=[], listeners={}, holds=new Set();
    const clock={now:()=>t,set(fn,delay){queue.set(++next,{fn,at:t+delay});return next;},clear:id=>queue.delete(id)};
    const flags={allowed:true,p:true,zero:true,requests:0,pending:0,errors:0,closed:0};
    const parking={now:()=>t,freshZero:()=>flags.zero,get selectors(){return {s:{at:t,park:flags.p}};}};
    const lights={get held(){return holds.size>0;},async hold(k,on){if(on)holds.add(k);else holds.delete(k);}};
    const signals={async watch(iface,instance,fields,log,opts){
        const field=Object.keys(fields)[0];
        assert(spec[iface][field] && opts.manualRead && opts.fieldEvents);
        listeners[iface]=fields[field];
        return {available:true,shutdown:async()=>{flags.closed++;},proxy:{getValue:async()=>({statusSynchronizationHazardWarningClockTrailer:0})}};
    }};
    const diag={available:true,parked:()=>false,physical(ecu,sid,cmd,ms,accept,opts){
        flags.requests++;
        assert.strictEqual(flags.pending++,0);
        assert.strictEqual(sid,0x22);
        assert.strictEqual(opts.maxRetries,0);
        assert.deepStrictEqual(cmd,ecu===64?[69,0]:[214,103]);
        assert([64,67,68].includes(ecu));
        assert(opts.current());
        assert(!accept([98,1,1]));
        const side=stage(t).tag, lit=Math.floor(t/320)%2;
        const l=side==='left'||side==='both'?lit:0,r=side==='right'||side==='both'?lit:0;
        const payload=ecu===64?[99,l,r]:[ecu===67?l:r].concat(Array(23).fill(0));
        const response=flags.fail?null:[98].concat(cmd,payload);
        if(response)assert(accept(response));
        flags.current=opts.current;
        return new Promise(resolve=>clock.set(()=>{flags.pending--;resolve(response);},180));
    }};
    const p=probe({clock,signals,diag,lights,parking,log:{info:x=>lines.push(x)},allowed:()=>flags.allowed,
        side:()=>flags.wrong?'left':stage(t).tag,render:()=>{}});
    async function flush(){for(let i=0;i<10;i++)await Promise.resolve();}
    async function advance(end,hide){
        await flush();
        while(t<end){
            const item=Array.from(queue.entries()).sort((a,b)=>a[1].at-b[1].at)[0];
            if(!item||item[1].at>end){t=end;break;}
            t=item[1].at;
            if(!hide)p.state();
            queue.delete(item[0]);item[1].fn();await flush();
        }
    }
    return {p,flags,lines,lights,listeners,advance,queue};
}
(async()=>{
    assert(!stationary({now:()=>5000,freshZero:()=>true,selectors:{s:{at:0,park:true}}}));
    assert.strictEqual(decode('fl',[98,214,103,1]),null);
    assert.deepStrictEqual(decode('bdc',[98,69,0,9,1,0]),[1,0]);
    for(const bad of ['allowed','zero','p']){
        const b=bench();b.p.open();b.flags[bad]=false;b.p.start();
        assert(!b.p.state().running && !b.lights.held);
        b.flags[bad]=true;b.p.start();await b.advance(1600);
        assert(b.lights.held && b.flags.pending);
        b.flags[bad]=false;assert(!b.flags.current());
        await b.advance(2200);assert(!b.lights.held && !b.queue.size);
        assert.strictEqual(b.flags.requests,1);
    }
    for(const action of ['close','leave','stop','hide']){
        const b=bench();b.p.open();b.p.start();await b.advance(1600);
        if(action!=='hide')b.p[action]();
        await b.advance(5000,true);
        assert(!b.p.state().running && !b.lights.held && !b.queue.size);
        assert.strictEqual(b.flags.closed,4);
    }
    for(const mode of ['normal','wrong','fail']){
        const b=bench();b.flags[mode]=true;b.p.open();b.p.start();b.p.start();
        await b.advance(3000);
        b.listeners['de.bmw.infotainment.misc.MDrive']({operationHazardSwitchButton:'TASTER_GEDRUECKT'});
        b.listeners['de.bmw.body.Light']({controlPhaseFunctionSpecialFlashing:'OFF_SPFLS'});
        await b.advance(70500);
        const s=b.p.state();
        assert(s.done && !s.running && !b.lights.held && !b.queue.size);
        assert.strictEqual(b.flags.closed,4);
        assert(s.counts.trailer && s.counts.phase && s.counts.button);
        if(mode==='normal'){
            assert.strictEqual(s.candidates,4);
            assert(b.lines.some(l=>l.includes('"period":6')));
        }else assert.strictEqual(s.candidates,0);
        if(mode==='fail')assert.strictEqual(b.flags.requests,9);
        console.log(mode,JSON.stringify(s.counts),s.candidates,b.flags.requests);
    }
    console.log('70 s recording, filters, cancellations and cleanup passed');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
