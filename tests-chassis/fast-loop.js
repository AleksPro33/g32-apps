'use strict';
// Pump -> Reader -> original DB33/DB57 parsers -> Run -> archive -> report.
// One fake TASU link, real sampling logic. No connection to the vehicle.
const assert=require('assert'), fs=require('fs'), os=require('os'), path=require('path');
const src=process.cwd()+'/dist/g32_chassis/source/javascript/';
const {Run,Pump}=require(src+'steering'), {Reader,profiles}=require(src+'reader');
const {Archive}=require(src+'history'), {report}=require(src+'review');
const queue=require(src+'kit/g32-queue');
const saved=[Date.now,process.hrtime,global.setTimeout,global.clearTimeout,queue.required];
async function trial(ms,sign) {
    let time=0,timer,pending=false;
    const epoch=1700000000000,lag=250,step=5000;
    const run=new Run(), archive=new Archive(fs.mkdtempSync(path.join(os.tmpdir(),'hsr035-')),'steering');
    Date.now=()=>epoch+time;
    process.hrtime=()=>[Math.floor(time/1000),time%1000*1000000];
    queue.required=()=>true;
    global.setTimeout=(fn,delay)=>{assert(!timer);return timer={fn,delay};};
    global.clearTimeout=()=>{timer=null;};
    const raw=angle=>Math.round((angle+90)*1000/2.747);
    const link={available:true,physical:async(addr,sid,d,timeout,filter,o)=>{
        assert(!pending && sid===34 && o.current());
        pending=true;
        const key=Buffer.from(d).toString('hex').toUpperCase();
        const u=addr===43?'HSR':'EPS';
        assert.strictEqual(addr,profiles[u][0]);
        const size={F150:3,DB33:11,DB57:7}[key];
        const b=Buffer.alloc(size);
        o.timing.granted=time+10;
        time+=ms;
        const sample=time-ms/2;
        if(key==='F150') Buffer.from(profiles[u][1],'hex').copy(b);
        else if(key==='DB33'){
            b.writeUInt16BE(raw(sample>=step+lag?sign*0.32:0),0);
            b[2]=1;
            b.writeUInt16BE(raw(sample>=step?sign*0.33:0),3);
        }else {assert.strictEqual(key,'DB57');b.writeInt32BE(sign*1414,0);b[6]=3;}
        pending=false;
        return [98].concat(d,Array.from(b));
    }};
    const r=new Reader({settings:{get:()=>false}},link);
    Object.assign(r,{visible:true,focus:true,condition:10,power:true,page:3});
    const pump=new Pump(r,()=>assert.fail('pump'));
    r.onBreak=u=>{if(!u)pump.stop();run.interrupt(u);};
    r.waitingHSR=()=>run.pending;
    r.onSteer=row=>{
        run.add(row);
        archive.add(Object.assign(row,{ms:row.end,run:epoch,readMs:row.end-row.start}));
    };
    r.setFast(true);pump.wake();await new Promise(fn=>setImmediate(fn));
    while(time<60000) {
        const task=timer;timer=null;time+=task.delay;await task.fn();
    }
    pump.stop();archive.flush();
    const rows=new Archive(path.dirname(archive.file),'steering').rows;
    const summary=report('fast',rows), event=summary.last;
    assert(!Object.keys(r.errors).length);
    assert(rows.every(x=>x.readMs===ms && x.waitMs===10));
    assert(rows.some(x=>x.unit==='EPS' && x.pinion===sign*14.14));
    assert(summary.events===1 && event.lagLow<=lag && lag<=event.lagHigh);
    assert(summary.gaps===0 && run.frequency(time)>0);
    const rear=rows.filter(x=>x.unit==='HSR');
    console.log('PASS HSR',ms,'ms, sign',sign,'HSR/EPS',rear.length,rows.length-rear.length,
        'Hz',((rear.length-1)*1000/(rear[rear.length-1].ms-rear[0].ms)).toFixed(2),
        'lag bounds',event.lagLow,event.lagHigh,'ms, true lag',lag);
}
async function run(){
    try { for(const ms of [75,178,430]) for(const sign of [-1,1]) await trial(ms,sign); }
    finally { [Date.now,process.hrtime,global.setTimeout,global.clearTimeout,queue.required]=saved; }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
