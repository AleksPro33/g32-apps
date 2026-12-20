'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const load = name => require(path.join(process.argv[2],name));
const { Model, Ctl } = load('yt');
const spec = load('kit/app-spec.json');
const i18n = load('kit/i18n');
const { Recorder, play } = load('kit/record');
const { Canvas } = load('kit/canvas');
const hello = {ev:'hello', service:'0.5.15', caps:['health']};
const log = {warn(){}, info(){}, error(msg,e){throw e;}};
assert.strictEqual(spec.version,'0.7.7');
assert.strictEqual(spec.settings.find(s=>s.key==='language').default,'ru');
assert(i18n.setLanguage('ru'));
assert(/[а-я]/.test(i18n.t('Health check')));

function testConnection() {
    const net = require('net'), EventEmitter = require('events');
    const saved = [net.createConnection, global.setTimeout, global.clearTimeout];
    const timers = {}, writes = [], errors = [];
    net.createConnection = () => Object.assign(new EventEmitter(), {
        setEncoding(){}, write(s){writes.push(JSON.parse(s).cmd);},
        destroy(){this.destroyed = true;this.emit('close');}
    });
    global.setTimeout = (cb,ms) => {timers[ms] = cb; return ms;};
    global.clearTimeout = ms => {delete timers[ms];};
    try {
        const ctl = new Ctl(null,log);
        const model = new Model(o=>ctl.send(o),{app:spec.version});
        ctl.on('up',()=>model.setConnected(true)).on('msg',m=>model.onMsg(m))
            .on('down',e=>{errors.push(e);model.setConnected(false,e);}).connect();
        const old = ctl.sock;
        old.emit('connect');
        old.emit('data','{"ev":"state","state":"playing"}\n');
        assert.deepStrictEqual(writes,['hello']);
        assert(!model.connected && !ctl.send({cmd:'status'}));
        timers[5000]();
        assert.strictEqual(model.link,'hello-timeout');
        timers[2000]();
        ctl.sock.emit('connect');
        ctl.sock.emit('data','{"ev":"hello","caps":[]}\n');
        assert.strictEqual(model.link,'protocol');
        timers[2000]();
        ctl.sock.emit('connect');
        old.emit('data',JSON.stringify(hello)+'\n');
        assert(!model.connected);
        const line = JSON.stringify(hello)+'\n';
        ctl.sock.emit('data',line.slice(0,12));
        ctl.sock.emit('data',line.slice(12));
        assert(model.connected && model.service===hello.service && writes.includes('auth_status'));
        assert(!writes.includes('auth_start') && !timers[5000]);
        ctl.sock.emit('error',{code:'ECONNREFUSED'});
        ctl.sock.destroy();
        assert(!model.connected && !model.service && model.link==='ECONNREFUSED');
        ctl.close();
        assert.deepStrictEqual(errors,['hello-timeout','protocol','ECONNREFUSED']);
    } finally {
        [net.createConnection, global.setTimeout, global.clearTimeout] = saved;
    }
}
testConnection();
console.log('PASS hello, reconnect, failure reasons, wrong socket, no auth start');

const callbacks = {};
let ms = 100000, wall = ms;
const monitor = load('telemetry').monitor({signals:{
    watch(iface,instance,handlers){Object.assign(callbacks,handlers);return Promise.resolve({});}
}},log,load('kit/parked'),()=>({wall,mono:ms}));
const speed = raw=>callbacks.statusCarSpeed2({speedVehicleCentreOfGravity:raw});
const battery = raw=>callbacks.statusBattery2({conditionBatteryChargingCondition:raw});
assert(monitor.moving() && monitor.guard(50)==='unknown');
battery(40);
assert.strictEqual(monitor.guard(50),'pause');
speed(4*64);
assert(monitor.moving() && monitor.guard(50)===null);
speed(0);
assert(!monitor.moving() && monitor.guard(50)==='pause');
ms+=5001;
assert(monitor.moving() && monitor.state().moving===null && monitor.guard(50)==='pause');
ms+=20000;
assert(monitor.state().charge===null && monitor.guard(50)==='unknown');
speed(0); battery(52);
assert.strictEqual(monitor.guard(50),'warn');
speed(65535); battery(101);
assert(monitor.moving() && monitor.state().charge===null);
speed(0); battery(80); wall--;
assert(monitor.moving() && monitor.guard(50)==='unknown');
console.log('PASS stale/invalid speed and SOC, clock changes, strict gate');

