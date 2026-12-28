'use strict';
// Fake filesystem, helper, clock and mover only; never opens a real socket or sends diagnostics.
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert'),EE=require('events');
const source=fs.readFileSync(path.resolve(process.argv[2]||path.join(__dirname,'comfort.js')),'utf8').replace(/\r\n/g,'\n');
let checks=0;const eq=(a,b)=>{assert.deepStrictEqual(a,b);checks++;},tick=async()=>{for(let i=0;i<70;i++)await Promise.resolve();};
function fixture(confidence,editSchema,transport){
 let now=100000;const commands=[],children=[],timers=[],mod={exports:{}};
 const event={eventId:0x8001,schema:{t:'ArrayD',e:{t:'Struct',e:[
   {n:'absoluteSeatLocation',t:'Enum',size:1,e:{frontRight:0}},
   {n:'relativeSeatLocation',t:'Enum',size:1,e:{driver:1,passenger:3}},
   {n:'occupancy',t:'Enum',size:1,e:{empty:0,person:1,childSeat:8}},
   {n:'confidence',t:'Enum',size:1,e:{confirmed:confidence}}]}}};
 if(editSchema)editSchema(event.schema.e.e,event);
 const fakefs={openSync:()=>4,fsyncSync:()=>{},closeSync:()=>{},readFileSync:file=>file.endsWith('someip-interfaces.json')?JSON.stringify({interfaces:{
   'example.SeatInformation':{serviceId:0x1030,events:{seatOccupancyStatusForEachSeat:event}}
 }}):JSON.stringify({memories:{driver:[{SLV:33000}]},exit:{driver:{SLV:32900}}}),mkdirSync:()=>{},unlinkSync:()=>{},chmodSync:()=>{},statSync:()=>({size:0,isFile:()=>true}),appendFileSync:()=>{},writeFileSync:()=>{},renameSync:()=>{}};
 let connect;const server=new EE();server.listen=(p,f)=>{if(f)f();};
 class Uds{send(){throw Error('unexpected diagnostic request');}onEvent(){}}
 class Mover{constructor(uds,parked,log,changed){this.changed=changed;this.pos={driver:{SLV:33000},passenger:{SLV:33000}};this.hasWheel=false;}axes(){return ['SLV'];}hall(){return true;}halt(){}probe(){}read(){return Promise.resolve({SLV:33000});}recall(){commands.push('memory');return Promise.resolve('done');}room(){commands.push('room');return Promise.resolve({why:'done',was:{SLV:33000}});}jog(){commands.push('jog');}}
 const spawn=()=>{const c=new EE();c.stdin=new EE();c.stdout=new EE();c.stdin.write=()=>{};c.kill=()=>{};children.push(c);return c;};
 const req=id=>{if(id==='./transfer-schema')return require(id);if(id==='fs')return fakefs;if(id==='net')return {createServer:f=>{connect=f;return server;}};if(id==='path')return path;if(id==='child_process')return {spawn};if(id==='./uds')return transport||{Uds};if(id==='./seat')return {Mover,TOL:8,AXES:['SLV']};if(id==='./ambient')return require('./ambient');throw Error(id);};
 const ctx={module:mod,require:req,__dirname,Buffer,console:{log:()=>{}},Date:class extends Date{static now(){return now;}},process:{argv:[],env:{},hrtime:()=>[Math.floor(now/1000),(now%1000)*1000000],on:()=>{},exit:()=>{}},setTimeout:(f,ms)=>{timers.push({f,ms});return timers.length;},clearTimeout:()=>{},setInterval:()=>1};
 const marker='    subscribe();\n    setInterval';assert(source.includes(marker));vm.runInNewContext(source.replace(marker,'    module.exports.h={car,cond,door,occupancy,status,request,hmi,diag,selectGear,speed,mover,data,stationary,watchGear,guardMotion,publishAmbient,pollSpeed};return;\n    setInterval'),ctx,{filename:'fake-standing-service.js'});
 const h=mod.exports.h;return {h,commands,children,timers,connect,fakefs,now:()=>now,advance:n=>{now+=n;},standing:()=>h.status().state.parked,request:q=>h.request({write:()=>{}},q)};
}
const condition=(n,q=2)=>'0a00011202'+n.toString(16).padStart(2,'0')+q.toString(16).padStart(2,'0');
module.exports={fixture,tick};
if(require.main===module)(async()=>{
 const {fields,tracker}=require('./selector');
 const config={serviceId:5430,methods:{unused:1},fields:{ignored:{},DataPowerTrain2:{schema:{e:[{n:'statusGearSelectionDrive',t:'Enum',e:{P:3}}]}}}};
 eq(Object.keys(fields(config).fields),['DataPowerTrain2']);eq(fields(config).methods,{});
 assert.throws(()=>fields({serviceId:0,fields:config.fields}));
 const gear=fixture(),g=gear.h;
 const monitor=tracker((p,t)=>g.selectGear((p?'P ':'- ')+t),gear.now);
 g.speed('0000');eq(g.stationary(),false);
 monitor.take('DataPowerTrain2',{statusGearSelectionDrive:3},gear.now());eq(g.stationary(),true);
 monitor.take('statusGearboxDrive',{statusActualStageDrive:'D'},gear.now());eq(g.stationary(),false);
 monitor.take('statusGearboxDrive',{statusActualStageDrive:1},gear.now());eq(g.stationary(),true);
 gear.advance(850);monitor.reply();eq(g.stationary(),false);
 g.watchGear();gear.children[0].stdout.emit('data','P '+gear.now()+'\n');eq(g.stationary(),true);
 gear.children[0].emit('close');eq(g.stationary(),false);
 for(const v of ['0001','0040','ffff','zzzz']){
   g.speed(v);g.selectGear('P '+gear.now());eq(g.stationary(),false);
   gear.request({op:'exit',seat:'driver'});await tick();eq(gear.commands,[]);
 }
 const wheel={HGT:444,LEN:333};
 for(const seat of ['driver','passenger']){
   const f=fixture(),h=f.h,ops=[];
   h.data.memories[seat][0]={SLV:33000,wheel};
   h.mover.hasWheel=true;
   h.mover.read=async key=>{ops.push('read '+key);return {SLV:33444};};
   h.mover.recall=async (key,pos)=>{ops.push('recall '+key+(pos.wheel?' with wheel':''));return 'done';};
   h.speed('1000');
   f.request({op:'seatMemory',seat,slot:0,save:true});await tick();
   eq(h.data.memories[seat][0].SLV,33444);eq(h.data.memories[seat][0].wheel,seat==='driver'?wheel:undefined);
   f.request({op:'seatMemory',seat,slot:0,save:false});await tick();
   eq(ops,['read '+seat]);
   h.speed('0000');h.selectGear('P '+f.now());
   f.request({op:'seatMemory',seat,slot:0,save:false});await tick();
   eq(ops[1],'recall '+seat);eq(ops.length,2);
   f.request({op:'memory',seat,slot:0,save:false});await tick();
   eq(ops.length,seat==='driver'?4:3);
   if(seat==='driver')eq(ops[3],'recall wheel');
 }
 for(const change of ['gear','speed','expired','stop']){
   const f=fixture(),h=f.h,ops=[];
   h.data.memories.driver[0].wheel=wheel;h.mover.hasWheel=true;
   h.speed('0000');h.selectGear('P '+f.now());
   h.mover.recall=async key=>{
     ops.push(key);
     if(change==='gear')h.selectGear('- '+f.now());
     if(change==='speed')h.speed('0001');
     if(change==='expired')f.advance(3100);
     if(change==='stop')h.mover.haltAt=f.now();
     return 'done';
   };
   f.request({op:'memory',seat:'driver',slot:0,save:false});await tick();eq(ops,['driver']);
 }
 const held=fixture(),client={write(){}};
 let release,stops=0;
 held.h.speed('0000');held.h.selectGear('P '+held.now());held.h.mover.halt=()=>{stops++;};
 held.h.mover.recall=()=>new Promise(r=>{release=r;});
 held.h.request(client,{op:'seatMemory',seat:'driver',slot:0,save:false});
 await tick();eq(stops,0);
 held.h.request({write(){}},{op:'get'});
 const deadline=held.timers.filter(t=>t.ms===900);eq(deadline.length,1);
 deadline[0].f();eq(stops,1);release('stopped');await tick();
 eq(held.h.status().state.seats.job,null);
 const initial=fixture();eq(initial.standing(),false);initial.request({op:'gentleman'});await tick();eq(initial.commands,[]);initial.h.door('000000000000000000000000000000');initial.h.door('000001000000000000000000000000');await tick();eq(initial.commands,[]);
 for(const v of [1,2,3,5]){const f=fixture();f.h.cond(condition(v));eq(f.standing(),false);f.advance(60000);eq(f.standing(),false);f.request({op:'gentleman'});await tick();eq(f.commands,[]);eq(f.h.stationary(),false);}
 for(const v of [7,8,10,12,4,255]){const f=fixture();f.h.cond(condition(v));eq(f.standing(),false);}
 for(const bad of ['',null,'zz','0a00011202010200',condition(1,14),condition(3,7)]){const f=fixture();f.h.cond(condition(1));eq(f.standing(),false);f.h.cond(bad);eq(f.standing(),false);}
 const speed=fixture();speed.h.selectGear('P '+speed.now());speed.h.car.speed=0;speed.h.car.speedAt=speed.now();eq(speed.standing(),true);speed.h.car.speed=128;eq(speed.standing(),false);speed.h.car.rpm=0;speed.h.car.rpmAt=speed.now();eq(speed.standing(),false); // fresh moving speed takes precedence
 speed.h.car.speed=0;speed.advance(3000);eq(speed.standing(),false);
 const rpm=fixture();rpm.h.car.rpm=3200;rpm.h.car.rpmAt=rpm.now();eq(rpm.standing(),false);rpm.h.car.rpm=4000;eq(rpm.standing(),false);rpm.advance(3000);rpm.h.car.rpm=0;eq(rpm.standing(),false);
 const fallback=fixture();fallback.h.cond(condition(1));fallback.h.car.speed=6400;fallback.h.car.speedAt=fallback.now();eq(fallback.standing(),false);fallback.advance(3000);eq(fallback.standing(),false);
 const future=fixture();future.h.car.speed=0;future.h.car.speedAt=future.now()+1;eq(future.standing(),false);
 for(const event of ['exit','error','stdin-error']){
  const f=fixture();f.h.cond(condition(1));f.h.car.speed=0;f.h.car.speedAt=f.now();f.h.car.rpm=0;f.h.car.rpmAt=f.now();f.h.selectGear('P '+f.now());eq(f.standing(),true);const pending=f.h.hmi('sub fake');
  if(event==='exit'){f.children[0].emit('exit',1);await pending;}else if(event==='error')f.children[0].emit('error',Error('fake'));else f.children[0].stdin.emit('error',Error('fake'));
  eq(f.standing(),false);eq(f.h.car.speedAt,0);eq(f.h.car.rpmAt,0);f.h.cond(condition(1));eq(f.standing(),false);
 }
 const manual=fixture();manual.h.car.speed=6400;manual.h.car.speedAt=manual.now();manual.request({op:'jog',seat:'driver',axis:'SLV',dir:1});manual.request({op:'memory',seat:'driver',slot:0});await tick();eq(manual.commands,['jog']);manual.request({op:'gentleman'});await tick();eq(manual.commands,['jog']);
 // No legacy engine state, speed prefix, stale frame or toggling automation grants a move.
 for(const raw of ['0','00','000','000x','0000z',null,undefined,'ffff']){
   const f=fixture(),h=f.h;
   h.selectGear('P '+f.now());h.speed(raw);eq(h.stationary(),false);
   f.request({op:'set',settings:{easyExit:true}});eq(h.data.settings.easyExit,false);
 }
 function clientFor(f){
   const c=new EE();c.reply=[];c.setEncoding=()=>{};c.write=s=>c.reply.push(JSON.parse(s));f.connect(c);return c;
 }
 // The confidence byte here is synthetic metadata, not a BMW wire constant.
 const empty='000000040003002a', occupied='000000040003012a';
 function roomFixture(code){
   const f=fixture(code),h=f.h;
   h.speed('0000');h.selectGear('P '+f.now());h.occupancy(empty);
   return f;
 }
 const start={op:'roomG32',returning:false,revision:0},backRoom={op:'roomG32',returning:true,revision:1};
 eq(roomFixture().h.status().state.seats.passengerEmpty,null);
 eq(roomFixture().h.status().state.seats.occupancySchema,false);
 eq(roomFixture(42).h.status().state.seats.occupancySchema,true);
 for(const change of [m=>m[1].e.passenger=4,m=>m[1].e.rear=3,m=>m[2].e.empty=9,
     m=>m[2].e.person=0,m=>m[3].e.uncertain=42,m=>m[0].size=2,m=>m[2].t='Uint16',
     m=>m[1].e.unknown=256,m=>m[2].n='notOccupancy',m=>m.pop(),(m,e)=>e.eventId=0x8002]){
   const f=fixture(42,change),h=f.h;
   h.speed('0000');h.selectGear('P '+f.now());h.occupancy(empty);
   eq(h.status().state.seats.occupancySchema,false);eq(h.status().state.seats.passengerEmpty,null);
   f.request(start);await tick();eq(f.commands,[]);
 }
 for(const axis of ['HGT','LEN'])for(const delta of [-9,0,9,null]){
   const f=roomFixture(42),h=f.h;
   h.car.on=true;h.door('000000000000000000000000000000');
   h.mover.hasWheel=true;
   const wheel={HGT:32555,LEN:33555};
   h.data.pre.driver={SLV:33000,wheel};
   h.data.out.driver={SLV:33000,wheel:delta===null?null:wheel};
   h.mover.read=async k=>k==='wheel'?Object.assign({},wheel,{[axis]:wheel[axis]+delta}):{SLV:33000};
   f.request({op:'exitG32',seat:'driver',returning:true,revision:0});await tick();
   eq(f.commands,delta===0?['memory','memory']:[]);eq(!!h.data.pre.driver,delta!==0);
 }
 const column=roomFixture(42);
 column.h.data.exit.driver.wheel={HGT:32555,LEN:33555};
 eq(column.h.status().state.seats.exitReady.driver,false);
 column.h.mover.hasWheel=true;
 eq(column.h.status().state.seats.exitReady.driver,true);
 for(const frame of ['',null,'000000080003002a','000000040003002b','000000040003072a',
     '000000080003002a0003012a','000000040001002a','0000000400030g2a']){
   const f=roomFixture(42);f.h.occupancy(frame);
   eq(f.h.status().state.seats.passengerEmpty,null);f.request(start);eq(f.commands,[]);
 }
 for(const reason of ['occupied','child','easyExit','pre','fault','stale','wrong','busy','stopUnconfirmed']){
   const f=roomFixture(42),h=f.h;
   if(reason==='occupied'||reason==='child'){h.occupancy(reason==='child'?'000000040003082a':occupied);eq(h.status().state.seats.passengerEmpty,false);}
   if(reason==='easyExit')h.data.settings.easyExit=true;
   if(reason==='pre')h.data.pre.driver={SLV:33000};
   if(reason==='fault')h.mover.failed=true;
   if(reason==='stale'){f.advance(3100);h.speed('0000');h.selectGear('P '+f.now());}
   if(reason==='busy')h.mover.busy=true;
   if(reason==='stopUnconfirmed')h.mover.stopUnconfirmed=true;
   f.request(reason==='wrong'?backRoom:start);eq(h.status().state.seats.roomRevision,0);eq(f.commands,[]);
 }
 for(const reason of ['release','disconnect','gear','speed','occupied','expiry','watchdog','lateGet','limit']){
   const f=roomFixture(42),h=f.h,first=clientFor(f),other=clientFor(f);
   let complete,stopped=0,starts=0;
   h.mover.halt=()=>{stopped++;};
   h.mover.room=save=>{eq(!!save({SLV:34000,LNV:33000}),true);starts++;return new Promise(r=>{complete=r;});};
   h.request(first,start);await tick();
   eq(h.status(first).state.seats.roomOwned,true);eq(h.status(other).state.seats.roomOwned,false);
   eq(h.status().state.seats.roomOut,true);
   h.request(other,{op:'stopRoomG32'});h.request(first,start);h.request(first,backRoom);
   eq(starts,1);eq(stopped,0);
   if(reason==='release')h.request(first,{op:'stopRoomG32'});
   if(reason==='disconnect')first.emit('end');
   if(reason==='gear')h.selectGear('- '+f.now());
   if(reason==='speed')h.speed('0001');
   if(reason==='occupied')h.occupancy(occupied);
   if(reason==='expiry'){f.advance(3000);h.speed('0000');h.selectGear('P '+f.now());}
   if(reason==='watchdog')f.timers.find(t=>t.ms===900).f();
   if(reason==='lateGet'){f.advance(901);h.request(first,{op:'get'});}
   if(reason==='limit'){f.advance(8000);h.request(first,{op:'get'});}
   assert(stopped>0);complete({why:'stopped'});await tick();eq(h.status().state.seats.roomOut,true);
   h.request(first,start);eq(starts,1);
 }
 const guarded=roomFixture(42),rh=guarded.h,button=clientFor(guarded);
 rh.mover.room=async save=>({why:save({SLV:34000,LNV:33000})?'done':'storage'});
 rh.mover.read=async()=>({SLV:34000,LNV:33000});
 rh.request(button,start);await tick();eq(rh.status().state.seats.roomOut,true);
 rh.request(button,backRoom);await tick();eq(rh.status().state.seats.roomOut,false);
 eq(guarded.commands,['memory']);rh.request(button,backRoom);eq(guarded.commands,['memory']);
 const diskFailure=roomFixture(42);
 diskFailure.fakefs.fsyncSync=()=>{throw Error('fake storage failure');};
 diskFailure.h.mover.room=async save=>{eq(save({SLV:34000,LNV:33000}),false);return {why:'storage'};};
 diskFailure.request(start);await tick();eq(diskFailure.h.status().state.seats.roomOut,false);
 for(const seat of ['driver','passenger']){
   const out={op:'exitG32',seat,returning:false,revision:0},back={op:'exitG32',seat,returning:true,revision:1};
   for(const fail of ['disk','speed','selector','child','auto','stop','invalid','room','other','revision','direction','missing','partial']){
     const f=roomFixture(42),h=f.h;
     h.data.exit[seat]={SLV:32900};
     if(fail==='disk')f.fakefs.fsyncSync=()=>{throw Error('fake disk');};
     if(fail==='speed')h.speed('0040');
     if(fail==='selector')h.selectGear('D '+f.now());
     if(fail==='child')h.car.occ[seat]=2;
     if(fail==='auto')h.data.settings.easyExit=true;
     if(fail==='stop')h.mover.stopUnconfirmed=true;
     if(fail==='invalid')h.data.exit[seat]={SLV:1};
     if(fail==='room')h.data.room={SLV:32000};
     if(fail==='other')h.data.pre[seat==='driver'?'passenger':'driver']={SLV:32000};
     if(fail==='missing')h.data.exit[seat]=null;
     if(fail==='partial')h.mover.read=async()=>({});
     f.request(Object.assign({},out,{revision:fail==='revision'?5:0,returning:fail==='direction'}));
     await tick();eq(f.commands,[]);eq(!!h.data.pre[seat],false);
   }
   for(const fail of ['none','wrongPosition','moved','door','expired','disconnect','stop','noAck','gear']){
     const f=roomFixture(42),h=f.h,first=clientFor(f),other=clientFor(f);
     let pos=33000,stops=0;
     h.car.on=true;h.car.occ[seat]=1;h.door('000000000000000000000000000000');
     h.data.exit[seat]={SLV:32900};
     h.mover.read=async()=>({SLV:pos});
     h.mover.halt=()=>{stops++;h.mover.haltAt=f.now();};
     h.mover.recall=async(s,p)=>{
       eq(s,seat);eq(h.data.pre[s].SLV,33000);
       f.commands.push(p.SLV);pos=p.SLV;
       if(pos===33000&&fail==='wrongPosition')pos-=35;
       return 'done';
     };
     h.request(first,out);
     eq(h.status(first).state.seats.exitOwned,true);eq(h.status(other).state.seats.exitOwned,false);
     h.request(other,{op:'stopExitG32'});h.request(other,out);eq(stops,0);
     if(fail==='stop')h.request(first,{op:'stopExitG32'});
     if(fail==='disconnect')first.emit('close');
     if(fail==='gear')h.selectGear('D '+f.now());
     if(fail==='expired'||fail==='noAck'){
       f.advance(901);h.speed('0000');h.selectGear('P '+f.now());
       if(fail==='expired')h.request(first,{op:'get'});
     }
     await tick();
     if(['stop','disconnect','gear','expired','noAck'].includes(fail)){eq(f.commands,[]);continue;}
     eq(f.commands,[32900]);eq(h.data.pre[seat].SLV,33000);
     if(fail==='moved')pos=35000;
     if(fail==='door')h.car.door[seat]=true;
     h.request(first,out);h.request(first,back);await tick();h.request(first,back);await tick();
     eq(f.commands,fail==='door'||fail==='moved'?[32900]:[32900,33000]);
     eq(!!h.data.pre[seat],fail!=='none');
   }
 }
 // A low-level 'done' may leave a residual. Use the actual counts for both modes.
 for(const offset of [-11,-9,-8,8,9,11])for(const room of [true,false]){
   const f=roomFixture(42),h=f.h,c=clientFor(f),pos={SLV:33000,LNV:33000};
   h.car.on=true;h.door('000000000000000000000000000000');
   h.mover.read=async()=>Object.assign({},pos);
   let moves=0;
   h.mover.recall=async(s,p)=>{moves++;pos.SLV=p.SLV+offset;return 'done';};
   if(room)h.data.room=Object.assign({},pos);
   else{
     h.data.pre.driver=Object.assign({},pos);
     h.data.out.driver=Object.assign({},pos);
   }
   const q=room?{op:'roomG32',returning:true,revision:0}:{op:'exitG32',seat:'driver',returning:true,revision:0};
   h.request(c,q);await tick();h.request(c,q);await tick();
   eq(moves,1);
   eq(!!(room?h.data.room:h.data.pre.driver),Math.abs(offset)>8);
 }
 for(const op of ['gentleman','memory','seatMemory','exit','jog']){
   const f=fixture(),h=f.h,first=clientFor(f),other=clientFor(f);
   eq(first.reply[0].state.seats.g32Guard,1);
   h.speed('0000');h.selectGear('P '+f.now());
   let stopped=0,resolve;
   const held=new Promise(r=>{resolve=r;});
   h.mover.halt=()=>{stopped++;h.mover.haltAt=f.now();};
   h.mover.recall=h.mover.room=()=>held;
   h.mover.jog=()=>{h.mover.motion={seat:'driver',axis:'SLV'};};
   h.request(first,{op,seat:'driver',slot:0,save:false,axis:'SLV',dir:1});await tick();
   if(op==='jog')eq(first.reply[1].state.seats.moving.phase,'pending');
   else eq(h.status().state.seats.job,op==='seatMemory'?'memory':op);
   h.request(other,{op:'get'});eq(stopped,0);
   first.emit('end');first.emit('close');eq(stopped,1);
   resolve(op==='gentleman'?{why:'stopped'}:'stopped');await tick();eq(h.status().state.seats.job,null);
 }
 for(const loss of ['stale','speed','selector','stop']){
   const f=fixture(),h=f.h;
   let stopped=0,release;
   h.mover.halt=()=>{stopped++;};
   h.mover.recall=()=>new Promise(r=>{release=r;});
   h.speed('0000');h.selectGear('P '+f.now());
   f.request({op:'memory',seat:'driver',slot:0});
   if(loss==='stale'){f.advance(501);h.guardMotion();}
   if(loss==='speed')h.speed('0001');
   if(loss==='selector')h.selectGear('- '+f.now());
   if(loss==='stop')f.request({op:'stop'});
   eq(stopped,1);h.speed('0000');h.selectGear('P '+f.now());release('stopped');await tick();
   eq(h.status().state.seats.job,null);
 }
 // Stale replies must not put a moving or disconnected vehicle back in P + 0.
 for(const delayed of [false,true]){
   const f=fixture(),h=f.h;h.pollSpeed();
   if(delayed)f.advance(3100);else h.speed('0040');
   f.children[0].stdout.emit('data','ok 0000\n');await tick();h.selectGear('P '+f.now());eq(h.stationary(),false);
 }
 // Owner loss while an HMI getter has a command queued must also prevent late transmission.
 const queue=fixture();let allowed=true;
 const first=queue.h.hmi('fake getter',true);
 const second=queue.h.hmi('fake move',false,false,()=>allowed?'':'cancelled');
 allowed=false;queue.children[0].stdout.emit('data','ok\n');
 eq(await first,'ok');eq(await second,'error move cancelled');
 for(const change of ['ok','moved','open','no gear','lost owner']){
   const f=fixture(),h=f.h,c=clientFor(f);
   h.speed('0000');h.selectGear('P '+f.now());h.cond(condition(8));
   h.data.settings.easyExit=true;
   h.data.pre.driver={SLV:34000};h.data.out.driver={SLV:33000};
   h.request(c,{op:'set',settings:{easyExit:false}});
   if(change!=='open')h.door('000800000000000000000000');
   await tick();eq(f.commands,[]);eq(h.data.settings.easyExit,false);
   if(change==='moved')h.mover.read=async()=>({SLV:33500});
   if(change==='no gear')h.selectGear('- '+f.now());
   h.request(c,{op:'returnExit',seat:'driver'});
   if(change==='lost owner')c.emit('close');
   await tick();eq(f.commands,change==='ok'?['memory']:[]);
   eq(!!h.data.pre.driver,!['ok','moved'].includes(change));
 }
 const light=fixture(),output=[];
 light.fakefs.writeFileSync=(p,v)=>{if(p.endsWith('ambient-status.json.tmp'))output.push(JSON.parse(v));};
 let renamed=0;
 light.fakefs.renameSync=(a,b)=>{if(b.endsWith('ambient-status.json')&&a===b+'.tmp')renamed++;};
 light.h.data.ambient.modes.on=true;light.h.car.mode=1;
 light.h.data.ambient.modes.rgb[1]=null;light.h.publishAmbient();
 eq(output[0],{v:1,at:light.now(),configured:true,owns:false});
 light.h.car.mode=4;light.h.publishAmbient();eq(output[1].owns,true);eq(renamed,2);
 light.h.car.mode=null;light.h.publishAmbient();eq(output[2].owns,true);
 console.log('standing guard: '+checks+' assertions passed (fake inputs/processes only)');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
