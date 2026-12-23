'use strict';
// Regression checks for the G32 head unit. Local doubles only.
const assert=require('assert');
const {tracker}=require('../tools/iteriodev-comfort/selector');
const {Mover}=require('../tools/iteriodev-comfort/seat');
const {fixture,tick}=require('../tools/iteriodev-comfort/test-standing');
const parking=require('../apps/g32_comfort/parking');
const backs=require('../apps/g32_comfort/rear-backrest');
const probe=require('../apps/g32_comfort/comfort-probe');
const {sample,Fake}=require('./comfort');
async function run(){
    let now=1000,ok=false;
    const clock=()=>now, service=tracker(v=>{ok=v;},clock),events={};
    const signals={loadConfig:()=>({fields:{DataPowerTrain2:{},statusGearboxDrive:{}}}),
        watch:async(i,id,h)=>{Object.assign(events,h);return {available:true};}};
    const guard=parking.monitor(signals,()=>{},clock,true);
    guard.start();await tick();
    const speed=v=>events.statusCarSpeed2({speedVehicleCentreOfGravity:v});
    const gear=v=>{
        const msg={statusGearSelectionDrive:v};
        service.take('DataPowerTrain2',msg,now);events.DataPowerTrain2(msg);
    };
    for(let i=0;i<5;i++){
        gear('P');speed(0);
        for(const ms of [400,400,205]){
            now+=ms;speed(0);service.reply();
            assert(ok);if(now>=2000)assert(guard.status().ready);
        }
    }
    speed(1);assert(!guard.status().ready);
    gear('R');assert(!ok&&!guard.status().ready);
    speed(0);gear(3);now+=1151;service.reply();assert(!ok&&!guard.status().ready);
    gear(3);speed(0);now+=801;assert.strictEqual(guard.status().speed,null);
    events.statusGearboxDrive({statusActualStageDrive:'D'});
    assert.strictEqual(guard.status().gear,false);guard.stop();
    const svc=fixture(),h=svc.h, replies=[],requests=[];
    const socket={write:s=>replies.push(JSON.parse(s))};
    const ask=()=>h.request(socket,{op:'readAxesG32'});
    ask();assert.strictEqual(replies.pop().axesRead,'stationary');
    h.speed('0000');h.selectGear('P '+svc.now());
    h.mover.read=async(key,quick)=>{assert(quick);requests.push(key);};
    ask();ask();await tick();
    assert.deepStrictEqual(requests,['driver','passenger']);
    assert.deepStrictEqual(replies.map(r=>r.axesRead),['busy','ok']);
    svc.advance(6000);h.speed('0000');h.selectGear('P '+svc.now());
    h.mover.read=async key=>{requests.push(key);h.speed('0001');};
    ask();await tick();assert.strictEqual(replies.pop().axesRead,'stationary');
    assert.strictEqual(requests.length,3);assert.deepStrictEqual(svc.commands,[]);
    const sock=new Fake(),sent=[];
    sock.write=s=>sent.push(JSON.parse(s));
    const client=probe.create(()=>{},()=>sock,clock),s=sample();
    s.state.seats.g32ReadAxes=1;s.state.seats.stationary=true;
    const line=()=>JSON.stringify(s)+'\n';
    client.start(true);sock.emit('data',line()+line());
    assert.strictEqual(client.snapshot().state,'reading');
    assert.deepStrictEqual(sent,[{op:'readAxesG32'}]);
    s.state.seats.pos.driver.KHV=32768;s.axesRead='ok';
    sock.emit('data',line());assert.strictEqual(client.snapshot().sides[0].drives.KHV,32768);
    for(const mode of [2,0,'short','timeout']){
        const ids=[];
        const m=new Mover({send:async(unit,sid,data)=>{
            assert.strictEqual(unit,109);assert.strictEqual(sid,34);ids.push(data[1]);
            if(data[1]===2)return [98,215,2,128,1,128,2,128,3,128,4,128,0,128,6,128,7,128,8];
            if(mode==='timeout')throw Error('timeout');
            return mode==='short'?[98,215,0]:[98,215,0,2,2,2,2,mode,2,2,2];
        }},()=>false);
        try{
            await m.probe('driver',true);
            assert.deepStrictEqual(ids,[2,0]);
            assert.strictEqual(m.pos.driver.KHV,mode===2?32768:undefined);
            assert.strictEqual(m.pos.driver.SLV,32769);assert(!m.sampleError.driver.SLV);
        }finally{clearInterval(m.idle);}
    }
    const links=[];
    const rear=backs.create({loadConfig:()=>({fields:{statusSeatAdjustmentDRR:{},statusSeatAdjustmentPSR:{}}}),
        watch:async(n,id,h)=>{links.push(h);return {available:true};}},clock);
    rear.start();await tick();
    const d='operationDRRAdjustmentBackrestAngleDRSR';
    links[0].statusSeatAdjustmentDRR({[d]:'LEHNENNEIGUNGSVERSTELLUNG_VOR'});
    links[0].statusSeatAdjustmentPSR({[d]:2});
    assert.deepStrictEqual(rear.view(),['Вперёд','Нет данных']);
    links[1].statusSeatAdjustmentDRR({[d]:2});
    assert.strictEqual(rear.view()[0],'Расхождение');
    now+=2500;assert.strictEqual(rear.view()[0],'Нет данных');
    rear.close();links[0].statusSeatAdjustmentDRR({[d]:1});
    assert.strictEqual(rear.view()[0],'Нет данных');
    console.log('ID7: 1 Hz selector, stale speed, neutral Hall counter, optional D700 failure, gated fresh reads, rear switch signals OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
