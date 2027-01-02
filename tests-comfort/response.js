'use strict';
// Staged app, virtual client clock, in-memory Comfort server and actual Mover.
// Neither side connects to a vehicle or opens a socket.
const assert=require('assert'),EE=require('events');
const {bench,payload}=require('./drive');
const {fixture,tick}=require('../tools/iteriodev-comfort/test-standing');
const {Mover,stop}=require('../tools/iteriodev-comfort/seat');
function armed(){
    const m=payload();
    Object.assign(m.state.seats,{g32Guard:1,g32JogAck:1,stopUnconfirmed:false});
    return m;
}
function client(){
    for(const i of [0,1])for(const axis of bench().driver.AXES)for(const d of [-1,1]){
        const b=bench(),c=b.control,m=armed();
        assert(c.press(i,axis,d));
        const s=b.socket;
        s.data(m);b.advance(179);assert(!s.frames.length);b.advance(1);
        const q=s.frames[0];assert.strictEqual(q.op,'jogG32');
        m.state.seats.moving={seat:q.seat,axis,phase:'accepted'};
        b.advance(100);s.data(m);b.advance(200);assert.deepStrictEqual(s.frames[1],q);
        c.release();assert.deepStrictEqual(s.frames[2],Object.assign({},q,{op:'stopJogG32'}));
        m.state.seats.moving=null;s.data(m);b.advance(80);
        assert(c.status().stopping);assert(!c.press(i,axis,-d));
        const line=JSON.stringify({jogStopG32:Object.assign({},q,{result:'confirmed'})});
        s.emit('data',line.slice(0,20));assert(c.status().stopping);
        s.emit('data',line.slice(20)+'\n'+line+'\n');
        assert(!c.status().cooldown);assert.strictEqual(b.sockets.length,1);
        assert(c.press(i,axis,-d));b.socket.data(m);b.advance(180);
        assert.strictEqual(b.socket.frames[0].id,q.id+1);
        assert.strictEqual(b.socket.frames[0].dir,-d);
        c.release();s.emit('data',line+'\n');assert(c.status().stopping);
    }
    for(const cause of ['legacy','cancel','rest','uncertain','lost','missing','malformed','seat','axis','dir','id']){
        const b=bench(),c=b.control,m=armed();
        if(cause==='legacy')delete m.state.seats.g32JogAck;
        assert(c.press(0,'SLV',1));const s=b.socket;s.data(m);b.advance(180);
        if(cause==='cancel')c.cancel();else c.release();
        const ack=Object.assign({},s.frames[1],{result:'confirmed'});
        if(cause==='legacy')assert.strictEqual(ack.op,'stop');
        else if(cause==='lost')s.destroy();
        else if(cause==='malformed')s.emit('data','?\n');
        else if(cause!=='missing'){
            if(['seat','axis','dir','id'].includes(cause))ack[cause]={seat:'passenger',axis:'SHV',dir:-1,id:2}[cause];
            if(['rest','uncertain'].includes(cause))ack.result=cause;
            s.data({jogStopG32:ack});
        }
        b.advance(1499);assert(!c.press(0,'SLV',1));b.advance(1);
        assert.strictEqual(c.press(0,'SLV',1),['legacy','cancel','rest'].includes(cause),cause);
    }
}
function silence(){
    for(const mode of ['confirmed','rest','uncertain','missing','late','lost','malformed','seat','axis','dir','id','fault','sensor','foreign']){
        const b=bench(),c=b.control,m=armed();
        assert(c.press(0,'SLV',1));
        const s=b.socket;s.data(m);b.advance(180);
        m.state.seats.moving={seat:'driver',axis:'SLV',phase:'accepted'};
        s.data(m);b.advance(400);assert(c.status().stopping);
        assert.strictEqual(s.frames[1].op,'stopJogG32');
        c.release();
        const ack=Object.assign({},s.frames[1],{result:'confirmed'});
        if(['seat','axis','dir','id'].includes(mode))ack[mode]={seat:'passenger',axis:'SHV',dir:-1,id:2}[mode];
        if(mode==='rest'||mode==='uncertain')ack.result=mode;
        if(mode==='lost')s.destroy();
        if(mode==='late')b.advance(1500);
        if(mode==='malformed')s.emit('data','?\n');
        if(mode==='fault'){m.state.seats.stopUnconfirmed=true;s.data(m);}
        if(mode==='sensor'){m.state.seats.sampleError={driver:{SLV:true}};s.data(m);}
        if(mode==='foreign'){m.state.seats.moving.axis='SHV';s.data(m);}
        if(mode!=='missing')s.data({jogStopG32:ack});
        const clean={state:'snapshot',scopedIdle:true,sides:[{state:'ok',drives:{SLV:34000},samples:{SLV:{at:Date.now(),error:false}}}]};
        b.advance(1499);assert(!c.verifyIdle(clean));assert(!c.press(1,'SHV',1));
        b.advance(1);assert(c.status().blocked);
        for(const patch of [{state:'reading'},{state:'busy'},{scopedIdle:false},{inhibit:'returning'},{inhibit:'fault'},
            {sides:[{state:'ok',drives:{SLV:34000},samples:{SLV:{error:true}}}]}]){
            assert(!c.verifyIdle(Object.assign({},clean,patch)));
        }
        assert.strictEqual(c.verifyIdle(clean),mode==='confirmed',mode);
        assert.strictEqual(c.press(0,'SLV',-1),mode==='confirmed',mode);
        assert.strictEqual(s.frames.length,2);
    }
}
function refusalClient(){
    for(const mode of ['good','release','otherSeat','unknown','unconfirmed','invalid','wrongId','wrongAxis','wrongDir',
        'legacy','lost','missing','late','stale','future','noStamp','wrongResult','rest','aborted']){
        const b=bench(),c=b.control,m=armed(),seats=m.state.seats;
        if(mode!=='legacy')seats.g32Refusal=1;
        assert(c.press(0,'LBV',-1));
        const s=b.socket;s.data(m);b.advance(180);
        const q=s.frames[0];assert.strictEqual(q.refusal,mode==='legacy'?undefined:1);
        if(mode==='release')c.release();
        seats.moving={seat:'driver',axis:'LBV',phase:'stopping'};
        seats.failed={seat:'driver',axis:'LBV',dir:-1,moveNrc:0x22};
        if(mode==='otherSeat')seats.failed.seat='passenger';
        if(mode==='unknown')delete seats.failed.moveNrc;
        if(mode==='unconfirmed')seats.stopUnconfirmed=true;
        s.data(m);assert.strictEqual(s.frames[1].op,'stopJogG32');
        c.release();assert(!c.press(1,'LBV',-1));
        const ack=Object.assign({},q,{result:'refusedStopped',sampleAt:Date.now()});
        if(mode==='wrongId')ack.id++;
        if(mode==='wrongAxis')ack.axis='SHV';
        if(mode==='wrongDir')ack.dir=1;
        if(mode==='noStamp')delete ack.sampleAt;
        if(mode==='stale')ack.sampleAt-=60000;
        if(mode==='future')ack.sampleAt+=60000;
        if(mode==='invalid')s.emit('data','?\n');
        if(mode==='wrongResult')ack.result='confirmed';
        if(mode==='rest')ack.result='rest';
        if(mode==='lost')s.destroy();
        if(mode==='late')b.advance(1500);
        if(mode==='aborted')ack.result='uncertain';
        if(mode!=='missing')s.data({jogStopG32:ack});
        const clean={state:'snapshot',scopedIdle:true,sides:[{state:'ok',drives:{LBV:32800},samples:{LBV:{at:Date.now(),error:false}}}]};
        b.advance(1499);assert(!c.verifyIdle(clean));
        b.advance(1);
        assert(!c.verifyIdle(Object.assign({},clean,{inhibit:'fault'})));
        assert(!c.verifyIdle(Object.assign({},clean,{sides:[{state:'ok',drives:{LBV:32800},samples:{LBV:{at:1}}}]})));
        const good=mode==='good'||mode==='release';
        assert.strictEqual(c.verifyIdle(clean),good,mode);
        assert(!c.press(0,'LBV',-1));
        assert.strictEqual(c.press(1,'LBV',-1),good,mode);
        assert.strictEqual(s.frames.length,2);
    }
}
// Real manualJog and Mover. Inject only diagnostic replies and the socket.
async function refusal(mode){
    const f=fixture(),m=f.h.mover,stops=[],replies=[];
    let rejectMove,finishRead,moves=0;
    const err=sid=>Object.assign(Error('NRC 22'),{code:0x22,sid,gateway:mode==='gateway'});
    const uds={send(unit,sid,data){
        if(sid===0x10)return mode==='session'?Promise.reject(err(sid)):Promise.resolve();
        if(sid===0x22){
            if(mode==='read'&&!stops.length)return Promise.reject(err(sid));
            if(stops.length)return new Promise((ok,no)=>{finishRead=()=>mode==='badRead'?no(err(sid)):ok([0x62,0xd7,2,128,20]);});
            return Promise.resolve([0x62,0xd7,2,128,10]);
        }
        assert.strictEqual(sid,0x2e);
        if(data[3]===0){
            assert.deepStrictEqual(data,stop('SLV'));
            return new Promise((ok,no)=>stops.push(good=>good?ok():no(Error('no reply'))));
        }
        moves++;
        if(mode==='read'||(mode==='renewal'&&moves===1))return Promise.resolve();
        return new Promise((ok,no)=>{rejectMove=()=>no(err(sid));});
    }};
    Object.setPrototypeOf(m,Mover.prototype);
    Object.assign(m,new Mover(uds,()=>true,null,m.changed));clearInterval(m.idle);
    f.h.speed('0200');
    m.hall=()=>true;m.axes=()=>['SLV'];m.found.driver='ok';m.pos.driver.SLV=33000;
    m.nap=async()=>{};
    const c=new EE();c.setEncoding=()=>{};
    c.write=line=>{const p=JSON.parse(line);if(p.jogStopG32)replies.push(p.jogStopG32);};
    f.connect(c);
    const send=q=>c.emit('data',JSON.stringify(q)+'\n');
    const q={op:'jogG32',id:7,seat:'driver',axis:'SLV',dir:-1,refusal:1};
    if(mode==='legacy')delete q.refusal;
    const end=Object.assign({},q,{op:'stopJogG32'});
    const now=Date.now;
    let wall=now();
    try{
        if(mode==='renewal')Date.now=()=>wall;
        send(q);const motion=m.motion;
        if(mode==='renewal'){
            // Advance past the renewal boundary after the first MOVE.
            await tick();
            wall+=510;
        }
        await tick();
        if(mode==='early'||mode==='renewal')send(end);
        if(rejectMove)rejectMove();
        await tick();
        if(mode!=='early'&&mode!=='renewal')send(end);
        await tick();
        if(mode!=='session'){
            assert.strictEqual(stops.length,1,mode);assert(!replies.length);
            stops[0](mode!=='oneStop'&&mode!=='noStop');await tick();
            assert.strictEqual(stops.length,2);assert(!replies.length);
            stops[1](mode!=='noStop');await tick();
            if(mode==='drop')c.emit('close');
            if(mode==='busy')m.next={};
            if(mode==='foreign')m.failed={seat:'passenger',axis:'SLV'};
            if(['normal','early','renewal','badRead'].includes(mode))assert(!replies.length,mode);
            assert(finishRead,mode);finishRead();await tick();
        }
        if(mode==='drop'){assert(!replies.length);return;}
        assert.strictEqual(replies.length,1,mode);
        const good=['normal','early','renewal'].includes(mode);
        assert.strictEqual(replies[0].result,good?'refusedStopped':'uncertain',mode);
        if(good){
            assert.strictEqual(motion.faultContext,'speed=moving parked=false');
            assert.strictEqual(replies[0].sampleAt,m.sampleAt.driver.SLV);
            assert.strictEqual(m.failed.isolated,true);
            assert.strictEqual(moves,mode==='renewal'?2:1);
            const other=new EE();other.setEncoding=()=>{};other.write=()=>{};f.connect(other);
            other.emit('data',JSON.stringify(q)+'\n');assert(!m.motion);
            other.emit('data',JSON.stringify(Object.assign({},q,{dir:1}))+'\n');
            assert(m.motion&&m.motion.dir===1);
            other.emit('close');await tick();
        }else assert(!m.failed||!m.failed.isolated);
    }finally{Date.now=now;clearTimeout(m.failTimer);clearInterval(m.idle);}
}
async function service(mode){
    const f=fixture(),m=f.h.mover,stops=[],writes=[];
    let read;
    const uds={send(unit,sid,data){
        assert.strictEqual(sid,0x2e);assert.deepStrictEqual(data,stop('SLV'));
        return new Promise((ok,no)=>stops.push(success=>success?ok():no(Error('no reply'))));
    }};
    Object.setPrototypeOf(m,Mover.prototype);
    Object.assign(m,new Mover(uds,()=>true));clearInterval(m.idle);
    m.session=async()=>{};m.write=async()=>{writes.push(1);};
    m.hall=()=>true;m.axes=()=>['SLV'];m.found.driver='ok';m.pos.driver.SLV=33000;
    m.read=(seat,final)=>final?Promise.resolve({SLV:33000}):new Promise(ok=>{read=()=>ok({SLV:33000});});
    const peer=()=>{
        const c=new EE();c.replies=[];c.setEncoding=()=>{};
        c.write=line=>{const p=JSON.parse(line);if(p.jogStopG32)c.replies.push(p.jogStopG32);};
        c.send=q=>c.emit('data',JSON.stringify(q)+'\n');f.connect(c);return c;
    };
    const a=peer(),b=peer(),q={op:'jogG32',id:1,seat:'driver',axis:'SLV',dir:1};
    const end=Object.assign({},q,{op:'stopJogG32'});
    a.send(q);await tick();assert(m.motion.accepted);a.send(q);
    b.send(q);b.send(end);a.send(Object.assign({},end,{dir:-1}));
    assert(!m.motion.why);assert.strictEqual(writes.length,1);
    if(mode==='drop')a.emit('close');else a.send(end);
    assert.strictEqual(m.motion.why,'stopped');assert(!a.replies.length);
    read();await tick();assert.strictEqual(stops.length,1); // no extra 250 ms nap
    a.send(end);a.send(q);assert(!a.replies.length);
    stops[0](mode==='confirmed'||mode==='drop');await tick();
    assert.strictEqual(stops.length,2);assert(!a.replies.length);
    stops[1](mode!=='uncertain');await tick();
    assert(!m.busy&&!m.motion);assert.strictEqual(m.stopUnconfirmed,mode==='uncertain');
    assert.deepStrictEqual(a.replies,mode==='drop'?[]:[{id:1,seat:'driver',axis:'SLV',dir:1,result:mode}]);
    if(mode==='drop')return;
    a.send(q);assert(!m.motion);
    b.send(q);await tick();
    if(mode==='uncertain'){assert(!m.motion);return;}
    a.emit('close');assert(!m.motion.why);b.emit('end');read();await tick();
    stops[2](true);await tick();stops[3](true);await tick();assert(!m.motion);
}
// G32, 02 Jan: UP at 242 ms, extended session only 2792 ms after UP.
async function delayedSession(mode){
    const b=bench(),ctrl=b.control,f=fixture(),m=f.h.mover,io=[],replies=[];
    let wake;
    Object.setPrototypeOf(m,Mover.prototype);
    Object.assign(m,new Mover({send(unit,sid){
        io.push(sid);assert.strictEqual(sid,0x10);
        return new Promise(ok=>{wake=ok;});
    }},()=>true,null,m.changed));
    clearInterval(m.idle);
    m.hall=()=>true;m.axes=()=>['SLV'];m.found.driver='ok';m.pos.driver.SLV=33000;
    const p=new EE();p.setEncoding=()=>{};
    p.write=line=>{const a=JSON.parse(line).jogStopG32;if(a)replies.push(a);};
    f.connect(p);
    assert(ctrl.press(0,'SLV',1));
    const s=b.socket,packet=armed(),seats=packet.state.seats;
    const send=i=>p.emit('data',JSON.stringify(s.frames[i])+'\n');
    s.data(packet);b.advance(180);send(0);await tick();
    b.advance(62);ctrl.release();send(1);
    if(mode==='accepted'){
        seats.moving={seat:'driver',axis:'SLV',phase:'accepted'};s.data(packet);
    }
    b.advance(1503);assert(!ctrl.press(0,'SLV',1));
    if(mode==='ok')assert(!s.destroyed,'preserve the addressed reply after 1500 ms');
    b.advance(mode==='expired'?5000:1289);
    if(mode==='lost')s.destroy();
    wake();await tick();
    assert.deepStrictEqual(io,[0x10]);assert(!m.motion&&!m.busy);
    assert.strictEqual(replies.length,1);
    const ack=replies[0];assert.strictEqual(ack.notStarted,true);
    assert.strictEqual(ack.result,'rest');
    if(mode==='old')delete ack.notStarted;
    if(mode==='wrong')ack.id++;
    if(mode==='uncertain')ack.result='uncertain';
    if(mode==='confirmed')ack.result='confirmed';
    if(mode==='untyped')ack.notStarted=1;
    s.data({jogStopG32:ack});
    assert.strictEqual(s.frames.length,2);
    assert.strictEqual(b.sockets.length,1);
    assert.strictEqual(ctrl.status().blocked,mode!=='ok',mode);
    assert.strictEqual(ctrl.press(0,'SLV',-1),mode==='ok',mode);
}
async function climate(){
    const path=require('path'),stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
    const session=require(path.join(stage,'source/javascript/live-session'));
    let reads=0,updates=0,epoch=1,allowed=true,fail=false,deliver;
    const row={seq:1,age:0,data:{raw:'zero',level:0,known:true}};
    const proxy={setValue:()=>new Promise(ok=>{deliver=ok;})};
    const monitor={snapshot:()=>({online:true,epoch,rows:[row,{},{},{},{},{}],rear:[{},{}]}),
        climateProxy:()=>proxy};
    const signals={loadConfig:()=>({fields:{seatHeatingLamination:{setter:allowed}}}),
        set:(p,k,v,t)=>p.setValue(k,v,t)};
    const live=session.create(signals,monitor,()=>true,()=>updates++,null,done=>{
        reads++;done(fail?'error':'ok',{0:true});
    });
    const tab=i=>{live.close();live.open(i);return live.view(monitor.snapshot());};
    assert(tab(0).allowed.includes(0));tab(2);allowed=false;
    assert(!tab(0).allowed.length);assert.strictEqual(reads,1);
    allowed=true;epoch++;assert(tab(0).allowed.includes(0));assert.strictEqual(reads,2);
    live.request(0,2);const before=updates;deliver(false);await tick();
    assert(updates>before);assert.strictEqual(live.view(monitor.snapshot()).result,'Запрос отклонён');
    fail=true;epoch++;assert(!tab(0).allowed.length);fail=false;
    assert(tab(0).allowed.includes(0));assert.strictEqual(reads,4);
}
(async()=>{
    for(const mode of ['ok','accepted','expired','lost','old','wrong','uncertain','confirmed','untyped'])await delayedSession(mode);
    console.log('242 ms touch, 2792 ms after release, no motor write and 8 negative cases OK');
    client();
    silence();
    refusalClient();
    console.log('19 NRC 22 client cases OK');
    for(const mode of ['normal','early','renewal','oneStop','noStop','badRead','session','read','gateway','foreign','drop','busy','legacy'])await refusal(mode);
    console.log('13 NRC 22 service cases OK');
    for(const mode of ['confirmed','rest','uncertain','drop'])await service(mode);
    await climate();
    console.log('32 scoped reversals, 11 fallback and failure cases, 14 timeout cases, real STOP sequencing, disconnect, schema cache and redraw OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
