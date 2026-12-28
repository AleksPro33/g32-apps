'use strict';
const { replyTo, parseDtcReply } = require('./kit/diag');
const Channel = require('./channel');
const { watchCondition, watchPower } = require('./kit/condition');
const decode = require('./decode');
const queue = require('./kit/g32-queue');
const {clock} = require('./steering');

const units = ['VDP','HSR','EPS','DSC'];
const profiles = {
    VDP: [0x76,'0F1F50',['DC05','DC06','D7A4','DC75']],
    HSR: [0x2B,'0F2010',['DB33']],
    EPS: [0x30,'0F2020',['DB57']],
    DSC: [0x29,'0F2100',['DBE4','DC6D','DC6E']]
};
const life = {DC05:6000,DC06:6000,D7A4:11000,DC75:5500,DB33:3500,DB57:3500,DBE4:2000,DC6D:6500,DC6E:6500};
const OFFROAD = 6;
const WHEEL_PERIOD = 200;
// Every auxiliary source keeps a deadline even when wheel reads are slow.
const offroadPeriods = {DC6D:5500,DC6E:5500,DC05:4500,DB33:2700,DB57:2750,DC75:4600,D7A4:9400};
const modeField = 'statusDSCSwitchHMI';
const modeNames = ['DSC ON','DSC OFF','Помощь при старте',null,'TRACTION'];
const modeIds = { DSC_EIN:0, DSC_AUS:1, ANFAHRHILFE_AKTIV:2, TRAKTIONSMODUS_EIN:4 };
const owner = {};
units.forEach(u => profiles[u][2].forEach(k => { owner[k]=u; }));
const validTime = (r,now,ms) => r && now >= r.at && now - r.at <= ms;

// No user-provided addresses or bytes. The two supported services are
// ReadDataByIdentifier and ReadDTCInformation (status mask 0C only).
function request(unit,key,index) {
    if (units.indexOf(unit)<0) throw Error('Блок');
    const p=profiles[unit];
    if (key!=='F150' && index!==p[1]) throw Error('Вариант');
    if (key==='DTC') return [p[0],0x19,[2,12]];
    if (key!=='F150' && p[2].indexOf(key)<0) throw Error('Параметр');
    const id=parseInt(key,16);
    return [p[0],0x22,[id>>8,id&255]];
}
function parse(unit,key,bytes) {
    if (!bytes || !bytes.length) throw Error('Нет ответа');
    if (!bytes.every(v=>Number.isInteger(v)&&v>=0&&v<=255)) throw Error('Формат');
    if (bytes[0]===127 && bytes.length===3) throw Error('NRC '+bytes[2].toString(16).toUpperCase());
    const b=Buffer.from(bytes);
    if (key==='DTC') {
        if (b[0]!==0x59 || b[1]!==2 || b.length<3 || (b.length-3)%4 || !(b[2]&12)) throw Error('Формат DTC');
        const rows=parseDtcReply(b,[2,12]).dtcs;
        if(rows.some(row=>!(row.status & b[2] & 12))) throw Error('Формат статуса');
        return rows;
    }
    if (b.length<3 || b[0]!==98 || b.readUInt16BE(1)!==parseInt(key,16)) throw Error('Чужой ответ');
    const data=b.slice(3);
    if (key==='F150') {
        if (data.length!==3) throw Error('Формат F150');
        return data.toString('hex').toUpperCase();
    }
    if (unit==='EPS' && key==='DB57') {
        if (data.length!==7) throw Error('Формат DB57');
        const a=data.readInt32BE(0)/100;
        return {pinion:data[6]===3 && Math.abs(a)<=1440 ? a : null,quality:data[6]};
    }
    return decode(key,data);
}

