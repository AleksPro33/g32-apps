'use strict';
const assert=require('assert');
const {Perception}=require('./files/perception');
const mirror=require('./files/blind-spot').request;
const horn=require('./files/horn').request;
function frame(uds){
  const n=9+uds.length;
  const bytes=[0,0,0,n,0xf0,0xf2,0x71,1,15,11,0x40,0,uds.length].concat(uds,[0,n,0,0,0,0]);
  return 'ev 0xf8a6 0x8001 '+Buffer.from(bytes).toString('hex');
}
async function run(){
  let now=0,takes=0,releases=0,cancels=0,revoke,grant,deny;
  const writes=[],events=[];
  const queue={take(options){
    assert.strictEqual(options.priority,'recorder');
    assert.ok(options.wait<100&&options.ttl>2000);takes++;
    const ticket=new Promise((resolve,reject)=>{
      deny=reject;
      grant=()=>{
        let valid=true;
        resolve({valid:()=>valid,onRevoke(fn){revoke=()=>{valid=false;fn();};},
          release(){valid=false;releases++;}});
      };
    });
    ticket.cancel=()=>{cancels++;}; // explicit race with late grant
    return ticket;
  }};
  const p=new Perception({mirrorOnly:true,queue,nowMs:()=>now,nowUs:()=>now*1000,
    onEvent:e=>events.push(e)});
  const send=cmd=>writes.push(cmd);
  p.blindSpot.start(send);p.horn.start(send);
  let sample=p.tickDiagnostics();
  await p.tickDiagnostics();
  assert.strictEqual(takes,1);
  assert.deepStrictEqual(writes,[]);
  grant();await sample;
  assert.deepStrictEqual(writes,[mirror]);
  p.line(frame([0x7f,0x22,0x78]));
  p.line(frame([0x62,0xd2,0x97,1])); // wrong DID
  assert.strictEqual(releases,0);
  p.line(frame([0x62,0xd3,0x47,1,0]));
  assert.strictEqual(releases,1);
  now=100;sample=p.tickDiagnostics();grant();await sample;
  assert.deepStrictEqual(writes,[mirror,horn]);
  p.line(frame([0x62,0xd2,0x97,1]));
  assert.strictEqual(releases,2);
  assert.ok(events.some(e=>e.type==='horn'&&e.pressed));
  now=200;sample=p.tickDiagnostics();deny(Error('G32_QUEUE_BUSY'));await sample;
  now=300;await p.tickDiagnostics();
  assert.strictEqual(takes,3);assert.strictEqual(writes.length,2);
  now=700;sample=p.tickDiagnostics();grant();await sample;
  now=2700;await p.tickDiagnostics();
  assert.strictEqual(releases,3);
  assert.ok(events.some(e=>e.requiresTransportRestart));
  sample=p.tickDiagnostics();grant();await sample;
  revoke();p.line(frame([0x62,0xd2,0x97,0]));
  assert.strictEqual(releases,3);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.strictEqual(releases,4);
  assert.strictEqual(events.filter(e=>e.type==='horn').length,1);
  // A preemption is transient. No helper restart or video interruption.
  assert.strictEqual(p.horn.send,send);
  now=3300;await p.tickDiagnostics();assert.strictEqual(takes,5);
  now=7800;
  sample=p.tickDiagnostics();await p.stop();grant();await sample;
  assert.strictEqual(cancels,1);
  assert.strictEqual(releases,5);
  assert.deepStrictEqual(writes,[mirror,horn,mirror,horn]);
  console.log('Recorder queue: single-flight, response matching, contention, timeout, revoke and stop passed');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
