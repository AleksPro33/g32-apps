'use strict';
// Real screen, clock-controlled probe and fake sockets only.
const assert=require('assert'),path=require('path'),EE=require('events');
const {headUnit}=require('../kit/tools/hu-stub');
const {bench,payload}=require('./drive');
const stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=name=>require(path.join(stage,'source/javascript',name));
const b=bench(),probe=app('comfort-probe'),create=probe.create;
const peers=[],signals={},errors=[];
let status,visible=true,focus=true,panic;
probe.create=changed=>{
    status=create(changed,()=>{
        const peer=new EE();
        peer.setEncoding=()=>{};
        peer.destroy=()=>{peer.closed=true;peer.emit('close');};
        peer.write=()=>assert.fail('automatic probe wrote to the service');
        peers.push(peer);
        return peer;
    },b.clock);
    return status;
};
app('drive-control').create=b.driver.create;
process.env.MGU_RENDERER='software';
const hu=headUnit(stage,{dataDir:__dirname,image(){assert.fail('unexpected image');}});
const d=hu.display;
hu.ctx.signals={loadConfig:()=>({fields:{statusGearboxDrive:{}}}),
    async watch(iface,id,handlers){Object.assign(signals,handlers);return {available:true,shutdown(){}};}};
hu.ui.isVisible=n=>visible&&n==='MAIN';
hu.ui.hasFocus=()=>focus;
hu.ui.onFocus=()=>{};
hu.ctx.onPanic=fn=>{panic=fn;};
hu.log.error=(...args)=>errors.push(args.join(' '));
hu.ui.image=(_,r)=>{d.pageTargets=r.targets;};
d.place={scale:1,ox:0,oy:0,x:0,w:1600,h:650,full:true};
const target=k=>d.pageTargets.find(t=>t.key===k);
function draw(){
    signals.statusGearboxDrive({statusActualStageDrive:'D'});
    signals.statusCarSpeed2({speedVehicleCentreOfGravity:3200});
    hu.loopFn();assert.deepStrictEqual(errors,[]);
}
function packet(){
    const m=payload();m.state.parked=false;
    Object.assign(m.state.seats,{g32Guard:1,g32JogAck:1,stopUnconfirmed:false,g32ReadAxes:1,stationary:false,
        jobSeat:null,roomOut:false,pre:{driver:false,passenger:false}});
    return m;
}
function reply(m){
    const peer=peers[peers.length-1];
    assert(!peer.closed);
    peer.emit('data',JSON.stringify(m)+'\n');assert(peer.closed);
}
function fire(phase,t){assert(t);d._touch(phase,t.x+t.w/2,t.y+t.h/2);}
function refused(mode){
    const m=packet(),seats=m.state.seats;
    seats.g32Refusal=1;
    const minus=target('hold-minus');
    fire(1,minus);const s=b.socket;s.data(m);b.advance(180);
    const q=s.frames[0];assert.strictEqual(q.op,'jogG32');
    if(mode==='slide')d._touch(2,0,0);
    seats.moving={seat:q.seat,axis:q.axis,phase:'stopping'};
    seats.failed={seat:q.seat,axis:q.axis,dir:q.dir,moveNrc:34};
    s.data(m);b.advance(100);s.data(m);
    assert.strictEqual(s.frames[1].op,'stopJogG32');
    assert(!s.destroyed,'keep the socket open for the two STOP replies');
    fire(3,minus);
    const at=Date.now();
    s.data({jogStopG32:Object.assign({},q,{result:'refusedStopped',sampleAt:at})});
    b.advance(1399);draw();assert(target('locked-plus'));assert.strictEqual(peers.length,1);
    b.advance(1);draw();assert.strictEqual(peers.length,2);
    seats.moving=null;seats.failed.isolated=true;seats.sampleAt={driver:{SLV:at}};
    reply(m);draw();
    assert(target('locked-minus'));assert(target('hold-plus'));
    fire(1,minus);fire(3,minus);assert.strictEqual(b.sockets.length,1);
    const axis=target('axis-1');fire(1,axis);fire(3,axis);draw();
    assert(target('hold-minus')&&target('hold-plus'));
    const next=target('hold-minus');fire(1,next);b.socket.data(m);b.advance(180);
    assert.strictEqual(b.socket.frames[0].axis,'SHV');
    if(mode==='overlap'){
        seats.moving={seat:'driver',axis:'SHV',phase:'accepted'};
        b.socket.data(m);b.advance(400);seats.moving=null;
    }
    fire(3,next);b.socket.data({jogStopG32:Object.assign({},b.socket.frames[0],{result:'confirmed'})});
    if(mode==='overlap'){
        b.advance(1500);draw();assert.strictEqual(peers.length,3);
        seats.sampleAt.driver.SHV=Date.now();reply(m);draw();assert(target('hold-plus'));
    }
    assert.strictEqual(s.frames.length,2);assert.strictEqual(b.sockets.length,2);
    const first=target('axis-0');fire(1,first);fire(3,first);draw();assert(target('locked-minus'));
    // Advance the renderer's wall clock as well as the controller's clock.
    const now=Date.now;
    try{Date.now=()=>now()+6000;b.advance(6000);draw();assert(target('hold-minus'));}
    finally{Date.now=now;}
    const before=peers.length;b.advance(300000);draw();assert.strictEqual(peers.length,before+1);
    reply(packet());draw();assert(target('hold-minus'));assert.strictEqual(b.sockets.length,2);
    console.log('Isolated refusal: opposite direction and another axis enabled after STOP and fresh status');
}
function repeat(failure){
    const t=target('hold-plus');
    fire(1,t);
    const s=b.socket,m=packet();
    s.data(m);b.advance(180);
    const q=s.frames[0];assert.strictEqual(q.op,'jogG32');
    m.state.seats.moving={seat:q.seat,axis:q.axis,phase:'accepted'};
    s.data(m);b.advance(399);assert.strictEqual(s.frames.length,1);
    b.advance(1);
    assert.deepStrictEqual(s.frames[1],Object.assign({},q,{op:'stopJogG32'}));
    b.advance(80);s.data({jogStopG32:Object.assign({},q,{result:'confirmed'})});
    b.advance(1420);draw();
    assert(target('locked-plus'));assert.strictEqual(peers.length,1,'finger still down');
    fire(3,t);focus=false;draw();assert.strictEqual(peers.length,1);
    focus=true;draw();draw();
    assert.strictEqual(peers.length,2,'after confirmed STOP, release and cooldown request fresh status');
    const locked=target('locked-plus');fire(1,locked);
    const fresh=packet(),seats=fresh.state.seats;
    seats.sampleAt={driver:{SLV:Date.now()}};
    if(failure){
        if(failure==='stale')seats.sampleAt.driver.SLV-=60000;
        if(failure==='missing')delete seats.sampleAt;
        if(failure==='future')seats.sampleAt.driver.SLV+=60000;
        if(failure==='disconnect')peers[1].emit('error',Error('lost'));
        else{
            if(failure==='fault')seats.stopUnconfirmed=true;
            if(failure==='sensor')seats.sampleError={driver:{SLV:true}};
            if(failure==='busy')seats.moving={seat:q.seat,axis:q.axis,phase:'accepted'};
            if(failure==='legacy')delete seats.g32JogAck;
            if(failure==='return')seats.pre.driver=true;
            reply(fresh);
        }
        fire(3,locked);draw();b.advance(6000);draw();
        assert(target('locked-plus'));assert.strictEqual(peers.length,2);
        assert.strictEqual(b.sockets.length,1);assert.strictEqual(s.frames.length,2);
        console.log('Blocked after passive status:',failure);
        return;
    }
    reply(fresh);draw();assert(target('hold-plus'));fire(3,locked);
    b.advance(500);draw();assert.strictEqual(b.sockets.length,1);
    assert.strictEqual(s.frames.length,2);
    const minus=target('hold-minus');fire(1,minus);
    const next=b.socket;assert.notStrictEqual(s,next);
    b.advance(180);assert.strictEqual(next.frames.length,0);
    next.data(packet());b.advance(20);
    assert.strictEqual(next.frames[0].id,q.id+1);
    assert.strictEqual(next.frames[0].dir,-q.dir);
    fire(3,minus);assert.strictEqual(next.frames[1].op,'stopJogG32');
    next.data({jogStopG32:Object.assign({},next.frames[0],{result:'confirmed'})});
    draw();assert(target('hold-plus'));
    console.log('Timeout, scoped STOP, release, status-only refresh and new gesture OK');
}
async function run(){
    hu.start();await Promise.resolve();
    d.gpu={ready:true,native:true,touch:true,screen:{w:1920,h:720}};
    d.onTab(1);reply(packet());await Promise.resolve();draw();
    assert(target('hold-plus'));
    if(process.argv[2]==='repeat')return repeat(process.argv[3]);
    if(process.argv[2]==='refused')return refused(process.argv[3]);
    b.advance(299999);draw();assert.strictEqual(peers.length,1);
    b.advance(1);draw();draw();
    console.log('300s:',status.snapshot().state,'connections:',peers.length);
    assert.strictEqual(peers.length,2,'the open tab must request a new service snapshot once');
    assert(target('locked-plus'));
    const locked=target('locked-plus');fire(1,locked);
    reply(packet());draw();assert(target('hold-plus'));
    fire(3,locked);b.advance(200);assert.strictEqual(b.sockets.length,0);
    // Let the next snapshot expire during a genuine hold.
    b.advance(299550);draw();
    const t=target('hold-plus');fire(1,t);b.socket.data(packet());
    b.advance(180);assert.strictEqual(b.socket.frames[0].op,'jogG32');
    b.advance(100);draw();assert.strictEqual(peers.length,2);
    assert.strictEqual(b.socket.frames[1].op,'stopJogG32');
    fire(3,t);draw();assert.strictEqual(peers.length,2);
    b.socket.data({jogStopG32:Object.assign({},b.socket.frames[1],{result:'confirmed'})});
    draw();assert.strictEqual(peers.length,2);
    b.advance(1500);focus=false;draw();assert.strictEqual(peers.length,2);
    focus=true;visible=false;draw();assert.strictEqual(peers.length,2);
    visible=true;draw();assert.strictEqual(peers.length,3);
    reply(packet());draw();assert(target('hold-plus'));
    assert.strictEqual(b.sockets.length,1);assert.strictEqual(b.socket.frames.length,2);
    b.advance(300000);draw();assert.strictEqual(peers.length,4);
    peers[3].emit('error',Error('lost'));draw();assert(target('locked-plus'));
    b.advance(300001);draw();assert.strictEqual(peers.length,4);
    const retry=target('seat-status');
    assert(retry,'passive retry is available without leaving the seat page');
    fire(1,retry);fire(3,retry);draw();
    assert.strictEqual(peers.length,5);
    assert.strictEqual(b.sockets.length,1);
    const error=packet();error.state.seats.sampleError={driver:{SLV:true}};
    reply(error);draw();assert(target('locked-plus'));
    b.advance(300001);draw();assert.strictEqual(peers.length,5);
    d.onTab(1);const fault=packet();fault.state.seats.stopUnconfirmed=true;
    reply(fault);draw();assert(target('locked-plus'));
    b.advance(300001);draw();assert.strictEqual(peers.length,6);
    assert.strictEqual(b.sockets.length,1);
    console.log('Expiry, passive renewal, no replay, hold/STOP, focus, visibility, disconnect and faults OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
