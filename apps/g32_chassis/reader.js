'use strict';
const { Diag, replyTo, parseDtcReply } = require('./kit/diag');
const { watchCondition, watchPower } = require('./kit/condition');
const decode = require('./decode');

const units = ['VDP','HSR','EPS','DSC'];
const profiles = {
    VDP: [0x76,'0F1F50',['DC05','DC06','D7A4','DC75']],
    HSR: [0x2B,'0F2010',['DB33']],
    EPS: [0x30,'0F2020',['DB57']],
    DSC: [0x29,'0F2100',[]]
};
const life = {DC05:6000,DC06:6000,D7A4:11000,DC75:5500,DB33:3500,DB57:3500};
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
        return parseDtcReply(b,[2,12]).dtcs;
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
        this.link=link || new Diag(ctx.signals,ctx.log);
        this.link.quiet=true;
        this.epoch=0;
        this.visible=false;
        this.page=0;
        this.stopId=0;
        this.reset();
    }
    reset() {
        this.epoch++;
        const ticket=this.link.pendingTicket;
        if (ticket && ticket.cancel) ticket.cancel();
        this.ids={}; this.errors={}; this.data={}; this.due={};
        this.scans={}; this.todo=[]; this.next=0; this.pair=null;
        this.raw=null;
        this.speedPending=null;
        this.speedNext=0;
        this.acceptSpeed(null);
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
        watch('de.bmw.chassis.SteeringAngle',{ActualSteeringAngleDriver:steer,actualSteeringAngleDriverNoCRC:steer});
        this.link.init().catch(()=>c.log.warn('Нет канала диагностики'));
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
    reason() {
        if (this.ctx.settings.get('simulation')==='on') return 'ДЕМО';
        if (this.panic) return 'Остановлено';
        if (!this.visible || this.focus===false) return 'Пауза';
        if (!this.power || (this.condition!==7 && this.condition!==10)) return 'Ждём зажигание';
        if (!this.link.available) return 'Нет связи';
        return '';
    }
    stopped(now) { return validTime(this.speed,now,1200) && this.speed.value===0; }
    scan() {
        if (this.page!==5 || this.reason() || !this.stopped(Date.now()) || this.todo.length || /^DTC/.test(this.busy||'')) return false;
        units.forEach(u=>{delete this.errors['DTC'+u];});
        this.scans={}; this.todo=units.slice(); return true;
    }
    plan(now) {
        if (this.page!==5 || !this.stopped(now)) this.todo=[];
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
        if (this.reason()) return;
        if(!this.stopped(now) && (this.todo.length || /^DTC/.test(this.busy||''))) {
            this.todo=[];
            this.stopId++;
        }
        this.refreshSpeed(now);
        if (this.busy || now<this.next) return;
        const task=this.plan(now);
        if (!task) return;
        const [u,k]=task, key=k==='F150'?u:k==='DTC'?'DTC'+u:k;
        const [addr,sid,bytes]=request(u,k,this.ids[u]);
        const epoch=this.epoch, stopId=this.stopId, current=()=>epoch===this.epoch && !this.reason() &&
            (k!=='DTC' || (stopId===this.stopId && this.page===5 && this.stopped(Date.now())));
        const interval={DC05:2000,DB33:this.page===3?450:950,DB57:1100,D7A4:5000,DC75:this.page===2?750:2700};
        this.busy=key;
        try {
            const b=await this.link.physical(addr,sid,bytes,1200,replyTo(sid,bytes),
                {current,maxRetries:0,callTimeoutMs:1800,hardTimeoutMs:2600,pendingTimeoutMs:1700});
            if (!current()) return;
            const value=parse(u,k,b), at=Date.now();
            delete this.errors[key];
            if (k==='F150') {
                this.ids[u]=value;
                if (profiles[u][1]!==value) this.errors[u]='Другой вариант';
            } else if (k==='DTC') this.scans[u]={at,value};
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
                }
                if (interval[k]) this.due[k]=at+interval[k];
            }
        } catch(e) {
            if (!current()) return;
            const msg=String(e.message || '');
            const err=/^(NRC |Нет ответа|Формат|Чужой ответ)/.test(msg)?msg:
                /байт/.test(msg)?'Длина ответа':'Канал занят';
            this.errors[key]=err;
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
            this.next=Date.now()+180;
            this.busy='';
        }
    }
    snapshot(now) {
        const out={at:now,ids:this.ids,errors:this.errors,scans:this.scans,reason:this.reason(),
            scanning:!!this.todo.length || /^DTC/.test(this.busy||''),stopped:this.stopped(now)};
        if (out.reason) return out;
        ['speed','raw'].forEach(k=>{ if(validTime(this[k],now,1200)) out[k]=this[k].value; });
        Object.keys(life).forEach(k=>{
            if (validTime(this.data[k],now,life[k])) Object.assign(out,this.data[k].value);
        });
        if (out.height) {
            const paired=out.valid && Math.abs(this.data.DC06.at-this.data.DC05.at)<=2500;
            out.height=out.height.map((v,i)=>paired && out.valid[i]?v:null);
        }
        return out;
    }
}
module.exports={Reader,units,profiles,request,parse};
