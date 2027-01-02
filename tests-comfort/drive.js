'use strict';
// Run the staged MGU client with a virtual monotonic clock. Neither the
// transport nor the clock below are part of the build.
const assert=require('assert'),path=require('path'),fs=require('fs'),vm=require('vm');
const EventEmitter=require('events');
const {sample}=require('./comfort');
const dir=path.join(process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort'),'source/javascript');
const app=name=>require(path.join(dir,name));
const real=app('drive-control'),probe=app('comfort-probe');
const names=['SLV','SHV','LNV','LKV','SNV','KHV','STV','LBV'];
const seats=['driver','passenger'];
assert.deepStrictEqual(real.AXES,names);
const closed=real.create({guard:()=>false,changed(){},connect(){throw Error('Live connection');}});
for(let i=0;i<2;i++)for(const axis of names)for(const d of [-1,1]){
    assert.strictEqual(real.allowed(i,axis),true);
    assert.strictEqual(closed.press(i,axis,d),false);
}
for(const i of [0,1])for(const axis of ['HGT','LEN','SLV2','wheel','__proto__'])assert(!real.allowed(i,axis));
function payload(){
    const msg=sample(),s=msg.state.seats;
    s.axes.driver=names.slice();
    Object.assign(s.pos.driver,{LBV:28000,LKV:29000});
    s.axes.passenger=names.slice();
    s.hall.passenger=true;
    s.pos.passenger={SHV:23000,SLV:24000,LNV:25000,SNV:26000,KHV:27000,LBV:28000,LKV:29000,STV:30000};
    return msg;
}
class Socket extends EventEmitter{
    constructor(){super();this.frames=[];this.writable=true;}
    setEncoding(e){assert.strictEqual(e,'utf8');}
    write(s){assert(!this.destroyed);assert(s.endsWith('\n'));this.frames.push(JSON.parse(s));return true;}
    end(s,fn){this.write(s);fn();}
    destroy(){this.destroyed=true;this.emit('close');}
    data(v){this.emit('data',JSON.stringify(v)+'\n');}
}
function bench(){
    let now=0,timer=0,ok=true;
    const queue=new Map(),sockets=[], clock=()=>now;
    const profile=app('drive-policy');
    const sandbox={
        module:{exports:{}},
        setTimeout(fn,t){queue.set(++timer,{fn,at:now+t});return timer;},
        clearTimeout(n){queue.delete(n);},
        require(id){
            if(id==='net')return {createConnection(address){
                assert.strictEqual(address,probe.SOCKET);
                const sock=new Socket();sockets.push(sock);return sock;
            }};
            if(id==='./drive-policy')return profile;
            if(id==='./comfort-probe')return probe;
            if(id==='./parking')return {time:clock};
            throw Error(id);
        }
    };
    function load(name,external){
        const m={exports:{}};
        vm.runInNewContext(fs.readFileSync(path.join(dir,name+'.js'),'utf8'),
            Object.assign({},sandbox,{module:m,require:external||sandbox.require}),{filename:name});
        return m.exports;
    }
    const driver=load('drive-control');
    const control=driver.create({guard:()=>ok,changed(){}});
    function advance(t){
        const end=now+t;
        for(;;){
            const q=Array.from(queue.entries()).sort((a,b)=>a[1].at-b[1].at)[0];
            if(!q||q[1].at>end)break;
            now=q[1].at;queue.delete(q[0]);q[1].fn();
        }
        now=end;
    }
    return {control,driver,advance,load,clock,sockets,profile,deny:()=>{ok=false;},
        get socket(){return sockets[sockets.length-1];}};
}
const jog=(s,a,d)=>({op:'jog',seat:seats[s],axis:names[a],dir:d});
const stop={op:'stop'};
function negative(){
    for(const args of [[2,'SLV',1],[0,'HGT',1],[0,'SHV',0],[0,'SLV',-2],[1,'wheel',1]]){
        const b=bench();assert(!b.control.press(...args));assert(!b.socket);
    }
    for(const cause of ['release','timeout','late','busy','broken','refused','missing','missingParkFlag','noSensor','duplicate','unsafe','oversized']){
        const b=bench(),c=b.control;
        assert(c.press(0,'SLV',1));
        const s=b.socket,packet=payload();
        if(cause==='release'){s.data(packet);b.advance(179);c.release();}
        if(cause==='late'){c.release();s.data(packet);}
        if(cause==='busy'){packet.state.seats.job='exit';s.data(packet);}
        if(cause==='broken')s.emit('data','{}\n');
        if(cause==='refused')s.emit('error',new Error('denied'));
        if(cause==='missing'){packet.state.seats.axes.driver=[];s.data(packet);}
        if(cause==='missingParkFlag'){packet.state.parked=null;s.data(packet);}
        if(cause==='noSensor'){packet.state.seats.hall.driver=false;packet.state.seats.pos.driver={};s.data(packet);}
        if(cause==='duplicate'){s.data(packet);assert(!c.press(1,'SHV',1));}
        if(cause==='unsafe'){s.data(packet);b.deny();}
        if(cause==='oversized')s.emit('data','x'.repeat(65537));
        b.advance(1500);
        assert(s.destroyed,cause);assert.deepStrictEqual(s.frames,[],cause);assert(!c.status().running);
    }
    for(const cause of ['release','stale','denied','limit','job','otherSeat','failed','disconnect','cancel','otherAxis','malformed']){
        const b=bench(),c=b.control;
        c.press(0,'SLV',-1);
        const s=b.socket,packet=payload();
        const data=JSON.stringify(packet);
        s.emit('data',data.slice(0,40));s.emit('data',data.slice(40)+'\n');
        b.advance(180);
        assert.deepStrictEqual(s.frames,[jog(0,0,-1)],cause);
        const a=packet.state.seats;
        a.moving={seat:'driver',axis:'SLV'};
        if(cause==='release')c.release();
        if(cause==='denied')b.deny();
        if(cause==='cancel')c.cancel();
        if(cause==='job'){a.job='exit';s.data(packet);}
        if(cause==='otherSeat'){a.moving.seat='passenger';s.data(packet);}
        if(cause==='otherAxis'){a.moving.axis='SHV';s.data(packet);}
        if(cause==='failed'){a.failed={why:'error'};s.data(packet);}
        if(cause==='disconnect')s.destroy();
        if(cause==='malformed')s.emit('data','?\n');
        if(cause==='limit'){
            while(b.clock()<24999){b.advance(Math.min(100,24999-b.clock()));s.data(packet);}
            assert(c.status().running);b.advance(1);assert(!c.status().running);
            assert.strictEqual(c.status().feedback.outcome,'limit');
        }
        b.advance(3000);assert(!c.status().running);assert(s.destroyed);
        const skip=['otherAxis','otherSeat','job','disconnect'].includes(cause);
        const q=jog(0,0,-1),get={op:'get'};
        if(cause==='limit'){
            const expected=[q];
            for(let n=0;n<82;n++)expected.push(get,q);
            assert.deepStrictEqual(s.frames,expected.concat(get,stop));
        }
        else if(cause==='stale')assert.deepStrictEqual(s.frames,[q,get,stop]);
        else assert.deepStrictEqual(s.frames,skip?[q]:[q,stop],cause);
        assert.strictEqual(b.sockets.length,1);
    }
}
function continuousHoldBench(){
    for(const guarded of [false,true])for(const event of ['up','lostUp','idle','timeout','cancel']){
        const b=bench(),c=b.control,m=payload(),s=m.state.seats;
        if(guarded)s.g32Guard=1;
        assert(c.press(1,'SHV',1));
        const sock=b.socket;
        sock.data(m);b.advance(180);
        s.moving={seat:'passenger',axis:'SHV'};
        if(guarded)s.moving.phase='accepted';
        // Release one millisecond before a renewal, or simulate a missing UP.
        const end=event==='lostUp'?24999:6179;
        while(b.clock()<end){
            b.advance(Math.min(100,end-b.clock()));sock.data(m);
        }
        assert(c.status().running);
        const moves=sock.frames.filter(f=>f.op==='jog');
        assert.strictEqual(moves.length,1+Math.floor((end-180)/300));
        for(const q of moves)assert.deepStrictEqual(q,jog(1,1,1));
        if(event==='lostUp')b.advance(1);
        if(event==='up')c.release();
        if(event==='idle'){s.moving=null;sock.data(m);}
        if(event==='timeout')b.advance(421);
        if(event==='cancel')c.cancel();
        assert(!c.status().running,event);
        if(event==='lostUp')assert.strictEqual(c.status().feedback.outcome,'limit');
        if(event==='timeout')assert(c.status().blocked);
        const frames=sock.frames.slice();
        assert.deepStrictEqual(frames[frames.length-1],stop);
        assert.strictEqual(frames.filter(f=>f.op==='stop').length,1);
        s.moving={seat:'passenger',axis:'SHV'};sock.data(m);
        b.advance(32000);c.release();
        assert.deepStrictEqual(sock.frames,frames);
        assert.strictEqual(b.sockets.length,1);
    }
    console.log('Both protocols: long holds, release boundary, lost UP, idle, silence, cancellation and late packets OK');
}
function renewalBench(){
    const get={op:'get'};
    for(const guarded of [false,true])for(const i of [0,1])for(let a=0;a<names.length;a++)for(const d of [-1,1]){
        const b=bench(),c=b.control,m=payload(),s=m.state.seats,q=jog(i,a,d);
        const key=seats[i],axis=names[a];
        if(guarded){
            s.g32Guard=1;
            s.sampleAt={[key]:{[axis]:1000}};
        }
        assert(c.press(i,axis,d));
        const sock=b.socket;
        sock.data(m);b.advance(180);
        assert.deepStrictEqual(sock.frames,[q]);
        s.moving={seat:key,axis};
        for(let period=0;period<2;period++){
            b.advance(180);
            if(!guarded)assert.deepStrictEqual(sock.frames[sock.frames.length-1],get);
            if(guarded)s.moving.phase='pending';
            sock.data(m);b.advance(119);
            assert.strictEqual(sock.frames.filter(v=>v.op==='jog').length,1+period);
            b.advance(1);
        }
        assert(!c.status().feedback);
        if(guarded){s.moving.phase='accepted';s.sampleAt[key][axis]++;}
        s.pos[key][axis]+=d;
        sock.data(m);c.release();b.advance(2000);
        assert.deepStrictEqual(sock.frames,guarded?[q,q,q,stop]:[q,get,q,get,q,stop]);
        assert.strictEqual(c.status().feedback.shifted,true);
        assert.strictEqual(c.status().feedback.reported,guarded);
        assert.strictEqual(b.sockets.length,1);
    }
    for(const event of ['noUpdate','other','job','stopping','idle','fault','guard','cancel','disconnect','error','invalidPhase']){
        const b=bench(),c=b.control,m=payload(),s=m.state.seats,q=jog(1,1,1);
        s.g32Guard=1;
        assert(c.press(1,'SHV',1));
        const sock=b.socket;
        sock.data(m);b.advance(180);
        s.moving={seat:'passenger',axis:'SHV',phase:'pending'};
        b.advance(150);sock.data(m);b.advance(150);
        assert.deepStrictEqual(sock.frames,[q,q]);
        if(event==='other'){s.moving.axis='LNV';s.roomOut=true;}
        if(event==='job')s.job='back';
        if(event==='stopping')s.moving.phase='stopping';
        if(event==='idle')s.moving=null;
        if(event==='fault')s.stopUnconfirmed=true;
        if(event==='invalidPhase')s.moving.phase='unknown';
        if(event==='guard')b.deny();
        if(event==='cancel')c.cancel();
        if(event==='disconnect')sock.destroy();
        if(event==='error')sock.write=()=>{throw Error('offline');};
        if(event!=='noUpdate')sock.data(m);
        b.advance(2000);c.release();
        assert(!c.status().running,event);
        const skip=['other','job','error','disconnect'].includes(event);
        assert.deepStrictEqual(sock.frames,skip?[q,q]:[q,q,stop],event);
        assert.strictEqual(b.sockets.length,1);
    }
    console.log('64 held movements on two Comfort protocols and 11 renewal interruptions OK');
}
function feedbackBench(){
    for(const flags of [{pre:{passenger:true}},{roomOut:true},{failed:{why:'error'}}]){
        const b=bench(),c=b.control,m=payload();
        Object.assign(m.state.seats,flags);
        assert(c.press(1,'SHV',1));
        b.socket.data(m);b.advance(1000);
        assert.strictEqual(c.status().feedback.outcome,flags.failed?'fault':'returning');
        assert.deepStrictEqual(b.socket.frames,[]);
    }
    for(const mode of ['short','early','initial','silent','noMotion','reported','changed','stopping','badSample','lost']){
        const b=bench(),c=b.control,m=payload(),s=m.state.seats;
        assert(c.press(1,'SHV',1));
        if(['reported','changed','stopping','badSample'].includes(mode)){
            s.g32Guard=1;s.sampleAt={passenger:{SHV:1000}};
        }
        if(mode!=='initial'&&mode!=='early')b.socket.data(m);
        if(mode==='short'||mode==='early'){b.advance(100);c.release();}
        else if(mode==='initial')b.advance(360);
        else {
            b.advance(180);
            if(mode==='silent')b.advance(400);
            if(mode==='lost')b.socket.destroy();
            if(['reported','changed','stopping','badSample'].includes(mode)){
                s.moving={seat:'passenger',axis:'SHV',phase:mode==='stopping'?'stopping':'accepted'};
                if(mode==='badSample'){s.g32Guard=1;s.sampleError={passenger:{SHV:true}};s.pos.passenger.SHV++;}
                if(mode==='changed'){s.pos.passenger.SHV++;s.sampleAt.passenger.SHV++;}
                else s.pos.driver.SHV++;
                b.socket.data(m);
            }
            c.release();
        }
        const state=c.status(), f=state.feedback;
        assert.strictEqual(f.index,1);assert.strictEqual(f.axis,'SHV');
        const expected={short:'Короткое касание',early:'Отпущено до ответа',initial:'Comfort не ответил',
            silent:'Нет ответа после команды',noMotion:'Движение не подтверждено',
            stopping:'Движение не подтверждено',badSample:'Ошибка привода',
            reported:'Положение не изменилось',changed:'',lost:'Связь с Comfort потеряна'};
        if(mode==='changed')assert(f.shifted && !f.text);
        assert(f.text.startsWith(expected[mode]),mode);
        assert.strictEqual(state.blocked,['silent','lost','badSample'].includes(mode));
        assert.strictEqual(b.socket.frames.length,['short','early','initial'].includes(mode)?0:mode==='lost'?1:mode==='silent'?3:2);
        b.advance(2000);
        b.advance(500);assert(!c.status().recent);
        if(state.blocked)assert(!c.press(1,'SHV',1));
        else {assert(c.press(1,'SHV',1));assert.strictEqual(c.status().feedback,null);c.release();}
    }
}
async function uiBench(){
    const b=bench();
    const parking=b.load('parking',require);
    const screen=b.load('drive-screen',id=>id==='./drive-control'?b.driver:{
        time:b.clock,monitor:(s,fn)=>parking.monitor(s,fn,b.clock)
    });
    const inputs={},subscriptions=[];
    let panic,focus,own=true;
    const ctx={signals:{async watch(iface,instance,fields){
        Object.assign(inputs,fields);
        const sub={available:true,shutdown(){sub.closed=true;}};
        subscriptions.push(sub);return sub;
    }},display:{own:()=>own,active:()=>true},ui:{isVisible:()=>true,hasFocus:()=>true,onFocus(fn){focus=fn;}},
        onPanic(fn){panic=fn;}};
    const msg=payload(),s=msg.state.seats;
    const snapshot={state:'snapshot',sides:seats.map(k=>probe.side(s,k))};
    const page=screen.create(ctx,{snapshot:()=>snapshot},()=>{});
    const cockpit=app('cockpit-view');
    const {Recorder,play}=app('kit/record');
    const {Canvas}=app('kit/canvas');
    const gallery=path.resolve(__dirname,'../preview/mgu-090');
    if(!fs.existsSync(gallery))fs.mkdirSync(gallery);
    const render=file=>{
        const r=new Recorder(1600,520);
        const live={rows:[],comfort:snapshot,manual:page.view()};
        const view=cockpit.render(r,1,live,{});
        if(file){
            const cv=new Canvas(1600,520).clear('#070e18');
            play(r.words(),cv);
            cv.fillRect(0,0,1600,36,'#18314f');
            cv.text('СТЕНД   ·   КОМФОРТ G32',62,26,23,'#78caff',{font:'label',literal:true});
            cv.text('Имитатор Comfort    ·    Без автомобиля',1538,26,23,'#ffca87',{font:'label',literal:true,align:'right'});
            fs.writeFileSync(path.join(gallery,file+'.png'),cv.png());
        }
        const buttons=view.hits.filter(h=>h.id.startsWith('hold-')).map(t=>Object.assign({key:t.id},t));
        page.bind(buttons);
        return buttons;
    };
    const signal=(g='P',speed=0)=>{
        inputs.statusGearboxDrive({statusActualStageDrive:g});
        inputs.statusCarSpeed2({speedVehicleCentreOfGravity:speed});
    };
    function fresh(){
        signal();for(let i=0;i<4;i++){b.advance(500);signal();}
    }
    page.select('manual');await new Promise(setImmediate);
    assert(page.view().enabled);
    for(const stage of ['N','R','D','N_OR_P',2,3,4,null]){
        signal(stage);assert(page.view().enabled);
    }
    for(const speed of [1,-1,65535,'0',null]){
        signal(1,speed);assert(page.view().enabled);
    }
    fresh();assert(page.view().enabled);
    b.advance(801);assert(page.view().enabled);
    fresh();own=false;assert(!page.view().enabled);own=true;
    let n=0;
    for(let i=0;i<2;i++)for(let a=0;a<names.length;a++)for(const d of [-1,1]){
        page.select('owner-'+i);page.select('axis-'+a);
        fresh();
        msg.state.parked=d<0;
        if(d>0)signal('D',3200);
        const buttons=render();
        assert.strictEqual(buttons.length,2);
        const t=buttons.find(t=>t.key===(d>0?'hold-plus':'hold-minus'));
        assert(t);
        assert.strictEqual(t.x>1200,d>0);
        assert(page.touch(1,t.x+20,t.y+20));
        const sock=b.socket;sock.data(msg);b.advance(200);
        assert.deepStrictEqual(sock.frames,[jog(i,a,d)]);
        const active=payload();active.state.parked=msg.state.parked;
        active.state.seats.moving={seat:seats[i],axis:names[a]};
        // Keep the original contact across the old 1200 ms limit.
        for(let period=0;period<10;period++){
            b.advance(180);sock.data(active);b.advance(120);
        }
        if(d>0)render('hold-'+i+'-'+a);
        page.touch(3,t.x+20,t.y+20);
        const expectedFrames=[jog(i,a,d)];
        for(let k=0;k<10;k++)expectedFrames.push({op:'get'},jog(i,a,d));
        assert.deepStrictEqual(sock.frames,expectedFrames.concat(stop));
        assert(!page.view().enabled);
        n++;
    }
    for(const event of ['slide','speed','selector','panic','visibility','focus','side','axis','lost']){
        if(!page.isOpen()){page.select('manual');await new Promise(setImmediate);}
        fresh();
        const t=render()[0];assert(t,event);
        assert(page.touch(1,t.x+10,t.y+10));
        b.socket.data(msg);b.advance(200);assert.strictEqual(b.socket.frames.length,1);
        if(event==='slide')page.touch(2,0,0);
        if(event==='speed')signal('P',1);
        if(event==='selector')signal('N');
        if(event==='panic'){panic(true);panic(false);}
        if(event==='visibility')page.close();
        if(event==='focus'){focus('MAIN',false);focus('MAIN',true);}
        if(event==='side')page.select('owner-0');
        if(event==='axis')page.select('axis-2');
        if(event==='lost'){subscriptions[subscriptions.length-1].available=false;b.advance(25);}
        if(['lost','speed','selector'].includes(event)){
            assert.strictEqual(b.socket.frames.length,1);
            page.touch(3,0,0);
        }
        assert.deepStrictEqual(b.socket.frames[1],stop,event);
        page.touch(3,0,0);
    }
    if(!page.isOpen()){page.select('manual');await new Promise(setImmediate);}
    fresh();page.select('owner-1');page.select('axis-1');
    const higher=render().find(t=>t.key==='hold-plus');
    assert(page.touch(1,higher.x+30,higher.y+30));
    b.socket.data(msg);b.advance(580);page.touch(3,0,0);
    assert.strictEqual(page.view().detail,'Нет ответа после команды');
    assert.strictEqual(page.view().reason,'Нужна проверка остановки');
    assert(!page.view().enabled);
    assert.strictEqual(render().length,0);
    page.close();await new Promise(setImmediate);
    assert(subscriptions.every(s=>s.closed));
    console.log(n+' touch directions through renderer and transport, 6 interruptions, 3 independent parking changes OK');
}
if(require.main===module){
    negative();
    continuousHoldBench();
    renewalBench();
    feedbackBench();
    uiBench().catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={bench,payload};
