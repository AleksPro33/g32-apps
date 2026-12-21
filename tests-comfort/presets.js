'use strict';
// Run the staged display and controller with a clock and a fake service.
// No external socket or car data. Exercise real touch targets, not just methods.
const assert=require('assert'),path=require('path'),fs=require('fs'),vm=require('vm');
const EventEmitter=require('events');
const {payload}=require('./drive');
const dir=path.join(process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort'),'source/javascript');
const app=name=>require(path.join(dir,name));
const ui=app('interface'),{Recorder,play}=app('kit/record'),{Canvas}=app('kit/canvas');
const probe=app('comfort-probe');
const gallery=path.resolve(__dirname,'../preview/mgu-090');
if(!fs.existsSync(gallery))fs.mkdirSync(gallery);
function bench(i=0,auto=false,legacy=false,service=null){
    let now=1000,ready=true,panic,focus,sock;
    const time=()=>now, intervals=new Set(),logs=[];
    const state=payload().state,s=state.seats,key=i?'passenger':'driver';
    Object.assign(s,{seatMemory:true,stationary:true,jobSeat:null,wheel:true,roomOut:false,pre:{driver:false,passenger:false},
        exit:{driver:true,passenger:true},memories:{driver:[Object.assign({},s.pos.driver,{wheel:{HGT:555,LEN:888}}),null,null],
            passenger:[s.pos.passenger,null,null]}});
    if(legacy){delete s.stationary;delete s.seatMemory;}
    else {s.g32Guard=1;s.stopUnconfirmed=false;}
    state.settings={easyExit:auto};
    const peer={write:line=>sock.emit('data',line)};
    function reply(){
        const data=JSON.stringify(service?service.h.status(peer):{state})+'\n';
        sock.emit('data',data.slice(0,27));sock.emit('data',data.slice(27));
    }
    function connect(p){
        assert.strictEqual(p,probe.SOCKET);
        sock=new EventEmitter();
        Object.assign(sock,{writable:true,setEncoding(){},destroy(){this.destroyed=true;},
            end(){this.writable=false;},write(line){
                const q=JSON.parse(line);
                if(q.op!=='get')logs.push(q);
                if(service)service.h.request(peer,q);
                return true;
            }});
        return sock;
    }
    function load(name,mods){
        const m={exports:{}};
        vm.runInNewContext(fs.readFileSync(path.join(dir,name+'.js'),'utf8'),{module:m,
            require(id){assert(mods[id],id);return mods[id];},
            setInterval(fn){intervals.add(fn);return fn;},clearInterval(fn){intervals.delete(fn);},
            setTimeout(){return 1;},clearTimeout(){}},{filename:name});
        return m.exports;
    }
    const parking={time,monitor:()=>({start(){},stop(){},status:()=>({ready,gear:ready,speed:ready})})};
    const preset=load('seat-presets',{'./parking':parking,'./comfort-probe':probe,net:{createConnection:connect}});
    const screen=load('drive-screen',{'./drive-control':app('drive-control'),'./parking':parking,'./seat-presets':preset});
    const ctx={display:{own:()=>true,active:()=>true},ui:{isVisible:()=>true,hasFocus:()=>true,onFocus(f){focus=f;}},
        onPanic(f){panic=f;}};
    const snapshot={state:'snapshot',sides:['driver','passenger'].map(k=>probe.side(s,k))};
    const page=screen.create(ctx,{snapshot:()=>snapshot},()=>{}),review=ui.createReview();
    review.act('page-1');page.select('manual');page.select('owner-'+i);
    function frame(file){
        const r=new Recorder(1600,520);
        const result=review.render(ui.surface(r,0),{rows:[],comfort:snapshot,manual:page.view()});
        if(file){
            const cv=new Canvas(1600,520).clear('#070e18');play(r.words(),cv);
            cv.text('СТЕНД',800,506,17,'#ffca87',{align:'center',font:'label',literal:true});
            fs.writeFileSync(path.join(gallery,file+'.png'),cv.png());
        }
        const targets=result.hits.map(t=>Object.assign({key:t.id},t));
        page.bind(targets);return targets;
    }
    function click(k){assert(frame().some(t=>t.key===k),k);page.select(k);}
    function down(k){
        const t=frame().find(t=>t.key===k);assert(t,k);
        assert(page.touch(1,t.x+20,t.y+20));
        return ()=>page.touch(3,t.x+20,t.y+20);
    }
    function advance(ms,fresh=true){
        const end=time()+ms;
        while(now<end){
            now+=40;
            if(service){
                service.advance(40);
                service.h.speed('0000');service.h.selectGear('P '+service.now());
                service.h.occupancy('000000040003002a');
            }
            if(fresh&&now%200===0)reply();
            for(const fn of intervals)fn();
        }
    }
    click('preset-open');reply();
    const close=()=>{page.close();assert.strictEqual(intervals.size,0);};
    return {i,key,state,s,logs,click,down,advance,close,reply,page,frame,
        park:v=>{ready=v;},fail:()=>{ready=false;},panic:()=>panic(true),focus:()=>focus('MAIN',false),
        lose:()=>sock.emit('error',Error()),invalid:()=>sock.emit('data','{}\n')};
}
for(const i of [0,1]){
    for(const slot of [0,1,2]){
        const b=bench(i);
        b.click('preset-slot-'+slot);
        if(!slot)b.frame('memory-'+i);
        if(slot)assert(!b.frame().some(t=>t.key==='hold-recall'));
        b.click('preset-save');
        if(!slot&&!i)b.frame('replace');
        const release=b.down('hold-confirm');b.advance(1400);assert(!b.logs.length);release();
        assert.deepStrictEqual(b.logs,[{op:'memory',seat:b.key,slot,save:true}]);
        b.close();
    }
    const b=bench(i);
    b.click('preset-slot-0');const up=b.down('hold-recall');b.advance(600);
    assert.deepStrictEqual(b.logs,[{op:'memory',seat:b.key,slot:0,save:false}]);
    b.s.job='memory';b.s.jobSeat=b.key;b.s.moving={seat:i?b.key:'wheel',axis:i?'LNV':'LEN'};
    b.advance(1000);up();b.advance(2000);
    assert.deepStrictEqual(b.logs.slice(1),[{op:'stop'}]);b.close();
    const e=bench(i);e.s.exit[e.key]=false;e.reply();
    assert(!e.frame().some(t=>t.key==='preset-auto'));
    e.click('preset-exit');const save=e.down('hold-confirm');e.advance(1280);save();
    assert.deepStrictEqual(e.logs,[{op:'exit',seat:e.key,save:true}]);e.close();
    const a=bench(i,!!i);a.click('preset-auto');
    if(!i)a.frame('easy-exit');
    const toggle=a.down('hold-confirm');a.advance(1240);toggle();
    assert.deepStrictEqual(a.logs,[{op:'set',settings:{easyExit:!i}}]);a.close();
}
for(const cause of ['short','slide','noUp','switch','collision','panic','focus','fail','stale','invalid','lose','busy','moving','return','fault','gear']){
    const b=bench();b.click('preset-slot-0');b.click('preset-save');
    const up=b.down('hold-confirm');
    b.advance(cause==='short'?400:1280);
    if(cause==='slide')b.page.touch(2,0,0);
    if(cause==='noUp')b.advance(5600);
    if(cause==='switch')b.click('owner-1');
    if(cause==='collision'){b.s.memories.driver[0].SLV++;b.reply();}
    if(cause==='stale')b.advance(720,false);
    if(cause==='busy'){b.s.job='back';b.reply();}
    if(cause==='moving'){b.s.moving={seat:'driver'};b.reply();}
    if(cause==='return'){b.s.pre.passenger=true;b.reply();}
    if(cause==='fault'){b.s.failed={};b.reply();}
    if(cause==='gear'){b.state.parked=false;b.reply();}
    if(typeof b[cause]==='function')b[cause]();
    up();assert(!b.logs.length,cause);b.close();
}
for(const cause of ['slide','switch','panic','focus','fail','stale','foreign','limit','done','close']){
    const b=bench(1);b.click('preset-slot-0');
    const up=b.down('hold-recall');b.advance(600);
    b.s.job='memory';b.s.jobSeat=b.key;b.reply();
    if(cause==='slide')b.page.touch(2,0,0);
    if(cause==='switch')b.click('owner-0');
    if(cause==='stale')b.advance(800,false);
    if(cause==='foreign'){b.s.job='exit';b.reply();}
    if(cause==='done'){b.s.job=b.s.jobSeat=null;b.reply();}
    if(cause==='limit')b.advance(8100);
    if(typeof b[cause]==='function')b[cause]();
    b.advance(80);
    assert.deepStrictEqual(b.logs.map(m=>m.op),['foreign','done'].includes(cause)?['memory']:['memory','stop'],cause);
    up();b.close();
}
for(const i of [0,1]){
    for(const kind of ['save','recall']){
        for(const mode of ['moving','stoppedInD','noSpeed','noSelector']){
            const b=bench(i);
            b.park(mode==='noSpeed');
            b.state.parked=mode!=='moving';b.s.stationary=mode==='stoppedInD'||mode==='noSelector';
            b.reply();b.click('preset-slot-0');
            const view=b.page.view().presets;
            assert(!view.full&&!view.wheel&&!view.exit&&!view.toggle);
            if(mode==='moving'&&kind==='recall')b.frame('road-'+i);
            assert(!view.recall&&!view.save);
            assert(!b.frame().some(t=>t.key==='hold-confirm'||t.key==='hold-recall'));
            b.park(true);b.state.parked=true;b.s.stationary=true;b.reply();
            b.advance(1400);assert(!b.logs.length);b.close();
        }
    }
}
for(const kind of ['exit','auto']){
    const b=bench();b.click('preset-'+kind);const up=b.down('hold-confirm');b.advance(1300);
    b.park(false);up();assert.strictEqual(b.logs.length,0);b.close();
}
for(const i of [0,1])for(const mode of ['P','D','D0','noPark'])for(const version of [13,14]){
    const b=bench(i,false,true);
    if(version===14){b.s.stationary=true;b.s.seatMemory=true;}
    b.park(mode==='P'||mode==='noPark');
    b.state.parked=mode==='P'||mode==='D0';b.reply();
    b.click('preset-slot-0');
    const v=b.page.view().presets;
    assert(v.legacy&&!v.exit&&!v.toggle&&!v.save&&!v.recall);
    if(mode==='P'||mode==='D')b.frame('compat-'+mode+'-'+i);
    b.page.select('preset-save');
    assert(!b.frame().some(t=>t.key==='hold-confirm'||t.key==='hold-recall'));
    b.advance(1500);assert(!b.logs.length);b.close();
}
for(const cause of ['gear','service','schema','uncertain']){
    const b=bench(0);b.click('preset-slot-0');const up=b.down('hold-recall');b.advance(600);
    if(cause==='gear')b.park(false);
    if(cause==='service')b.state.parked=false;
    if(cause==='schema')delete b.s.g32Guard;
    if(cause==='uncertain')b.s.stopUnconfirmed=true;
    b.reply();b.advance(80);up();
    assert.deepStrictEqual(b.logs.map(q=>q.op),['memory','stop']);b.close();
}
const off=bench(0,true,true);off.s.pre.driver=true;off.park(false);off.state.parked=false;off.reply();off.click('preset-auto');const done=off.down('hold-confirm');off.advance(1300);done();
assert.deepStrictEqual(off.logs,[{op:'set',settings:{easyExit:false}}]);off.close();
console.log('0.6.13 / 14: no automatic moves, disable only. 0.6.15: STOP on lost P/scope OK');
const old=bench();delete old.s.seatMemory;old.reply();old.click('preset-slot-0');
assert(!old.frame().some(t=>t.key==='hold-recall'||t.key==='preset-save'));old.close();
const lost=bench();lost.click('preset-slot-0');lost.down('hold-recall');lost.advance(640);
lost.s.stationary=false;lost.reply();assert.deepStrictEqual(lost.logs.map(q=>q.op),['memory','stop']);lost.close();
console.log('Road memory scope frozen, stale service, selector loss and door gates OK');
console.log('Comfort presets: two seats, all slots, wheel, door modes, 26 interruptions OK');
function modes(i,kind,back){
    const b=bench(i),s=b.s;
    Object.assign(s,{g32Room:1,roomRevision:5,roomOwned:false,passengerEmpty:true,
        g32Exit:1,exitRevision:7,exitOwned:false,exitReady:{driver:true,passenger:true}});
    if(kind==='room')s.roomOut=back;
    else s.pre[b.key]=back;
    b.reply();
    return b;
}
for(const [i,kind] of [[0,'ride'],[1,'ride'],[1,'room']]){
    const room=kind==='room',key='preset-'+kind,op=room?'roomG32':'exitG32',stop=room?'stopRoomG32':'stopExitG32';
    const old=bench(i);
    assert(!old.frame().some(t=>t.key===key));old.close();
    for(const back of [false,true]){
        const b=modes(i,kind,back);
        b.frame(kind+'-'+i+(back?'-return':''));
        b.click(key);b.frame(kind+'-'+i+(back?'-return':'')+'-hold');
        const up=b.down('hold-confirm');b.advance(1120);assert(!b.logs.length);b.advance(120);
        const expected={op,returning:back,revision:room?5:7};
        if(!room)expected.seat=b.key;
        assert.deepStrictEqual(b.logs,[expected]);
        b.s.job=room?'gentleman':back?'back':'exit';b.s.jobSeat=b.key;
        if(room){b.s.roomOwned=true;b.s.roomRevision++;b.s.roomOut=true;}
        else{b.s.exitOwned=true;b.s.exitRevision++;b.s.pre[b.key]=true;b.s.exitReady[b.key]=false;}
        b.s.moving={seat:i?b.key:'wheel',axis:i?'SLV':'LEN'};
        b.reply();b.advance(1400);assert.deepStrictEqual(b.logs,[expected]);
        up();b.advance(800);assert.deepStrictEqual(b.logs,[expected,{op:stop}]);b.close();
    }
    for(const cause of ['legacy','short','auto','busy','revision','direction','speed','blocked','stale','panic','slide','focus','invalid']){
        const b=modes(i,kind,false);b.click(key);const up=b.down('hold-confirm');b.advance(520);
        if(cause==='legacy')delete b.s.g32Guard;
        if(cause==='auto')b.state.settings.easyExit=true;
        if(cause==='busy')b.s.job='memory';
        if(cause==='revision')b.s[room?'roomRevision':'exitRevision']++;
        if(cause==='direction'){if(room)b.s.roomOut=true;else b.s.pre[b.key]=true;}
        if(cause==='speed')b.s.stationary=false;
        if(cause==='blocked'){if(room)b.s.passengerEmpty=null;else b.s.exitReady[b.key]=false;}
        if(cause==='slide')b.page.touch(2,0,0);
        if(typeof b[cause]==='function')b[cause]();
        if(cause!=='short')b.advance(1400,cause!=='stale');
        up();assert(!b.logs.length,cause);b.close();
    }
    for(const cause of ['fail','focus','panic','slide','stale','limit','foreign','close','fault','done','noAck','lose','speed','auto']){
        const b=modes(i,kind,false);b.click(key);const up=b.down('hold-confirm');b.advance(1240);
        if(cause!=='noAck'){
            b.s.job=room?'gentleman':'exit';b.s.jobSeat=b.key;
            b.s[room?'roomOwned':'exitOwned']=cause!=='foreign';b.reply();
        }
        if(cause==='done'){b.s.job=b.s.jobSeat=null;b.s[room?'roomOwned':'exitOwned']=false;b.reply();}
        if(cause==='slide')b.page.touch(2,0,0);
        if(cause==='fault'){b.s.stopUnconfirmed=true;b.reply();}
        if(cause==='speed'){b.state.parked=false;b.reply();}
        if(cause==='auto'){b.state.settings.easyExit=true;b.reply();}
        if(typeof b[cause]==='function')b[cause]();
        b.advance(cause==='limit'?8400:1600,cause!=='stale');up();
        assert.deepStrictEqual(b.logs.map(q=>q.op),cause==='done'?[op]:[op,stop],cause);
        b.close();
    }
}
for(const empty of [null,false,1,undefined]){
    const b=modes(1,'room',false);b.s.passengerEmpty=empty;b.reply();
    assert(!b.frame(empty===null?'no-occupancy':null).some(t=>t.key==='preset-room'));b.close();
}
console.log('Held manual exit, return and passenger room: directions, ownership, stale/foreign replies and stops OK');
// Feed the staged controls straight into the matching service request handler.
// Only external devices, clock, sensors, transport and files are simulated.
async function paired(){
    const {fixture,tick}=require('../tools/iteriodev-comfort/test-standing');
    for(const [i,kind] of [[0,'ride'],[1,'ride'],[1,'room']]){
        const f=fixture(42),h=f.h,key=i?'passenger':'driver',m=h.mover;
        const initial={SLV:33000,SHV:33000,LNV:33000,SNV:33000,KHV:33000};
        m.pos={driver:Object.assign({},initial),passenger:Object.assign({},initial)};
        m.axes=k=>Object.keys(m.pos[k]);m.found={driver:'ok',passenger:'ok'};m.failed=null;
        m.read=async s=>Object.assign({},m.pos[s]);
        m.recall=async(s,p)=>{assert.strictEqual(s,key);Object.assign(m.pos[s],p);return 'done';};
        m.room=async save=>{assert(save(initial));m.pos.passenger.SLV+=500;return {why:'done'};};
        h.speed('0000');h.selectGear('P '+f.now());h.occupancy('000000040003002a');
        h.car.on=true;h.door('000000000000000000000000000000');
        h.data.exit[key]=Object.assign({},initial,{SLV:32500});
        const b=bench(i,false,false,f);
        for(const returning of [false,true]){
            if(returning&&kind==='ride'&&i){h.occupancy('000000040003012a');b.reply();}
            b.click('preset-'+kind);
            assert.strictEqual(b.page.view().presets.returning,returning);
            const up=b.down('hold-confirm');
            if(i&&kind==='ride'&&returning){
                // A passenger must still be detected on return.
                const update=h.occupancy;h.occupancy=()=>update('000000040003012a');
            }
            b.advance(1240);await tick();b.reply();up();b.advance(1600);
            assert.strictEqual(m.pos[key].SLV,returning?33000:kind==='room'?33500:32500);
            assert.strictEqual(!!(kind==='room'?h.data.room:h.data.pre[key]),!returning);
        }
        assert.deepStrictEqual(b.logs.map(q=>q.returning),[false,true]);b.close();
    }
    console.log('Staged client and service together: both seats and passenger room, outward and back OK');
}
paired().catch(e=>{console.error(e.stack);process.exitCode=1;});
