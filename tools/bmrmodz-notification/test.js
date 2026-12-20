'use strict';
const assert=require('assert'),fs=require('fs'),net=require('net'),os=require('os'),path=require('path');
const {serve,WIDTH,HEIGHT}=require('./service');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmr-notification-'));
const ctl=path.join(dir,'ctl.sock'),renderer=path.join(dir,'render.sock'),packets=[];
const hello={ev:'hello',proto:1,backend:'id7',targets:'map:1088x480,panel:1920x720,hud:800x480'};
const idle={ev:'target',target:'panel',state:'idle',holder:'none',rendering:'none'};
const shown={ev:'target',target:'panel',state:'shown',holder:'us',rendering:'verified'};
const ready={ev:'layer',ref:1,state:'shown'};
const control={ev:'error',ref:1,op:'layer',reason:'test failure'};
function packet(value){
  const body=Buffer.from(JSON.stringify(value)),header=Buffer.alloc(5);
  header.writeUInt32LE(1+body.length,0);header[4]=0x4a;
  return Buffer.concat([header,body]);
}
let mode='ok',tool;
const fake=net.createServer(c=>{
  const scenario=mode;
  c.on('error',()=>{});
  let answered=false;
  let bytes=Buffer.alloc(0);
  c.on('data',part=>{
    bytes=Buffer.concat([bytes,part]);
    while(bytes.length>=5){
      const length=bytes.readUInt32LE(0)+4;if(bytes.length<length)break;
      const p=bytes.slice(0,length);
      packets.push({type:p[4],value:p[4]===0x4a?JSON.parse(p.slice(5).toString('utf8')):null});
      const request=packets[packets.length-1].value;
      if(request&&request.op==='hello'){
        if(scenario==='bad')c.write(Buffer.alloc(4));
        else if(scenario==='timeout'){ /* deliberately silent */ }
        else if(scenario==='drop')c.destroy();
        else if(scenario==='wrong')c.write(packet(Object.assign({},hello,{backend:'id8'})));
        else if(scenario==='stock')c.write(Buffer.concat([packet(hello),packet(Object.assign({},idle,{holder:'stock'}))]));
        else {
          const bytes=Buffer.concat([packet(hello),packet(idle)]);
          c.write(bytes.slice(0,2));setImmediate(()=>c.write(bytes.slice(2)));
        }
      }
      if(p[4]===0x46&&!answered){
        answered=true;
        const events=[{ev:'layer',ref:1,state:'stalled'},shown,ready];
        if(scenario==='error')events.push(control);
        if(scenario==='suspended')events[2]=Object.assign({},ready,{state:'suspended'});
        if(scenario==='onlyLayer')events.splice(1,1);
        if(scenario==='onlyPanel')events.pop();
        if(scenario==='unverified')events[1]=Object.assign({},shown,{rendering:'unobservable'});
        if(scenario==='hud')events[1]=Object.assign({},shown,{target:'hud'});
        if(scenario==='foreign')events[1]=Object.assign({},shown,{holder:'foreign'});
        c.write(Buffer.concat(events.map(packet)));
        if(scenario==='lost')setTimeout(()=>c.write(packet(Object.assign({},shown,{state:'parked',holder:'stock'}))),45);
      }
      bytes=bytes.slice(length);
    }
  });
});
function request(payload){return new Promise((resolve,reject)=>{
  const c=net.createConnection(ctl);let data='';
  c.on('connect',()=>c.write(JSON.stringify(payload)+'\n'));
  c.on('data',chunk=>{
    data+=chunk.toString('utf8');const n=data.indexOf('\n');
    if(n>=0){c.destroy();resolve(JSON.parse(data.slice(0,n)));}
  });
  c.on('error',reject);
});}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
(async()=>{
  await new Promise(resolve=>fake.listen(renderer,resolve));
  tool=serve({socket:ctl,renderer,signals:false,timeoutMs:250});
  await new Promise(resolve=>tool.server.once('listening',resolve));
  const data={op:'show',app:'dpf',target:'kombi',durationMs:600,blinkMs:100,repeat:2,repeatIntervalMs:100,rgba:Buffer.alloc(WIDTH*HEIGHT*4).toString('base64')};
  assert.strictEqual((await request(Object.assign({},data,{target:'hud'}))).ok,false);
  assert.strictEqual((await request(data)).error,'panel_consent_required');
  data.panelConsent=true;
  const first=await request(data);
  assert.strictEqual(first.status,'renderer_layer_ready');
  assert.strictEqual(first.displayConfirmed,false);
  assert.strictEqual((await request(data)).error,'busy');
  await sleep(1350);
  assert.strictEqual(packets[0].value.op,'hello');
  assert.strictEqual(packets[1].value.op,'layer');
  assert.strictEqual(packets[1].value.exclusive,0);
  assert.strictEqual(packets[1].value.contend,0);
  assert.ok(packets.filter(p=>p.type===0x46).length>=10,'multiple blink frames');
  assert.ok(packets.some(p=>p.value&&p.value.op==='drop'),'renderer drop');
  assert.strictEqual((await request({op:'status'})).active,false);
  mode='lost';packets.length=0;
  assert.strictEqual((await request(data)).status,'renderer_layer_ready');
  await sleep(220);
  assert.strictEqual((await request({op:'status'})).active,false,'stock takes priority after acceptance');
  assert.strictEqual(packets.filter(p=>p.type===0x46).length,1,'no later blinks after panel loss');
  assert(packets.some(p=>p.value&&p.value.op==='drop'));
  for(const name of ['bad','wrong','stock','timeout','drop','error','suspended','onlyLayer','onlyPanel','unverified','hud','foreign']){
    mode=name;packets.length=0;
    const result=await request(data);
    assert.strictEqual(result.ok,false,name);
    if(['bad','wrong','stock','timeout','drop'].includes(name))assert.strictEqual(packets.length,1,name+' must not send a layer');
    assert.strictEqual((await request({op:'status'})).active,false);
  }
  await new Promise(resolve=>fake.close(resolve));
  assert.strictEqual((await request(data)).error,'renderer_unavailable');
  tool.close();
  fs.rmdirSync(dir);
  console.log('Notification Tool: ID7, mixed fragments, layer and panel, loss, interference, unavailable renderer OK');
})().catch(error=>{console.error(error);process.exitCode=1;if(tool)tool.close();fake.close();});