const requests = [];
const model = new Model(o=>{requests.push(o.cmd);return true;},{app:spec.version});
function draw() {
    const labels = [], cv = new Recorder(1600,520);
    cv.own = true; cv.extra = 0;
    const text = cv.text.bind(cv);
    cv.text = (s,...args)=>{labels.push(s);return text(s,...args);};
    load('health')({
        model, telemetry:monitor.state, X0:136,TOP:38,H:520,W:1600,
        C:{text:'#f1f1f1',dim:'#aaaaaa',red:'#ff3f8e'},
        t:i18n.t,local:ru=>ru,focus:()=>'',edge:()=>true,count:n=>String(n),
        fit:(c,s,size,w,opt)=>{assert(c.textWidth(s,size,opt)<=w,'too wide: '+s);return s;}
    })(cv);
    return labels.join(' ');
}
function connect(){model.setConnected(true);model.onMsg(hello);}
const row = {ev:'health',key:'free',ok:false,text:'free space unknown'};
const done = {ev:'health',done:true};
connect();
assert(model.runHealth() && !model.runHealth());
model.onMsg(row);
model.setConnected(false,'closed');
assert(!model.health);
connect(); assert(model.runHealth() && model.health.queued);
model.onMsg(row);model.onMsg(done);
assert(!model.health.items.length && model.health.loading);
model.checkFeeds(Date.now(),15000);
assert(!model.health.queued && requests.filter(v=>v==='health').length===2);
model.onMsg(row); model.onMsg(done);
assert(draw().includes('Проверено частично'));
assert(model.runHealth());
model.checkFeeds(model.health.t+12001,15000);
model.onMsg(row); model.onMsg(done);
assert(model.health.error && !model.health.items.length && draw().includes('Служба не ответила'));
assert(model.runHealth());
const keys = 'service node node22 python ytdlp uid lease dns tls free audio socket'.split(' ');
keys.forEach(key=>model.onMsg({ev:'health',key,ok:true,text:'OK'}));
model.onMsg(row); model.onMsg(done);
assert(model.health.items.length===keys.length && draw().includes('Проверено частично'));
assert(model.runHealth());
keys.forEach(key=>model.onMsg({ev:'health',key,ok:true,text:'OK'}));
model.onMsg(done); model.onMsg(row);
const screen = draw();
for (const label of ['0.7.7','0.5.15','нет свежих данных','Скорость неизвестна','Проверка по часам ГУ',i18n.t('Everything works')]) assert(screen.includes(label),label);
console.log('PASS diagnostics, repeat, timeout, late replies, partial vs complete, RU screen on '+process.version);

async function integration() {
    let start, tick, ctl;
    const buttons = {}, settings = {language:'ru',battery:50}, events = [], sent = [], labels = [], intervals = [];
    const fake = require.resolve(path.join(process.argv[2],'kit/mgu'));
    require.cache[fake] = {exports:{SPEC:spec,run:o=>{start=o.start;},log}};
    Ctl.prototype.connect = function(){ctl=this;};
    Ctl.prototype.send = o=>{sent.push(o.cmd);return true;};
    global.setInterval = (fn,period)=>{if(period===1000) intervals.push(fn);};
    load('app');
    await start({
        settings:{schema:spec.settings,file:path.join(process.argv[2],'missing'), get:k=>settings[k], set:(k,v)=>{settings[k]=v;},onChange(){}},
        ui:{onClick(k,fn){buttons[k]=fn;},onVisible(){},text(){},visible(){},open(){},isVisible:()=>true,image:(k,c)=>c},
        theme:()=>({}), loop:(k,fps,fn)=>{tick=fn;return {kick(){}};},log,dataDir:process.argv[2],
        signals:{watch(i,id,h){Object.assign(events,h);return Promise.resolve({});}},
        canvas(w,h){
            const cv = new Recorder(w,h), text = cv.text.bind(cv);
            cv.own=true;cv.extra=0;cv.chrome={};labels.length=0;
            cv.text=(s,...args)=>{labels.push(s);return text(s,...args);};
            return cv;
        }
    });
    ctl._emit('up');ctl._emit('msg',hello);
    buttons.BTN_HEALTH();
    assert(sent.includes('health'));
    const sample = ['jap-ridetube-d 0.5.15','Node v8.7.0 runs the service','jap-node22 v22.1.0',
        'mgu-python: Python 3','yt-dlp','internet uid 100','uplink lease, 2 DNS servers',
        'youtube.com resolves through the uplink DNS','TLS to youtube.com works','free space unknown',
        'BMW audio service reachable','control socket: the RideTube app only'];
    keys.forEach((key,i)=>ctl._emit('msg',{ev:'health',key,ok:key!=='free',text:sample[i]}));
    ctl._emit('msg',done);
    const cv = tick();
    assert(labels.includes('Проверено частично') && labels.includes('Нет данных о свободном месте'));
    if (process.env.G32_PREVIEW) {
        const c = new Canvas(1600,520);
        play(cv.words(),c);
        c.text('СТЕНД',1556,26,19,'#ffb96a',{literal:true,align:'right'});
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,'tube-health.png'),c.png());
    }
    ctl._emit('msg',{ev:'state',state:'playing'});
    events.statusBattery2({conditionBatteryChargingCondition:null});
    intervals.forEach(fn=>fn());
    assert(!sent.includes('pause'));
    events.statusBattery2({conditionBatteryChargingCondition:40});
    events.statusCarSpeed2({speedVehicleCentreOfGravity:65535});
    intervals.forEach(fn=>fn());
    assert(sent.includes('pause') && !sent.includes('resume'));
    ctl._emit('down','EACCES');
    tick();assert(labels.includes('Нет доступа к службе RideTube'));
    console.log('PASS packaged app start, health navigation, low SOC requests pause, disconnect UI');
}
integration().catch(e=>{console.error(e);process.exitCode=1;});
