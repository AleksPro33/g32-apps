'use strict';
// Use the packaged pump with an artificial clock and a single simulated link.
const assert=require('assert'), path=require('path');
const src=path.resolve('dist/g32_chassis/source/javascript');
const {Reader,profiles,OFFROAD}=require(src+'/reader');
const {Pump}=require(src+'/steering');
const queue=require(src+'/kit/g32-queue');
const original={now:Date.now,set:global.setTimeout,clear:global.clearTimeout,required:queue.required};
const payload={DBE4:'16E116EB16F116F116FB010101010150505050',DC6D:'010200',DC6E:'010200',
    DC05:'00'.repeat(16),DC06:'00'.repeat(8),DB33:'00'.repeat(11),DB57:'00'.repeat(7),
    DC75:'00'.repeat(56),D7A4:'00'.repeat(28)};
async function trial(latency,queued,failed) {
    let now=1700000000000, timer, pending=false, previousEnd=0, failedAt=0;
    const starts=[], rows=[], trace=[], t0=now;
    Date.now=()=>now;
    queue.required=()=>queued;
    global.setTimeout=(fn,ms)=>{
        assert(!timer && ms>0);
        timer={fn,ms}; return timer;
    };
    global.clearTimeout=()=>{timer=null;};
    const link={available:true,physical:async(addr,sid,did,timeout,accept,opts)=>{
        if(pending || !opts.current() || sid!==34 || now-previousEnd<(queued?25:180))
            throw Error('concurrent, too early or not permitted');
        pending=true;
        const key=Buffer.from(did).toString('hex').toUpperCase();
        trace.push(key);
        const unit=Object.keys(profiles).find(u=>profiles[u][0]===addr);
        if(key==='DBE4') starts.push(now);
        now+=latency;
        previousEnd=now;
        pending=false;
        if(failed && key==='DBE4' && starts.length===3) { failedAt=now; return null; }
        return Array.from(Buffer.from('62'+key+(key==='F150'?profiles[unit][1]:payload[key]),'hex'));
    }};
    const reader=new Reader({settings:{get:()=>false}},link);
    Object.assign(reader,{visible:true,focus:true,power:true,condition:7,page:OFFROAD});
    reader.onWheel=s=>rows.push(s);
    const pump=new Pump(reader,()=>assert.fail('pump stopped'));
    reader.onBreak=()=>pump.stop();
    pump.wake();pump.wake();
    await new Promise(resolve=>setImmediate(resolve));
    while(now-t0<60000) {
        const task=timer; timer=null; now+=task.ms;
        await task.fn();
    }
    assert(!pending && !Object.keys(reader.errors).length);
    assert(starts.every((t,i)=>!i || t-starts[i-1]>=200));
    assert.strictEqual(rows.length,starts.length-(failed?1:0));
    assert(rows.every((r,i)=>r.DBE4At===starts[i+(failed && i>=2?1:0)]+latency && r.wheels.length===4));
    if(failed) assert(starts[3]-failedAt>=10000);
    const aux=['DC6D','DC6E','DC05','DC06','DB33','DB57','D7A4','DC75'].map(k=>trace.filter(d=>d===k).length);
    if(latency<=250) assert(Math.min.apply(null,aux.slice(0,5))>=8);
    assert(Math.min.apply(null,aux)>=(latency<=250?5:3));
    const steady=rows.filter(s=>s.at>=t0+10000 && s.at<t0+60000);
    const hz=steady.length/50;
    if(latency===430) assert(hz>=1.36);
    if(queued && !failed && latency<=75) {
        assert(hz>=4.96 && hz<=5);
        assert.strictEqual(steady[steady.length-1].wheelHz,5);
    }
    assert(!reader.snapshot(now+2001).wheelHz);
    const late=timer;
    reader.page=1;
    assert(!timer && !reader.snapshot(now).wheels);
    const count=trace.length;
    await late.fn();
    assert.strictEqual(trace.length,count);
    console.log('PASS cadence, reply',latency,'ms, queue',queued,'lost reply',failed,
        'DBE4 Hz',hz,'aux counts',aux.join('/'));
}
async function run(){
    try {
        for(const ms of [20,75,120,178,250,430,550]) await trial(ms,true,false);
        await trial(50,false,false);
        await trial(50,true,true);
    } finally {
        Date.now=original.now;global.setTimeout=original.set;global.clearTimeout=original.clear;
        queue.required=original.required;
    }
}
run().catch(e=>{ console.error(e); process.exitCode=1; });
