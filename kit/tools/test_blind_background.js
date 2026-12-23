'use strict';
// Exercise the staged app without RHMI. Real Diag, transaction, sleep guards and disk.
// Only the transport and grant source are simulated. No vehicle or socket access.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const kit = name => require(path.join(stage,'kit',name));
const spec = kit('app-spec.json'), queue = kit('g32-queue');
assert.strictEqual(require(path.join(stage,'../package.json')).mguAppStartType,'autostart');
const settings = {};
spec.settings.forEach(v => { settings[v.key] = v.default; });
assert.strictEqual(settings.blindBackground,true);
let impl;
const shim = path.join(stage,'kit','mgu.js');
require.cache[shim] = {loaded:true, exports:{run:i=>{impl=i;}}};
require(path.join(stage,'app'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dtc-background-'));
const file = path.join(dir,'blind_history.json');
const noop = () => {}, timers = new Set(), watches = [], calls = [], tickets = [];
let t = 1700000000000, change, panic, answer, grant = true, hold, reply = [0,0];
let drive = 5, power = 99;
const nativeInterval = global.setInterval, nativeClear = global.clearInterval, nativeNow = Date.now;
global.setInterval = (fn,ms) => { assert.strictEqual(ms,500); timers.add(fn); return fn; };
global.clearInterval = fn => timers.delete(fn);
Date.now = () => t;
function sample(w) {
    if (w.vehicle) w.handlers.VehicleCondition({statusConditionVehicle:drive});
    else w.handlers.powerStateDetailed(power);
}
function emit(n,p) {
    drive=n; power=p;
    watches.filter(w=>!w.closed).forEach(sample);
}
const signals = {
    hasNative:()=>true,
    async watch(name,id,handlers,log,opts) {
        const w={vehicle:id==='1',handlers,opts,available:true,shutdown(){w.closed=true;}};
        watches.push(w);
        if(opts && opts.onService) opts.onService('online');
        sample(w);
        return w;
    },
    async proxy(){return {callMethod(name,req) {
        calls.push([name,req.targetAddress,req.serviceID,req.udsData.toString('hex')]);
        const send=()=>answer({udsResponse:[0,0,0,0,0,0,64,0,0,98,211,71,reply[0],reply[1]]});
        if(hold)hold.push(send);else send();
        return 'NO_ERROR';
    }};},
    async on(p,name,f){answer=f;},
    async onAvailable(p,f){f(true);},
    async call(p,name,req){return p.callMethod(name,req);}
};
queue.take = async opts=>{
    tickets.push(opts);
    if(!grant) throw queue.error('busy');
    return {valid:()=>true,release:noop};
};
const bg={dataDir:dir,log:{info:noop,warn:noop},signals,
    settings:{get:k=>settings[k],onChange:f=>{change=f;}},onPanic:f=>{panic=f;}};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function step(ms) {
    t+=ms===undefined?500:ms;
    await settle();
    assert(timers.size<=1);
    await Promise.all(Array.from(timers).map(fn=>fn()));
}
async function run(){
    const m=impl.background(bg);
    await settle();
    assert.strictEqual(timers.size,0);
    emit(7,99);await step(25000);
    emit(10,9);await step(25000);
    assert.strictEqual(calls.length,0);
    emit(10,99);
    watches[0].handlers.vehicleConditionNoCrc({statusConditionVehicle:15});
    await step(19500);
    assert.strictEqual(calls.length,0);
    await step();
    assert.strictEqual(calls.length,1);
    assert.strictEqual(m.backgroundAt,t);
    assert(!fs.existsSync(file));
    reply=[1,0];await step();
    assert.strictEqual(JSON.parse(fs.readFileSync(file,'utf8')).rows.length,1);
    reply=[3,1];await step();
    assert.deepStrictEqual(m.history.rows.map(r=>[r.side,r.level,r.partial]),[['right',1,false],['left',3,false]]);
    let visible=true,busy=false;
    m.attach({visible:()=>visible,busy:()=>busy});
    await step();
    assert.strictEqual(calls.length,3);
    visible=false;m.sync();await step();
    assert.strictEqual(m.history.rows.length,2);
    busy=true;m.sync();await step();
    assert.strictEqual(calls.length,4);
    busy=false;grant=false;await step();
    assert.strictEqual(calls.length,4);
    assert.strictEqual(m.pair,null);
    assert.strictEqual(m.note,'Очередь занята');
    grant=true;reply=[0,0];await step(1500);
    assert.strictEqual(calls.length,5);
    hold=[];reply=[1,1];
    const pending=step();
    await settle();await settle();
    assert.strictEqual(hold.length,1);
    emit(12,99);
    hold[0]();hold=null;await pending;
    assert.strictEqual(m.history.rows.length,2);
    assert.strictEqual(timers.size,0);
    emit(10,99);await step(20000);
    assert(m.history.rows[0].partial);
    watches[0].handlers.VehicleCondition({statusConditionVehicle:15});
    assert.strictEqual(timers.size,0);
    emit(10,99);
    const count=calls.length;
    watches[0].opts.onService('offline');
    await step(25000);assert.strictEqual(calls.length,count);
    watches[0].opts.onService('online');emit(10,99);
    await step(31000);await settle();
    assert.strictEqual(calls.length,count);
    await step(20000);assert.strictEqual(calls.length,count+1);
    panic(true);await step(25000);assert.strictEqual(timers.size,0);
    panic(false);await settle();
    settings.demo='on';change();await step(25000);
    assert.strictEqual(timers.size,0);
    settings.demo='off';settings.blindBackground=false;change();await step(25000);
    assert.strictEqual(calls.length,count+1);
    const reloaded=impl.background(bg);
    assert.deepStrictEqual(reloaded.history.rows,m.history.rows);
    assert(!signals.g32Background);
    for(const c of calls)assert.deepStrictEqual(c,['sendTasuRequest',64,34,'d347']);
    assert(tickets.length>calls.length && tickets.every(o=>o.priority==='lab'&&o.wait===0));
    console.log('PASS autostart without UI, D347 only, both sides, disk restart, foreground handoff, queue, scan, late reply, sleep, suspend, panic, demo and opt-out');
}
function finish(){
    global.setInterval=nativeInterval;global.clearInterval=nativeClear;Date.now=nativeNow;
    if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(dir);
}
run().then(finish,e=>{finish();console.error(e);process.exitCode=1;});
