'use strict';
const assert=require('assert'), fs=require('fs'), os=require('os'), path=require('path');
const src=path.resolve('dist/g32_chassis/source/javascript');
const {Reader,units,profiles,request,parse}=require(src+'/reader');
const {Archive}=require(src+'/history');
const demo=require(src+'/demo');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32ch-'));
let now=1700000000000;
Date.now=()=>now;
const reply={
    DC05:'3D800000BD000000000000003E000000',DC06:'0000000100000000',
    DB33:'8000018100FFFF1111ABCD',DB57:'FFFFFBA0000003',D7A4:'00'.repeat(24)+'30390FA0',
    DC75:'01F401C20000000000000000'.repeat(4)+'0404040400000000'
};
const hex=s=>Array.from(Buffer.from(s,'hex'));
const feed={},events=[],settings={},log={info(){},warn(){},error(){}};
let receive,pan,visible,skip=false,nrc='',release,wrong=false;
const signals={
    watch:async(i,id,fns)=>{Object.keys(fns).forEach(k=>(feed[k]||(feed[k]=[])).push(fns[k]));},
    proxy:async()=>({}),on:async(p,k,fn)=>{receive=fn;},onAvailable:async(p,fn)=>fn(true),
    call:async(p,k,msg)=>{
        assert.strictEqual(k,'sendTasuRequest');
        const a=msg.targetAddress, u=units.find(x=>profiles[x][0]===a);
        assert(u);
        const did=msg.udsData.toString('hex').toUpperCase();
        if(msg.serviceID===25) assert.strictEqual(did,'020C');
        else {assert.strictEqual(msg.serviceID,34);assert(did==='F150'||profiles[u][2].includes(did));}
        events.push([u,did]);
        const data=did==='F150'?(wrong && u==='VDP'?'AAAAAA':profiles[u][1]):reply[did];
        const ret=nrc===did?'7F2231':did==='020C'?'5902FF4822EF2F':'62'+did+data;
        const send=()=>receive({udsResponse:[0,0,0,0,0,0,a,0,0].concat(hex(ret))});
        if(skip) release=send; else send();
        return 'NO_ERROR';
    }
};
const r=new Reader({signals,log,ui:{isVisible:()=>true,onVisible:fn=>{visible=fn;}},
    settings:{get:k=>settings[k]},onPanic:fn=>{pan=fn;}});
