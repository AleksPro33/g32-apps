'use strict';
const assert=require('assert'), net=require('net'), EventEmitter=require('events');
const {create,AXES}=require('../apps/g32_comfort/comfort-probe');
const path='/private/tmp/g32-comfort-test-'+process.pid+'.sock';
function sample(){
    return {state:{parked:true,seats:{
        job:null,moving:null,failed:null,found:{driver:'ok',passenger:'ok'},
        axes:{driver:['SHV','SLV','LNV','KHV','SNV','STV'],passenger:['SHV','SLV']},
        pos:{driver:{SHV:34021,SLV:25207,LNV:39159,KHV:30012,SNV:26881,STV:32768},passenger:{}},
        hall:{driver:true,passenger:false},memories:{driver:['ignore']}},
        ambient:{settings:'ignore'}}};
}
class Fake extends EventEmitter{
    setEncoding(e){assert.strictEqual(e,'utf8');}
    destroy(){this.gone=true;}
    write(){throw Error('Unexpected client payload');}
}
function verify(){
    let now=1000, sock, count=0, events=0;
    const client=create(()=>events++,p=>{
        assert.strictEqual(p,'/run/iteriodev-comfort/ctl.sock');
        count++;return sock=new Fake();
    },()=>now);
    assert.strictEqual(client.snapshot().state,'idle');
    assert.strictEqual(count,0);
    function reply(data){
        now+=21000;
        const before=events;
        assert(client.start());
        assert(!client.start());
        assert.strictEqual(client.snapshot().state,'reading');
        const line=typeof data==='string'?data:JSON.stringify(data);
        sock.emit('data',line.slice(0,7));
        assert(!sock.gone);
        sock.emit('data',line.slice(7)+'\n{}\n');
        assert(sock.gone);sock.emit('close');
        assert.strictEqual(before+1,events);
        assert(!client.start());
        return client.snapshot();
    }
    const a=reply(sample());
    assert.strictEqual(a.state,'snapshot');
    assert.strictEqual(a.sides[0].drives.STV,32768);
    assert.strictEqual(a.sides[1].drives.SLV,null);
    assert.strictEqual(a.sides[1].drives.LNV,undefined);
    assert(!JSON.stringify(a).includes('ignore'));
    now+=299999;assert.strictEqual(client.snapshot().age,299);
    now++;assert.strictEqual(client.snapshot().state,'expired');
    assert(!client.snapshot().sides);
    assert.strictEqual(a.support,'basic');
    reply(sample());now--;
    assert.strictEqual(client.snapshot().state,'expired');
    assert.strictEqual(client.snapshot().renewable,false);
    for(const [empty,result] of [[true,'empty'],[false,'occupied'],[null,'unknown'],[1,'unknown']]){
        const v=sample();
        Object.assign(v.state.seats,{g32Guard:1,seatMemory:true,stationary:true,stopUnconfirmed:false});
        assert.strictEqual(reply(v).support,'memory');
        Object.assign(v.state.seats,{g32Exit:1,g32Room:1,passengerEmpty:empty});
        assert.strictEqual(reply(v).support,result);
        v.state.seats.occupancySchema=false;
        assert.strictEqual(reply(v).support,'schema');
    }
    for(const text of ['?','{}','null','x'.repeat(65537),'{"state":{"seats":[]}}']){
        assert.strictEqual(reply(text).state,'invalid');
    }
    for(const [flag,state] of [[null,'waiting'],['no motors','empty'],['no answer','silent'],['refusal','error']]){
        const v=sample();v.state.seats.found.driver=flag;
        const sides=reply(v).sides;
        assert.deepStrictEqual(sides[0],{state});assert.strictEqual(sides[1].state,'ok');
    }
    for(const change of [s=>s.axes.driver.push('SLV'),s=>s.axes.driver.push('XYZ'),
        s=>s.pos.driver.SLV=0,s=>s.pos.driver.SLV='12345',s=>s.hall.driver=false,
        s=>delete s.found.driver,s=>delete s.pos.driver,s=>s.axes.driver=null]){
        const v=sample();change(v.state.seats);
        const result=reply(v);
        assert.strictEqual(result.sides[0].state,'invalid');assert.strictEqual(result.sides[1].state,'ok');
    }
    for(const change of [s=>s.moving={seat:'driver'},s=>s.job='back']){
        const v=sample();change(v.state.seats);assert.strictEqual(reply(v).state,'busy');
    }
    const driving=sample();driving.state.parked=false;assert.strictEqual(reply(driving).state,"snapshot");
    for(const parked of [undefined,null,1]){
        const v=sample();v.state.parked=parked;assert.strictEqual(reply(v).state,'invalid');
    }
    const all=sample();all.state.seats.axes.passenger=AXES;
    assert.deepStrictEqual(Object.keys(reply(all).sides[1].drives),AXES);
    for(const [code,status] of [['EACCES','denied'],['ENOENT','offline'],['ECONNREFUSED','offline'],['EPIPE','lost']]){
        now+=21000;client.start();sock.emit('error',{code});
        assert(sock.gone);assert.strictEqual(client.snapshot().state,status);
    }
    now+=21000;client.start();const late=sock;
    client.clear();assert(late.gone);
    now+=21000;client.start();
    late.emit('data',JSON.stringify(sample())+'\n');
    assert.strictEqual(client.snapshot().state,'reading');
    sock.emit('end');assert.strictEqual(client.snapshot().state,'lost');
    assert(!client.snapshot().sides);
    const broken=create(()=>{},()=>{throw Object.assign(Error(),{code:'EPERM'});});
    broken.start();assert.strictEqual(broken.snapshot().state,'denied');
    console.log('Comfort: '+count+' simulated connections, split frames, independent sides, expiry, cancellation and errors OK');
}
async function ipc(){
    let accepted=0,bytes=0;
    const server=net.createServer(c=>{
        accepted++;
        c.on('data',b=>bytes+=b.length);
        if(accepted===1){
            const data=Buffer.from(JSON.stringify(sample())+'\n');
            c.write(data.slice(0,11));
            setTimeout(()=>c.write(data.slice(11)),20);
        }
    });
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(path,ok);});
    try{
        async function read(){
            return new Promise(resolve=>{
                const client=create(()=>resolve(client.snapshot()),()=>net.createConnection(path));
                client.start();
            });
        }
        const a=await read();assert.strictEqual(a.state,'snapshot');
        assert.strictEqual((await read()).state,'timeout');
    } finally {await new Promise(ok=>server.close(ok));}
    assert.strictEqual(accepted,2);assert.strictEqual(bytes,0);
    console.log('Local Unix socket: successful snapshot and hard timeout, 0 bytes from client');
}
module.exports={sample,Fake};
if(require.main===module){
    verify();ipc().catch(e=>{console.error(e);process.exitCode=1;});
}
