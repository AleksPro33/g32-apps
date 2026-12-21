'use strict';
/*
 * Standalone read-only VO transport for BMW MGU using an installed hmictl
 * helper (TASU SOME/IP gateway, same ECU/DID as Climate Comfort).
 *
 * hmictl is provided by a separately installed compatible MGU HU Tool
 * (for example iteriodev-comfort); it is NOT copied or redistributed here.
 */
const fs=require('fs');
const {spawn}=require('child_process');
const CANDIDATES=[
  '/var/opt/iteriodev-comfort/current/hmictl',
  '/var/opt/iteriodev-turnview/current/hmictl',
  '/var/opt/iteriodev-overlays/current/hmictl'
];
const SUB='sub 0xf8a6 128 1 1 0x8001';
const REQUEST='call 0xf8a6 128 1 1 f21022000002000000023f0600';
function resolveHelper() {
  if(process.env.CAR_EQUIPMENT_HMICTL) return process.env.CAR_EQUIPMENT_HMICTL;
  return CANDIDATES.find(p=>{try{fs.accessSync(p,fs.constants.X_OK);return true;}catch(e){return false;}});
}
function parseResponse(hex){
  if(!/^[0-9a-f]+$/i.test(hex)||hex.length<20||hex.length%2)return null;
  const n=parseInt(hex.slice(0,8),16),raw=Buffer.from(hex.slice(8),'hex');
  if(n>raw.length)return null;
  const b=raw.slice(0,n);
  if(b.length>=5&&b[2]===0x7f)return {error:'TASU rejected request: '+b[4]};
  if(b.length<10||b[6]!==0x10)return null;
  const uds=Array.from(b.slice(9));
  if(uds[0]===0x7f&&uds[1]===0x22&&uds[2]===0x78)return {pending:true};
  if(uds[0]===0x7f&&uds[1]===0x22)return {uds};
  if(uds[0]===0x62&&uds[1]===0x3f&&uds[2]===0x06)return {uds};
  return null;
}
class HmiTransport {
  constructor(helper){this.helper=helper;this.ready=false;this.child=null;this.pendingLine=null;this.pendingEvent=null;this.buffer='';this.starting=null;this.closed=false;}
  init(){
    if(this.closed)return Promise.reject(new Error('VO transport closed'));
    if(this.ready)return Promise.resolve();
    if(this.starting)return this.starting;
    this.starting=new Promise((resolve,reject)=>{
      const child=spawn(this.helper,['serve'],{stdio:['pipe','pipe','inherit']});
      this.child=child;this.buffer='';let settled=false;
      const fail=e=>{
        if(this.child===child){this.ready=false;this.child=null;this._rejectAll(e);child.kill();}
        if(!settled){settled=true;reject(e);}
      };
      child.on('error',fail);
      if(child.stdin)child.stdin.on('error',fail);
      child.on('exit',c=>fail(new Error('hmictl exited: '+c)));
      if(!child.stdout||!child.stdin)return fail(new Error('hmictl pipes unavailable'));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data',chunk=>{
        if(this.child!==child)return;
        this.buffer+=chunk;if(this.buffer.length>65536){fail(new Error('hmictl output too large'));child.kill();return;}
        let n;while((n=this.buffer.indexOf('\n'))>=0){
          const line=this.buffer.slice(0,n).trim();this.buffer=this.buffer.slice(n+1);
          if(line.indexOf('ev ')===0){const w=line.split(' ');if(w[1]==='0xf8a6'&&w[2]==='0x8001'&&this.pendingEvent){
            const data=parseResponse(w[3]||'');if(!data)continue;
            if(data.pending){this.pendingEvent.extend();continue;}
            this.pendingEvent.resolve(data.error?null:data.uds);
          }}else if(/^(ok|error)\b/.test(line)&&this.pendingLine)this.pendingLine.resolve(line);
        }
      });
      this._line(SUB,4500).then(answer=>{
        if(this.child!==child)throw new Error('VO transport closed');
        if(!/^ok\b/.test(answer))throw new Error('TASU subscription failed: '+answer);
        this.ready=true;if(!settled){settled=true;resolve();}
      }).catch(fail);
    }).then(value=>{this.starting=null;return value;},error=>{this.starting=null;throw error;});
    return this.starting;
  }
  _rejectAll(e){
    if(this.pendingLine){this.pendingLine.reject(e);this.pendingLine=null;}
    if(this.pendingEvent){this.pendingEvent.reject(e);this.pendingEvent=null;}
  }
  _line(command,timeout){
    return new Promise((resolve,reject)=>{
      if(!this.child||!this.child.stdin.writable){reject(new Error('hmictl unavailable'));return;}
      if(this.pendingLine){reject(new Error('hmictl command busy'));return;}
      const done=(fn,value)=>{clearTimeout(timer);this.pendingLine=null;fn(value);};
      const timer=setTimeout(()=>done(reject,new Error('hmictl command timeout')),timeout||5000);
      this.pendingLine={resolve:v=>done(resolve,v),reject:e=>done(reject,e)};
      const pending=this.pendingLine;
      this.child.stdin.write(command+'\n',e=>{if(e&&this.pendingLine===pending)pending.reject(e);});
    });
  }
  async read(target,did,timeout){
    if(target!==0x10||did!==0x3f06)throw new Error('Only gateway VO 22 3F 06 is permitted');
    if(!this.ready)throw new Error('VO transport unavailable');
    if(this.pendingEvent)throw new Error('VO read already in flight');
    // Arm listener before issuing request; the TASU reply may arrive before command ACK.
    let event;
    const received=new Promise((resolve,reject)=>{
      let timer;
      const done=(fn,v)=>{clearTimeout(timer);this.pendingEvent=null;fn(v);};
      const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>done(resolve,null),ms);};
      event={pending:false,resolve:v=>done(resolve,v),reject:e=>done(reject,e),extend:()=>{event.pending=true;arm(10000);},setNormalTimeout:()=>arm(timeout||3000)};
      this.pendingEvent=event;arm((timeout||3000)+5000);
    });
    // Transport loss can reject both promises before we get to await received.
    received.catch(()=>{});
    try{
      const ack=await this._line(REQUEST,5000);
      if(!/^ok\b/.test(ack)){event.resolve(null);throw new Error('TASU request failed: '+ack);}
      if(this.pendingEvent===event&&!event.pending)event.setNormalTimeout();
      return await received;
    }catch(e){if(this.pendingEvent===event)event.resolve(null);throw e;}
  }
  close(){this.closed=true;this._rejectAll(new Error('VO transport closed'));if(this.child)this.child.kill();this.child=null;this.ready=false;}
}
// Both the installed helper and an optional adapter pass through the same gate.
class QueuedLink {
  constructor(factory,queue){
    this.factory=factory;this.queue=queue;this.provider=null;this.job=null;this.closed=false;
  }
  get ready(){return !!(this.provider&&this.provider.ready);}
  async init(){
    if(this.closed)throw new Error('VO link closed');
    if(!this.provider)this.provider=this.factory();
    if(!this.ready)await this.provider.init();
  }
  reset(){
    const provider=this.provider;this.provider=null;
    if(provider&&provider.close)provider.close();
  }
  async read(target,did,timeout){
    if(target!==0x10||did!==0x3f06)throw new Error('Only gateway VO 22 3F 06 is permitted');
    if(this.job)throw new Error('VO read already in flight');
    const job=this.job={};
    try{
      if(!this.ready)await this.init();
      if(this.closed||!this.ready)throw new Error('VO transport unavailable');
      job.ticket=(this.queue||require('./g32-queue')).take({priority:'normal',wait:1500,ttl:18000});
      const lease=job.lease=await job.ticket;
      if(this.closed||!this.ready||!lease.valid())throw new Error('G32_QUEUE_REVOKED');
      // Bound repeated NRC 78 extensions and adapters that never settle.
      const response=await new Promise((resolve,reject)=>{
        job.abort=()=>{job.aborted=true;reject(new Error('G32_QUEUE_REVOKED'));};
        lease.onRevoke(job.abort);
        if(job.aborted||!lease.valid())return job.abort();
        job.timer=setTimeout(()=>reject(new Error('VO read timeout')),16000);
        job.sent=true;
        Promise.resolve(this.provider.read(target,did,timeout)).then(resolve,reject);
      });
      if(this.closed||!lease.valid())throw new Error('G32_QUEUE_REVOKED');
      if(!response)this.reset(); // discard late replies from this helper
      return response;
    }catch(error){
      if(job.lease)this.reset();
      throw error;
    }finally{
      clearTimeout(job.timer);
      // Stop the helper first, then drain late TASU responses before handover.
      if(job.aborted&&job.sent)await new Promise(resolve=>setTimeout(resolve,250));
      this.job=null;
      if(job.lease)job.lease.release();
    }
  }
  close(){
    this.closed=true;
    const job=this.job;
    if(job&&job.abort)job.abort();
    else if(job&&job.ticket&&job.ticket.cancel)job.ticket.cancel();
    this.reset();
  }
}
class HmiLink extends QueuedLink {
  constructor(helper,queue){super(()=>new HmiTransport(helper),queue);}
}
function createLink(){
 const override=process.env.CAR_EQUIPMENT_ADAPTER;
 if(override){
   const adapter=require(override);
   if(typeof adapter.createLink!=='function')throw new Error('Adapter must export createLink()');
   return new QueuedLink(()=>adapter.createLink());
 }
 const helper=resolveHelper();
 if(!helper)throw new Error('Compatible hmictl missing; install iteriodev-comfort or set CAR_EQUIPMENT_HMICTL');
 return new HmiLink(helper);
}
module.exports={HmiLink,QueuedLink,createLink,parseResponse,resolveHelper,REQUEST,SUB};
