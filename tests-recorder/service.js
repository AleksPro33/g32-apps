'use strict';
// No camera, sockets, real identities, files in the car or network needed.
const assert=require('assert'), fs=require('fs'), path=require('path');
const base=path.resolve(__dirname,'../tools/bimmervision-recorder');
const spec=require(path.join(base,'component.json'));
const {Tailnet,describeNode}=require(path.join(base,'files/tailscale-access'));
const {Watchdog}=require(path.join(base,'files/camera-watchdog'));
const {Bootstrap}=require(path.join(base,'files/bootstrap'));
const sha=data=>require('crypto').createHash('sha256').update(data).digest('hex');
assert.strictEqual(spec.version,'0.2.132');
assert.strictEqual(require(path.join(base,'files/version.json')).version,spec.version);
assert.strictEqual(require('../apps/bimmervision/app.json').requires[spec.id],'0.2.131'); // bundled UI minimum
for (const item of spec.files) {
  const data=fs.readFileSync(path.join(base,item.from));
  assert.strictEqual(sha(data),item.sha256,item.from);
}
const running=online=>describeNode({BackendState:'Running',Self:{Online:online,DNSName:'car.mock.ts.net.'}});
async function verify(){
  assert.strictEqual(running(true).state,'online');
  assert.strictEqual(running(false).state,'offline');
  assert.strictEqual(running(undefined).state,'unknown');
  assert.strictEqual(describeNode(null).state,'unavailable');
  assert.strictEqual(describeNode({BackendState:'NeedsLogin'}).state,'NeedsLogin');
  assert.strictEqual(describeNode({BackendState:'Running',Self:{DNSName:'bad'}}).host,'');
  let ms=1000, result=running(false), connected=false;
  const lib={};
  const net=new Tailnet({now:()=>ms,findHost:()=>result});
  net.setting=()=>1;
  net.start=async function(library){
    this.server={close:done=>done()};
    this.listener={library,session:{handle:'test'},viewerTraffic:()=>null,viewerConnected:()=>connected};
  };
  await net.update(lib,'');
  assert.strictEqual(net.info().listening,true);
  assert.strictEqual(net.info().node,'offline');
  assert.strictEqual(net.info().browserConnected,false);
  result=running(true);ms+=15000;await net.update(lib,'');
  assert.strictEqual(net.info().node,'online');
  net.approved=()=>true;
  assert(net.info().paired&&!net.info().browserConnected);
  connected=true;assert(net.info().browserConnected);
  ms+=19000;assert.strictEqual(net.info().node,'unknown');
  result={state:'timeout'};await net.update(lib,'');
  assert.strictEqual(net.info().node,'timeout');
  assert(!net.info().listening&&!net.info().browserConnected);
  await net.update(null,'');assert.strictEqual(net.info().node,'unknown');
  let resolve;
  result=new Promise(r=>{resolve=r;});
  const unfinished=net.update(lib,'');
  await Promise.resolve();
  await net.close();
  resolve(running(true));await unfinished;
  assert(!net.info().listening && !net.info().url);

  const watchdog=new Watchdog();
  let stamp=1000000;
  watchdog.start(stamp);
  assert.strictEqual(watchdog.tick(stamp+13000000,{},null,null),true);
  assert.strictEqual(watchdog.status(stamp+13000000,{}).restarts,1);
  assert.strictEqual(watchdog.tick(stamp+14000000,{},null,null),false);
  stamp+=15000000;
  const mosaic={current:'323207',observedAtUs:stamp};
  watchdog.tick(stamp,mosaic,null,null);
  assert.strictEqual(watchdog.status(stamp,mosaic).mode,'mosaic');

  const phases=[];
  const manager=new Bootstrap({
    findApp:()=>({uid:42}),platform(){},prepare(){},ensureTLS(){},
    publish:(_,state)=>phases.push(state),readHardware:()=>null,
    legacyEnrollment:()=>null,retireLegacy(){},probe:()=>({streams:['mosaic']}),
    saveHardware:h=>{assert.strictEqual(h.streams.length,1);},
    start:()=>({stop(){}})
  });
  await manager.tick();await manager.stop();
  assert.deepStrictEqual(phases,['Preparing recorder','Checking camera streams','Ready']);
  console.log('Recorder '+spec.version+': '+spec.files.length+' SHA-256 files, local listener, browser, delayed reply, camera watchdog and boot OK');
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