class Reader {
    constructor(ctx,link) {
        this.ctx=ctx;
        this.link=link || new Channel(ctx.signals,ctx.log);
        this.link.quiet=true;
        this.epoch=0;
        this.visible=false;
        this._page=0;
        this.fast=false;
        this.hold=false;
        this.visit=0;
        this.stopId=0;
        this.reset();
    }
    reset() {
        if(this.pumping && this.onBreak) this.onBreak();
        this.epoch++;
        this.clearOffroad();
        const ticket=this.link.pendingTicket;
        if (ticket && ticket.cancel) ticket.cancel();
        this.ids={}; this.errors={}; this.data={}; this.due={};
        this.scans={}; this.todo=[]; this.next=0; this.pair=null;
        this.raw=null;
        this.speedPending=null;
        this.speedNext=0;
        this.acceptSpeed(null);
    }
    clearOffroad() {
        this.visit++;
        this.afterWheel=false;
        this.waitingWheel=false;
        this.extraWheel=false;
        this.slotMs=0;
        this.wheelTiming=null;
        this.wheelTimes=[];
        this.mode=null;
        this.modePending=null;
        this.modeNext=0;
        if(this.data) profiles.DSC[2].forEach(k=>{
            delete this.data[k];
            if(!this.errors[k]) delete this.due[k];
        });
    }
    get page() { return this._page; }
    get pumping() { return this.fast || this.page===OFFROAD; }
    set page(i) {
        if(i!==3 && this.fast) this.setFast(false);
        if(this._page===OFFROAD && i!==OFFROAD) {
            if(this.onBreak) this.onBreak();
            this.clearOffroad();
            this.pair=null;
            const ticket=this.link.pendingTicket;
            if(ticket && ticket.cancel) ticket.cancel();
            Object.keys(offroadPeriods).forEach(k=>{ if(!this.errors[k]) delete this.due[k]; });
        }
        this._page=i;
    }
    setFast(on,hold) {
        this.fast=on && this.page===3;
        this.hold=this.fast && !!hold;
        this.epoch++;
        const ticket=this.link.pendingTicket;
        if(ticket && ticket.cancel) ticket.cancel();
        this.pair=null;
        this.todo=[];
        this.hsrBurst=0;
        this.data={};
        Object.keys(this.due).forEach(k=>{ if(!this.errors[k]) delete this.due[k]; });
        if(this.onBreak) this.onBreak();
    }
    set(k,v) {
        if (this[k]!==v) { this[k]=v; this.reset(); }
    }
    init() {
        const c=this.ctx, s=c.signals;
        c.ui.onVisible((name,on)=>{ if(name==='MAIN') this.set('visible',on); });
        this.visible=c.ui.isVisible('MAIN');
        this.focus=!c.ui.hasFocus || c.ui.hasFocus('MAIN');
        if (c.ui.onFocus) c.ui.onFocus((name,on)=>{ if(name==='MAIN') this.set('focus',on); });
        if (c.onPanic) c.onPanic(v=>this.set('panic',v));
        watchCondition(s,c.log,v=>this.set('condition',v),{strict:true});
        watchPower(s,c.log,v=>this.set('power',v));
        this.link.on('available',on=>{ if (!on) this.reset(); });
        const field=(k,name,scale)=>v=>{
            const n=v && typeof v==='object' ? v[name] : null;
            this[k]=Number.isInteger(n) && n>=0 && n<65535 ? {at:Date.now(),value:n*scale} : null;
        };
        const steer=field('raw','actualValueSteeringAngleDriver',1);
        const watch=(i,handlers)=>Promise.resolve().then(()=>s.watch(i,'1',handlers,c.log)).catch(()=>{});
        this.watchSpeed().catch(()=>c.log.warn('Скорость недоступна'));
        this.watchMode().catch(()=>c.log.warn('Нет канала индикации DSC'));
        watch('de.bmw.chassis.SteeringAngle',{ActualSteeringAngleDriver:steer,actualSteeringAngleDriverNoCRC:steer});
        if(this.link.connect) this.link.connect(Date.now());
        else this.link.init().catch(()=>c.log.warn('Нет канала диагностики'));
    }
    recheck() {
        this.reset();
        if(this.link.retry) this.link.retry();
        this.reconnect(Date.now());
    }
    reconnect(now) {
        if(!this.link.available && !this.hold && this.link.connect && !this.blocked()) this.link.connect(now);
    }
    acceptMode(v,at) {
        this.modePending=null;
        const x=v && typeof v==='object' ? v.displayStatusDSC2 : null;
        const code=typeof x==='string' && Object.prototype.hasOwnProperty.call(modeIds,x)?modeIds[x]:x;
        this.mode=Number.isInteger(code) && code>=0 && code<=255 ? {at,code} : null;
    }
    async watchMode() {
        const {signals,log}=this.ctx;
        let skipped=false;
        const receive=v=>{
            if(this.page===OFFROAD && this.modeOnline!==false && !this.reason()) this.acceptMode(v,Date.now());
        };
        const sub=await signals.watch('de.bmw.infotainment.drivingexcitement.FES','1',{[modeField]:receive},log,{
            manualRead:true,
            onService:state=>{
                if(state==='unknown') return;
                this.modeOnline=state==='online';
                if(!this.modeOnline) this.acceptMode(null);
            },
            onSubscription:(name,state)=>{ skipped=state==='skipped'; }
        });
        if(!sub || !sub.proxy) return;
        this.modeProxy=sub.proxy;
        if(skipped) await signals.on(sub.proxy,modeField,receive,log);
    }
    async refreshMode(now) {
        const p=this.modeProxy;
        if(this.page!==OFFROAD || this.reason() || !p || !p.getValue || this.modeOnline===false ||
            now<this.modeNext || validTime(this.mode,now,900) || validTime(this.modePending,now,900)) return;
        this.modeNext=now+1000;
        const ticket=this.modePending={at:now};
        let value=null;
        try { value=await p.getValue(modeField,800); } catch(e) { /* optional signal */ }
        if(this.modePending!==ticket || this.reason()) return;
        this.acceptMode(validTime(ticket,Date.now(),800)?value:null,now);
    }
    async watchSpeed() {
        const {signals,log}=this.ctx;
        const field='statusCarSpeed2';
        let skipped=false;
        const receive=v=>{
            if(this.speedOnline!==false && !this.reason()) this.acceptSpeed(v,Date.now());
        };
        const sub=await signals.watch('de.bmw.infotainment.vehicle.Vehicle2','1',{[field]:receive},log,{
            manualRead:true,
            onService:state=>{
                if(state==='unknown') return;
                this.speedOnline=state==='online';
                if(!this.speedOnline) this.acceptSpeed(null);
            },
            onSubscription:(name,state)=>{ skipped=state==='skipped'; }
        });
        if(!sub || !sub.proxy) return;
        this.speedProxy=sub.proxy;
        // Some ID7 manifests call the notifier "event". Manual watch skips
        // such fields when they also have a getter. Keep live events there too.
        if(skipped) await signals.on(sub.proxy,field,receive,log);
    }
    acceptSpeed(v,at) {
        const raw=v && typeof v==='object'?v.speedVehicleCentreOfGravity:null;
        this.speedPending=null;
        this.speed=Number.isInteger(raw) && raw>=0 && raw<65535 ? {at,value:raw/64} : null;
        if(!this.speed || raw!==0) {
            this.todo=[];
            this.stopId++;
        }
    }
    async refreshSpeed(now) {
        const p=this.speedProxy;
        if(!p || !p.getValue || this.speedOnline===false || now<this.speedNext ||
            validTime(this.speed,now,450) || validTime(this.speedPending,now,700)) return;
        this.speedNext=now+450;
        const ticket=this.speedPending={at:now};
        let value=null;
        try { value=await p.getValue('statusCarSpeed2',650); } catch(e) { /* unavailable */ }
        // A notification, reset or newer request supersedes this read.
        if(this.speedPending!==ticket || this.reason()) return;
        this.acceptSpeed(validTime(ticket,Date.now(),650)?value:null,now);
    }
    blocked() {
        if (this.ctx.settings.get('simulation')==='on') return 'ДЕМО';
        if (this.panic) return 'Остановлено';
        if (!this.visible || this.focus===false) return 'Пауза';
        if (!this.power || (this.condition!==7 && this.condition!==10)) return 'Ждём зажигание';
        return '';
    }
    reason() { return this.blocked() || (this.link.available?'':'Нет связи'); }
    stopped(now) { return validTime(this.speed,now,1200) && this.speed.value===0; }
    scan() {
        if (this.page!==5 || this.reason() || !this.stopped(Date.now()) || this.todo.length || /^DTC/.test(this.busy||'')) return false;
        units.forEach(u=>{delete this.errors['DTC'+u];});
        this.scans={}; this.todo=units.slice(); return true;
    }
    planOffroad(now) {
        const due=this.due;
        if(!this.ids.DSC && !(now<due.DSC)) return ['DSC','F150'];
        const supported=this.ids.DSC===profiles.DSC[1];
        const wheels=supported && !this.errors.DBE4;
        const left=(due.DBE4||0)-now;
        if(supported && left<=0 && (!this.afterWheel || !wheels || this.waitingWheel))
            return ['DSC','DBE4'];
        const id=units.find(u=>!this.ids[u] && !(now<due[u]));
        const key=Object.keys(offroadPeriods)
            .filter(k=>this.ids[owner[k]]===profiles[owner[k]][1] && !(now<due[k]))
            .sort((a,b)=>(due[a]||0)-(due[b]||0))[0];
        const aux=this.pair?['VDP','DC06']:id?[id,'F150']:key?[owner[key],key]:null;
        // A failed DBE4 keeps its normal backoff, including permanent NRCs.
        if(!wheels) return aux;
        if(aux && this.afterWheel) {
            // Fill a free slot on a fast bus. Under saturation reserve an
            // extra DBE4 after an auxiliary read. Never defer the second
            // half of a height pair or identification.
            if(this.pair || id || left>=this.slotMs) return aux;
            if(!this.extraWheel) return aux;
            this.extraWheel=false;
        }
        if(left<=0) return ['DSC','DBE4'];
        this.waitingWheel=true;
        this.next=due.DBE4;
    }
    plan(now) {
        if (this.page!==5 || !this.stopped(now)) this.todo=[];
        if(this.fast) {
            if(this.hold || this.page!==3) return;
            const units=['HSR','EPS'];
            const id=units.find(u=>!this.ids[u] && !(now<this.due[u]));
            if(id) return [id,'F150'];
            // Same serialized queue. Reserve one slot for EPS after three HSR
            // reads, with at most one extra HSR while feedback is pending.
            const ready=u=>this.ids[u]===profiles[u][1] && !(now<this.due[profiles[u][2][0]]);
            const eps=ready('EPS');
            const limit=this.waitingHSR && this.waitingHSR()?4:3;
            if(ready('HSR') && (!eps || this.hsrBurst<limit)) {
                this.hsrBurst=Math.min(4,this.hsrBurst+1);
                return ['HSR','DB33'];
            }
            if(eps) { this.hsrBurst=0; return ['EPS','DB57']; }
            return;
        }
        if(this.page===OFFROAD) return this.planOffroad(now);
        if (this.pair) return ['VDP','DC06'];
        if (this.todo.length) {
            const u=this.todo[0];
            if (!this.ids[u]) return [u,'F150'];
            this.todo.shift();
            if (this.ids[u]===profiles[u][1]) return [u,'DTC'];
        }
        const u=units.find(k=>!this.ids[k] && !(now<this.due[k]));
        if (u) return [u,'F150'];
        const keys=['DC05','DB33','DB57','D7A4','DC75'];
        const eligible=keys.filter(k=>this.ids[owner[k]]===profiles[owner[k]][1] && !(now<this.due[k]));
        const k=eligible.sort((a,b)=>(this.due[a]||0)-(this.due[b]||0))[0];
        return k ? [owner[k],k] : null;
    }
    async tick(now) {
        this.reconnect(now);
        if (this.reason() || this.hold) return;
        if(!this.stopped(now) && (this.todo.length || /^DTC/.test(this.busy||''))) {
            this.todo=[];
            this.stopId++;
        }
        this.refreshSpeed(now);
        if(this.page===OFFROAD) this.refreshMode(now);
        if (this.busy || now<this.next) return;
        const task=this.plan(now);
        if (!task) return;
        const [u,k]=task, key=k==='F150'?u:k==='DTC'?'DTC'+u:k;
        const [addr,sid,bytes]=request(u,k,this.ids[u]);
        const epoch=this.epoch, stopId=this.stopId, visit=this.visit, offroad=this.page===OFFROAD;
        const current=()=>epoch===this.epoch && !this.reason() &&
            (!offroad || (this.page===OFFROAD && this.visit===visit)) &&
            (k!=='DTC' || (stopId===this.stopId && this.page===5 && this.stopped(Date.now())));
        const interval=offroad?offroadPeriods:
            {DC05:2000,DB33:this.page===3?450:950,DB57:1100,D7A4:5000,DC75:this.page===2?750:2700};
        if(offroad) {
            this.waitingWheel=false;
            if(k!=='DBE4' && k!=='F150' && this.afterWheel && this.slotMs>WHEEL_PERIOD/2) this.extraWheel=true;
            this.afterWheel=k==='DBE4';
        }
        this.busy=key;
        const fast=this.fast, start=clock(), timing={};
        let delay=180;
        try {
            const b=await this.link.physical(addr,sid,bytes,1200,replyTo(sid,bytes),
                {current,timing,maxRetries:0,callTimeoutMs:1800,hardTimeoutMs:2600,pendingTimeoutMs:1700});
            if (!current()) return;
            const value=parse(u,k,b), at=Date.now(), end=clock();
            const waitMs=Number.isFinite(timing.granted)?Math.max(0,Math.round(timing.granted-start)):null;
            if((fast || offroad) && queue.required()) delay=25;
            delete this.errors[key];
            if (k==='F150') {
                this.ids[u]=value;
                if (profiles[u][1]!==value) this.errors[u]='Другой вариант';
            } else if (k==='DTC') this.scans[u]={at,value,mask:b[2]&12};
            else {
                if (k==='DC05') this.pair={at,value};
                else {
                    if (k==='DC06') {
                        this.data.DC05=this.pair;
                        this.pair=null;
                    }
                    this.data[k]={at,value};
                    if(k==='DC75' && this.onDamper) {
                        const speed=validTime(this.speed,at,1200)?this.speed.value:null;
                        this.onDamper(Object.assign({at,speed},value));
                    }
                    // The five-second snapshot can miss an entire fresh sample.
                    if(offroad && this.onAux && (k==='DB33'||k==='DB57'||k==='D7A4')) {
                        this.onAux(Object.assign({at,did:k},value));
                    }
                }
                if(fast && this.onSteer) {
                    const speed=validTime(this.speed,at,1200)?this.speed.value:null;
                    this.onSteer(Object.assign({at,start,end,waitMs,speed,unit:u},value));
                }
                if(k==='DBE4') {
                    // Measure start to start, never catch up by issuing a burst.
                    this.due[k]=now+WHEEL_PERIOD;
                    this.slotMs=Math.max(delay,at-now+delay);
                    this.wheelTiming={waitMs,readMs:Math.round(end-start)};
                    const times=this.wheelTimes;
                    if(times.length && (at<=times[times.length-1] || at-times[times.length-1]>life.DBE4)) times.length=0;
                    times.push(at);
                    if(times.length>11) times.shift();
                    if(this.onWheel) this.onWheel(this.snapshot(at));
                } else if (!fast && interval[k]) this.due[k]=at+interval[k];
            }
        } catch(e) {
            if (!current()) return;
            const msg=String(e.message || '');
            const err=/^(NRC |Нет ответа|Формат|Чужой ответ)/.test(msg)?msg:
                /байт/.test(msg)?'Длина ответа':'Канал занят';
            this.errors[key]=err;
            if((fast || offroad) && err==='NRC 21') delay=1000;
            if(k==='DBE4') this.wheelTimes=[];
            if(fast && this.onBreak) this.onBreak(u);
            delete this.data[k];
            if (k==='F150' && this.todo[0]===u) this.todo.shift();
            this.due[key]=/NRC (11|12|31|33)|Длина ответа|Формат/.test(err)?Infinity:Date.now()+10000;
            if (k==='DC06' || k==='DC05') {
                this.pair=null;
                delete this.data.DC05;
                delete this.data.DC06;
                this.due.DC05=this.due[key];
            }
        } finally {
            this.next=Date.now()+delay;
            this.busy='';
        }
    }
    snapshot(now) {
        const out={at:now,ids:this.ids,errors:this.errors,scans:this.scans,reason:this.reason(),
            scanning:!!this.todo.length || /^DTC/.test(this.busy||''),stopped:this.stopped(now)};
        if (out.reason) return out;
        ['speed','raw'].forEach(k=>{ if(validTime(this[k],now,1200)) out[k]=this[k].value; });
        Object.keys(life).forEach(k=>{
            if (validTime(this.data[k],now,this.fast?800:life[k])) {
                Object.assign(out,this.data[k].value);
                if(owner[k]==='DSC') out[k+'At']=this.data[k].at;
            }
        });
        if(out.DBE4At && this.wheelTimes.length>=3) {
            const times=this.wheelTimes;
            const span=times[times.length-1]-times[0];
            out.wheelHz=(times.length-1)*1000/span;
        }
        if(out.DBE4At && this.wheelTiming) Object.assign(out,this.wheelTiming);
        if(this.page===OFFROAD && validTime(this.mode,now,2800)) {
            out.modeAt=this.mode.at;
            out.modeCode=this.mode.code;
            out.dscMode=modeNames[this.mode.code] || null;
        }
        if (out.height) {
            const paired=out.valid && Math.abs(this.data.DC06.at-this.data.DC05.at)<=2500;
            out.height=out.height.map((v,i)=>paired && out.valid[i]?v:null);
        }
        return out;
    }
}
module.exports={Reader,units,profiles,request,parse,OFFROAD};
