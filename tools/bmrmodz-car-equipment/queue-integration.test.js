'use strict';
// Run in an isolated temporary directory with TMPDIR=. (short Unix socket path).
const assert=require('assert'),path=require('path'),os=require('os');
const socket=process.env.G32_DIAG_SOCKET=path.join(os.tmpdir(),'g32-tools-'+process.pid+'.sock');
const arbiter=require('../iteriodev-comfort/arbiter').create({busy:()=>false});
const {Perception}=require('../bimmervision-recorder/files/perception');
const {QueuedLink}=require('./transport');
const client=require('../../kit/runtime/g32-queue');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run(){
  const server=arbiter.listen(socket);
  await new Promise((resolve,reject)=>server.once('listening',resolve).once('error',reject));
  const order=[];
  let finish;
  const link=new QueuedLink(()=>({
    ready:true,
    read(){order.push('VO');return new Promise(resolve=>{finish=resolve;});}
  }));
  const recorder=new Perception({mirrorOnly:true,nowUs:()=>0});
  recorder.blindSpot.start(()=>order.push('BDC'));
  try{
    await recorder.tickDiagnostics();
    assert.deepStrictEqual(order,['BDC']);
    const vo=link.read(0x10,0x3f06,3000);
    const lab=client.take({priority:'lab',wait:1500,ttl:5000}).then(lease=>{
      order.push('Lab');return lease;
    });
    await sleep(50);
    assert.deepStrictEqual(order,['BDC']);
    recorder.line('ev 0xf8a6 0x8001 0000000ef0f271010f0b40000562d3470000000e00000000');
    for(let i=0;i<100&&!finish;i++)await sleep(5);
    assert.deepStrictEqual(order,['BDC','VO']);
    finish([0x62,0x3f,0x06]);await vo;
    const lease=await lab;
    assert.deepStrictEqual(order,['BDC','VO','Lab']);
    recorder.horn.start(()=>order.push('horn'));
    const sample=recorder.tickDiagnostics();
    await recorder.stop();await sample;
    lease.release();
    await sleep(30);
    assert.deepStrictEqual(order,['BDC','VO','Lab']);
    assert.strictEqual(arbiter.active(),false);
    console.log('Comfort Unix queue: recorder BDC -> Car Equipment VO -> Lab, stopped recorder cannot send');
  }finally{
    link.close();await recorder.close();arbiter.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
