'use strict';
const assert=require('assert'),EventEmitter=require('events'),cp=require('child_process');
const {deferredLink}=require('./service');
const {Equipment}=require('./equipment');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
let helper;
function spawnMock(){
  helper=new EventEmitter();
  helper.stdin=new EventEmitter();
  helper.stdout=new EventEmitter();
  helper.stdout.setEncoding=()=>{};
  helper.commands=[];
  helper.stdin.writable=true;
  helper.stdin.write=cmd=>helper.commands.push(cmd.trim());
  helper.kill=()=>{helper.killed=true;};
  return helper;
}
const original=cp.spawn;
cp.spawn=spawnMock;
const {HmiLink,REQUEST,SUB}=require('./transport');
cp.spawn=original;
function emit(line){helper.stdout.emit('data',line+'\n');}
function frame(uds){
  const payload=[0,0,0,9+uds.length,0xf0,0xf2,0x71,1,15,11,0x10,0,uds.length].concat(uds);
  emit('ev 0xf8a6 0x8001 '+Buffer.from(payload).toString('hex'));
}
async function run(){
  let grant,deny,revoke,releases=0,cancels=0,takes=0;
  const queue={take(options){
    assert.strictEqual(options.priority,'normal');takes++;
    const ticket=new Promise((resolve,reject)=>{
      deny=reject;
      grant=()=>{
        let valid=true;
        resolve({valid:()=>valid,onRevoke(fn){revoke=()=>{valid=false;fn();};},
          release(){valid=false;releases++;}});
      };
    });
    ticket.cancel=()=>{cancels++;deny(new Error('G32_QUEUE_CANCELLED'));};
    return ticket;
  }};
  const link=deferredLink(()=>new HmiLink('fake',queue));
  const init=link.init();
  assert.deepStrictEqual(helper.commands,[SUB]);
  emit('ok');await init;
  const equipment=new Equipment(link,{cacheFile:null});
  const first=equipment.refresh(),other=equipment.refresh();
  assert.strictEqual(takes,1);
  assert.strictEqual(equipment.check(['610']).results['610'],'waiting');
  assert.deepStrictEqual(helper.commands,[SUB]);
  deny(new Error('G32_QUEUE_BUSY'));
  assert.strictEqual((await first).fresh,false);
  assert.strictEqual((await other).error,'G32_QUEUE_BUSY');
  const read=()=>link.read(0x10,0x3f06,3000);
  let sample=read();
  grant();await turn();
  assert.deepStrictEqual(helper.commands,[SUB,REQUEST]);
  frame([0x7f,0x22,0x78]);await turn();
  assert.strictEqual(releases,0);
  frame([0x62,0x3f,0x06]);await turn();
  assert.strictEqual(releases,0); // response before hmictl ACK
  emit('ok');
  assert.deepStrictEqual(await sample,[0x62,0x3f,0x06]);
  assert.strictEqual(releases,1);
  sample=read();
  grant();await turn();
  revoke();
  await turn();
  assert.strictEqual(releases,1);
  const error=await sample.then(()=>null,e=>e.message);
  assert.strictEqual(error,'G32_QUEUE_REVOKED');
  assert.strictEqual(helper.killed,true);
  assert.strictEqual(releases,2);
  const retry=link.init();emit('ok');await retry;
  sample=read();link.close();
  assert.strictEqual(await sample.then(()=>null,e=>e.message),'G32_QUEUE_CANCELLED');
  assert.deepStrictEqual(helper.commands,[SUB]);
  assert.strictEqual(cancels,1);
  console.log('Car Equipment queue: cache-only checks, single-flight, busy, pending, ACK, revoke and stop passed');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
