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
    Object.assign(m.state.seats,{g32Guard:1,g32JogAck:1,stopUnconfirmed:false,g32ReadAxes:1,stationary:false});
    return m;
}
function reply(m){
    const peer=peers[peers.length-1];
    assert(!peer.closed);
    peer.emit('data',JSON.stringify(m)+'\n');assert(peer.closed);
}
function fire(phase,t){assert(t);d._touch(phase,t.x+t.w/2,t.y+t.h/2);}
async function run(){
    hu.start();await Promise.resolve();
    d.gpu={ready:true,native:true,touch:true,screen:{w:1920,h:720}};
    d.onTab(1);reply(packet());await Promise.resolve();draw();
    assert(target('hold-plus'));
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
    d.onTab(1);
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