function emit(k,v){feed[k].forEach(fn=>fn(v));}
function cond(n){emit('VehicleCondition',{statusConditionVehicle:n});}
function power(n){emit('powerStateDetailed',n);}
function speed(n){emit('statusCarSpeed2',{speedVehicleCentreOfGravity:n});}
async function step(n){while(n--){ now+=250;await r.tick(now); }}
async function test(){
    assert.throws(()=>request('OTHER','F150'));
    assert.throws(()=>request('VDP','DC05','FFFFFF'));
    assert.throws(()=>request('VDP','DB33','0F1F50'));
    assert.throws(()=>request('HSR','2EFF','0F2010'));
    assert.throws(()=>parse('EPS','DB57',hex('62DB5700')));
    assert.throws(()=>parse('EPS','DB57',hex('62DB5800000000000003')));
    assert.throws(()=>parse('EPS','DTC',hex('5902FF00')));
    assert.throws(()=>parse('EPS','DTC',hex('590200')));
    assert.deepStrictEqual(parse('EPS','DTC',hex('5902FF')),[]);
    assert.strictEqual(parse('EPS','DB57',hex('62DB5700000041000002')).pinion,null);
    r.init();await new Promise(fn=>setImmediate(fn));
    await step(3);cond(10);await step(3);assert(!events.length);
    power(99);await step(5);assert(!r.snapshot(now).height);
    await step(1);assert.deepStrictEqual(r.snapshot(now).height,[62.5,null,0,125]);
    await step(4);const s=r.snapshot(now);
    assert.strictEqual(s.pinion,-11.2);assert.strictEqual(s.temperature,40);
    assert.strictEqual(s.pressure,12.345);assert.strictEqual(s.current[2],500);
    assert(s.actual>0 && s.target>0);
    assert(!r.snapshot(now+12500).height && !r.snapshot(now+12500).actual);
    assert(!events.some(a=>a[1]==='020C'));
    r.page=5;assert(!r.scan());speed(64);assert(!r.scan());
    speed(0);assert(r.scan());await step(4);
    assert.deepStrictEqual(r.scans.HSR.value,[{code:'4822EF',status:47}]);
    assert.strictEqual(events.filter(e=>e[1]==='020C').length,4);
    await step(1);assert(!r.scan());
    speed(0);assert(r.scan());speed(65535);await step(3);
    assert.strictEqual(events.filter(e=>e[1]==='020C').length,4);
    const count=events.length;
    pan(true);await step(4);pan(false);cond(3);await step(4);cond(7);power(0);await step(4);
    power(99);visible('MAIN',false);await step(4);visible('MAIN',true);
    settings.simulation='on';await step(4);assert.strictEqual(events.length,count);
    settings.simulation='off';skip=true;
    const pending=r.tick(now);
    await new Promise(fn=>setImmediate(fn));visible('MAIN',false);release();await pending;
    assert.deepStrictEqual(r.ids,{});
    skip=false;wrong=true;visible('MAIN',true);events.length=0;await step(30);
    assert.strictEqual(r.ids.VDP,'AAAAAA');
    assert(!events.some(e=>e[0]==='VDP' && e[1]!=='F150'));
    wrong=false;r.reset();nrc='DC06';events.length=0;await step(80);
    assert.strictEqual(r.errors.DC06,'NRC 31');assert(!r.snapshot(now).height);
    assert.strictEqual(events.filter(e=>e[1]==='DC06').length,1);
    const damper=new Archive(dir,true);
    r.onDamper=row=>damper.add(row);
    r.page=2;speed(0);r.due.DC75=0;
    const before=events.filter(e=>e[1]==='DC75').length;
    await step(25);
    const countNew=events.filter(e=>e[1]==='DC75').length-before;
    assert(countNew>=2);
    assert.strictEqual(damper.rows.length,countNew);
    assert.strictEqual(damper.rows[0].speed,0);
    assert.strictEqual(damper.rows[countNew-1].speed,null);
    assert.deepStrictEqual(damper.rows[0].current,[500,500,500,500]);
    assert.deepStrictEqual(damper.rows[0].set,[450,450,450,450]);
    damper.add(demo(now)); assert.strictEqual(damper.rows.length,countNew);
    for(let i=0;i<1201;i++) damper.add({at:now+i*800,current:[0,null,200,300],set:[null,0,500,400],mode:[8,4,4,4]});
    damper.flush();
    const back=new Archive(dir,true);
    assert.strictEqual(back.rows.length,1200);
    assert.deepStrictEqual(back.rows[0],{at:now+800,speed:null,current:[0,null,200,300],set:[null,0,500,400],mode:[8,4,4,4]});
    assert(fs.statSync(back.file).size<500000);
    let service,notify,reads=0,resolve,fail;
    const proxy={getValue:k=>{
        assert.strictEqual(k,'statusCarSpeed2');reads++;
        return new Promise((ok,no)=>{resolve=n=>ok({speedVehicleCentreOfGravity:n});fail=no;});
    }};
    signals.watch=async(i,id,fns,l,opt)=>{
        assert(opt.manualRead);service=opt.onService;service('online');
        opt.onSubscription('statusCarSpeed2','skipped');return {proxy};
    };
    signals.on=async(p,k,fn)=>{assert.strictEqual(p,proxy);notify=n=>fn({speedVehicleCentreOfGravity:n});};
    await r.watchSpeed();r.page=5;r.reset();
    let pull=r.refreshSpeed(now);
    await r.refreshSpeed(now+500);assert.strictEqual(reads,1);
    resolve(0);await pull;assert(r.scan());
    notify(1);notify(0);assert.strictEqual(r.todo.length,0);
    await r.refreshSpeed(now+400);assert.strictEqual(reads,1);
    now+=600;pull=r.refreshSpeed(now);notify(1072);resolve(0);await pull;
    assert.strictEqual(r.snapshot(now).speed,16.75);assert(!r.scan());
    now+=600;pull=r.refreshSpeed(now);now+=651;resolve(0);await pull;assert(!r.scan());
    pull=r.refreshSpeed(now);service('offline');resolve(0);await pull;assert(!r.scan());
    service('online');now+=600;pull=r.refreshSpeed(now);r.reset();resolve(0);await pull;assert(!r.scan());
    pull=r.refreshSpeed(now);resolve(65535);await pull;assert(!r.scan());
    now+=600;pull=r.refreshSpeed(now);fail(Error('timeout'));await pull;assert(!r.scan());
    now+=600;pull=r.refreshSpeed(now);resolve(0);await pull;
    assert(r.stopped(now));assert(!r.stopped(now+1201));
    console.log('PASS Vehicle2 getter, live priority, late/invalid, offline, timeout, reset, zero expiry, DC75 capture and retention');
    const a=new Archive(dir);
    a.add(demo(now));assert(!fs.existsSync(a.file));
    a.add(s);a.add(s);assert.strictEqual(a.rows.length,1);
    for(let i=0;i<730;i++) a.add(Object.assign({},s,{at:s.at+5000*i}));
    a.flush();const restored=new Archive(dir);
    assert.strictEqual(restored.rows.length,720);assert.strictEqual(restored.rows[1].height[1],null);
    fs.writeFileSync(a.file,'bad');const broken=new Archive(dir);broken.add(s);broken.flush();
    assert.strictEqual(fs.readFileSync(a.file,'utf8'),'bad');
    console.log('PASS real Diag + synthetic TASU, profiles, gating, paired height, timing, NRC, DTC, stale, late reply, sleep, panic, demo, history');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
