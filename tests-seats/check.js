'use strict';
// Run the assembled archive only. No real filesystem writes, host, SDK or socket.
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const Emitter = require('events');
const archive = process.argv[2] || path.join(__dirname,'../apps/iteriodev_seats/iteriodev_seats@1.6.10.tgz');
const read = name => require('child_process').execFileSync('tar',['-xOzf',archive,name]);
const meta = JSON.parse(read('mgu-app.json'));
assert.strictEqual(meta.version,'1.6.10');
assert.strictEqual(meta.tree,'iteriodev_seats@1.6.10');
const asset = name => read(meta.tree+'/'+name);
for (const name of ['package.json','npm-shrinkwrap.json']) assert.strictEqual(JSON.parse(asset(name)).version,meta.version);
assert.strictEqual(JSON.parse(asset('package.json')).dependencies['oap-sdk'],'24.10.2');
const design = asset('renderer/screens.json').toString();
const source = read('src/main.js').toString();
if (!process.argv[2]) {
    const icon = name => fs.readFileSync(path.join(__dirname,'../apps/iteriodev_seats',name));
    assert(asset('icon.png').equals(icon('icon.png')));
    assert(asset('rhmiData/resources/iteriodev_seats_icon.png').equals(icon('icon-rhmi.png')));
}
function test(legacy) {
    let ms = 10000, sock, ui, gpu, host;
    const timers = new Set(), calls = [], controls = {}, hosts = {seats:new Emitter(),settings:new Emitter()};
    function timer(fn,n,loop) { const t={fn,n,loop,at:ms+n}; timers.add(t); return t; }
    function advance(n) {
        const to = ms+n;
        for (;;) {
            const t=Array.from(timers).sort((a,b)=>a.at-b.at)[0];
            if (!t || t.at>to) break;
            ms=t.at; if (t.loop) t.at+=t.n; else timers.delete(t); t.fn();
        }
        ms=to;
    }
    class Link extends Emitter {
        constructor(){super(); this.writable=true;}
        setEncoding(){}
        write(line){calls.push(JSON.parse(line));return true;}
        destroy(){this.writable=false;this.destroyed=true;this.emit('close');}
    }
    class Screens extends Emitter {
        constructor(){super();ui=this;}
        bindHosts(){}
        set(name,opts){controls[name]=Object.assign(controls[name]||{},opts);}
    }
    class Renderer extends Emitter {connect(){gpu=this;this.emit('ready');}}
    const mocks = {
        fs:{readFileSync(file){if(file.endsWith('screens.json'))return design;throw Error('none');},
            statSync(){throw Error('none');},appendFileSync(){}},
        net:{connect:()=>{sock=new Link();return sock;}},path,util:require('util'),
        './frontccu.js':{watchController(){}},'./online-host.js':{createHost:h=>{host=h;}},
        '/stand/renderer/screenapp.js':{ScreenApp:Screens},'/stand/renderer/kit/renderd.js':{RenderClient:Renderer}
    };
    vm.runInNewContext(source,{
        require:n=>{assert(mocks[n],n);return mocks[n];},__dirname:'/stand/src',
        console:{error(){}},process:{env:{},getuid:()=>0,hrtime:()=>[Math.floor(ms/1000),ms%1000*1e6]},
        Date:class extends Date {static now(){return ms;}},
        setTimeout:(f,n)=>timer(f,n,false),setInterval:(f,n)=>timer(f,n,true),
        clearTimeout:t=>timers.delete(t),clearInterval:t=>timers.delete(t)
    });
    host.onReady({getByName:name=>hosts[name]});
    const show = name => {ui.st={name};ui.emit('show',name);};
    show('seats'); sock.emit('connect');
    const both = fn => ({driver:fn(),passenger:fn()});
    const s = {
        axes:both(()=>['SLV','SHV','LNV','KHV','SNV']),hall:both(()=>true),pre:both(()=>false),exit:both(()=>true),
        pos:both(()=>({SLV:32000})),moving:null,job:null,jobSeat:null,failed:null,roomOut:false,wheel:true,
        memories:both(()=>[{SLV:32000},null,null])
    };
    if (!legacy) {s.stationary=true;s.seatMemory=true;}
    const feed = () => sock.emit('data',JSON.stringify({state:{parked:true,carOn:true,seats:s,settings:{easyExit:false}}})+'\n');
    const tap = name=>ui.emit('event',name), press=(name,pressed)=>ui.emit('change',name,{pressed});
    const commands=()=>calls.filter(x=>x.op!=='get');
    const clean=()=>{calls.length=0;};
    const arm=()=>{tap('dSave');tap('dMem0');assert(controls.dSave.lit);};
    const reset=()=>{assert(!controls.dSave.lit||controls.dSave.hidden); assert.deepStrictEqual(commands(),[]);};
    feed();
    s.axes.driver=['SLV'];s.hall.driver=false;feed();
    assert(controls.dHeight.hidden&&controls.dSave.hidden&&!controls.pHeight.hidden);
    press('dHeight','a');tap('dSave');tap('dMem0');reset();
    s.hall.driver=true;s.axes.driver=s.axes.passenger.slice();feed();
    arm();tap('pSave');reset();
    tap('pSave');tap('pMem0');tap('pMem0');
    assert.deepStrictEqual(commands(),[]);
    tap('pSave');
    assert.deepStrictEqual(commands(),[{op:'memory',seat:'passenger',slot:0,save:true}]);
    clean();s.memories.passenger[0].SLV++;feed();
    tap('pSave');tap('pExit');assert.deepStrictEqual(commands(),[]);tap('pSave');
    assert.deepStrictEqual(commands(),[{op:'exit',seat:'passenger',save:true}]);
    clean();show('settings');show('seats');feed();reset();
    arm();s.hall.driver=false;feed();tap('dSave');reset();
    s.hall.driver=true;feed();
    arm();tap('dSave');
    assert.deepStrictEqual(commands(),[{op:'memory',seat:'driver',slot:0,save:true}]);
    clean();s.memories.driver[0].SLV++;feed();
    arm();s.memories.driver[0].SLV++;feed();reset();
    arm();hosts.seats.emit('focus',{focus:false});advance(2500);reset();assert.strictEqual(calls.length,0);
    hosts.seats.emit('focus',{focus:true});feed();reset();
    arm();host.onHidden();clean();gpu.emit('close');gpu.emit('ready');
    advance(3000);assert.strictEqual(calls.length,0);
    show('seats');feed();reset();
    arm();sock.destroy();advance(2000);sock.emit('connect');feed();reset();
    arm();gpu.emit('close');gpu.emit('ready');feed();reset();
    arm();show('settings');show('seats');feed();reset();
    arm();for(let i=0;i<11;i++){advance(1000);feed();}reset();
    arm();advance(2100);tap('dMem0');press('dHeight','a');reset();
    assert.strictEqual(controls.seatsNoTool.head,'Ответ Comfort устарел');
    assert(calls.some(q=>q.op==='get'));
    feed();sock.emit('data','{"state":{"seats":{}}}\n');press('pHeight','a');reset();
    feed();press('dHeight','a');advance(301);press('dHeight','');
    assert.deepStrictEqual(commands().map(x=>x.op),['jog','jog','stop']);
    assert(commands().slice(0,2).every(x=>x.seat==='driver'&&x.axis==='SHV'&&x.dir===1));
    clean();press('pFore','b');s.job='back';s.jobSeat='driver';feed();press('pFore','');advance(400);
    assert.deepStrictEqual(commands().map(x=>x.op),['jog']);
    clean();s.job=s.jobSeat=null;feed();press('pFore','b');host.onHidden();advance(600);
    assert.deepStrictEqual(commands().map(x=>x.op),['jog','stop']);
    clean();show('seats');feed();tap('pMem0');tap('pMem0');
    tap('gentleman');tap('pExit');
    show('settings');feed();ui.emit('change','exitRow',{sel:1});
    assert.deepStrictEqual(commands(),[]);
    ui.emit('change','exitRow',{sel:0});
    assert.deepStrictEqual(commands(),[{op:'set',settings:{easyExit:false}}]);clean();
    show('seats');s.g32Guard=1;s.stationary=false;s.stopUnconfirmed=false;feed();
    tap('gentleman');tap('pMem0');tap('pExit');assert.deepStrictEqual(commands(),[]);
    s.stationary=true;feed();tap('pMem0');tap('pMem0');
    assert.deepStrictEqual(commands(),[{op:'memory',seat:'passenger',slot:0,save:false},{op:'stop'}]);
    clean();feed();tap('gentleman');s.stationary=false;feed();
    assert.deepStrictEqual(commands().map(x=>x.op),['gentleman','stop']);
    clean();s.stationary=true;feed();tap('pExit');host.onHidden();
    assert.deepStrictEqual(commands().map(x=>x.op),['exit','stop']);
    clean();show('seats');s.pre.passenger=true;s.stationary=false;feed();tap('pExit');
    assert.deepStrictEqual(commands(),[]);
    s.stationary=true;feed();tap('pExit');s.job='back';s.jobSeat='passenger';feed();host.onHidden();
    assert.deepStrictEqual(commands(),[{op:'returnExit',seat:'passenger'},{op:'stop'}]);
    s.pre.passenger=false;s.job=s.jobSeat=null;
    clean();show('seats');feed();tap('pMem0');advance(1100);
    assert.deepStrictEqual(commands().map(x=>x.op),['memory','stop']);
    clean();s.stopUnconfirmed=true;feed();tap('gentleman');tap('pMem0');press('pFore','a');
    assert.deepStrictEqual(commands(),[]);
    console.log('Seats 1.6.10 / Comfort '+(legacy?'0.6.13':'0.6.14')+' + 0.6.15: no legacy auto, P, owner, stale, pending stop, gestures and saves OK');
}
test(true);test(false);
