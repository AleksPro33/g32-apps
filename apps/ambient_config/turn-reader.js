'use strict';
const {errorText}=require('./turn-monitor');

// The control loop never waits for the diagnostic getters. Only one
// outstanding diagnostic request per field, including across page changes.
class TurnReader {
    constructor(sync){
        this.sync=sync;
        this.monitor=sync.monitor;
        this.epoch=0;
        this.cursor=0;
    }
    active(){
        const s=this.sync;
        return !this.closed && !s.control._away &&
            (s.settings.get('turnGlow')===true || s.settings.get('hazardRed')===true);
    }
    diagnostic(on){
        if(on)this.until=this.sync.clock.now()+1600;
        if(this.open===on)return;
        this.open=on;
        this.diagnosticsChanged();
    }
    diagnosticsChanged(){
        const s=this.sync;
        this.revision=(this.revision||0)+1;
        if(this.probeTimer!=null)s.clock.clear(this.probeTimer);
        this.probeTimer=null;
        if(this.closed || !this.open || s.control._away)return;
        this.probeTimer=s.clock.set(()=>this.probe(),80);
    }
    probe(){
        const s=this.sync,m=this.monitor,now=s.clock.now();
        this.probeTimer=null;
        if(!this.open || this.closed || s.control._away)return;
        if(now>=this.until)return this.diagnostic(false);
        for(const row of m.rows.concat(m.vehicle)){
            // Use the fast loop's successful samples. During its error backoff
            // allow one longer diagnostic retry, which cannot actuate doors.
            if(row.i<2 && this.active() && !(row.fastFailure && row.fastRetry>now))continue;
            if(row.pending || (row.retry||0)>now)continue;
            const def=m.definition(row), sub=row.group && row.group.result;
            if(!def || !def.getter || !sub || sub.available===false || !sub.proxy ||
                typeof sub.proxy.getValue!=='function')continue;
            this.sample(row,sub,now);
        }
        this.probeTimer=s.clock.set(()=>this.probe(),100);
    }
    async sample(row,sub,start){
        const s=this.sync,m=this.monitor,rev=this.revision,gen=m.generation,serial=row.serial;
        const current=()=>this.open && !this.closed && !s.control._away && s.clock.now()<this.until &&
            this.revision===rev && m.generation===gen && sub.available!==false && row.serial===serial;
        row.pending=true;
        row.retry=start+(row.i===4?180:250);
        if(row.i<2)row.fastFailure=false;
        try{
            const value=await sub.proxy.getValue(row.field,3000);
            if(!current())return;
            const now=s.clock.now();
            if(now-start>3000)throw Error('Ответ позже 3000 мс');
            if(value==null)throw Error('Пустой ответ');
            row.readError=null;
            row.reads++;
            row.retry=now+(row.i===4?180:250);
            if(row.i===4)m.vehicleValue(value,now,true);
            else s.observe(value,row.i,true);
        }catch(e){
            if(current()){
                row.readError=errorText(e);
                row.retry=s.clock.now()+3000;
            }
        }finally{row.pending=false;}
    }
    update(){
        this.epoch++;
        this.diagnosticsChanged();
        const s=this.sync;
        if(this.timer!=null)s.clock.clear(this.timer);
        this.timer=null;
        if(!this.active() || this.busy)return;
        this.rows=this.monitor.rows.slice(0,2).filter(r=>{
            const def=this.monitor.definition(r), sub=r.group && r.group.result;
            return def && def.getter && sub && sub.proxy && typeof sub.proxy.getValue==='function';
        });
        if(this.rows.length)this.timer=s.clock.set(()=>this.next(),100);
    }
    async next(){
        this.timer=null;
        const s=this.sync, m=this.monitor;
        if(this.busy || !this.active())return;
        const now=s.clock.now();
        // A slow auxiliary service must not starve an active direction.
        const due=r=>(r.fastRetry||0)<=now && r.group.result.available!==false &&
            (s.eventsAt[r.i+1]==null || now-s.eventsAt[r.i+1]>=600);
        let row=this.rows.find(r=>r.i+1===s.owner && due(r));
        for(let i=0;!row && i<this.rows.length;i++){
            const r=this.rows[this.cursor++%this.rows.length];
            if(!due(r))continue;
            row=r;break;
        }
        if(!row){
            this.timer=s.clock.set(()=>this.next(),100);
            return;
        }
        const epoch=this.epoch, gen=m.generation, serial=s.eventSerial;
        const current=()=>epoch===this.epoch && gen===m.generation && !s.control._away &&
            row.group.result.available!==false && !this.closed;
        this.busy=true;
        try {
            const v=await row.group.result.proxy.getValue(row.field,400);
            if(!current())return;
            if(s.clock.now()-now>500)throw Error('Ответ устарел');
            if(v==null)throw Error('Пустой ответ');
            if(serial!==s.eventSerial || s.eventsAt[row.i+1]>=now)return;
            row.serial=(row.serial||0)+1;
            row.fastFailure=false;
            row.readError=null;
            row.fastRetry=s.clock.now()+180;
            row.reads++;
            s.direction(v,row.i+1,true);
        }catch(e){
            if(current()){
                row.fastFailure=true;
                row.readError=errorText(e);
                row.fastRetry=s.clock.now()+3000;
            }
        }finally{
            this.busy=false;
            if(epoch!==this.epoch)this.update();
            else if(!this.closed && !s.control._away)this.timer=s.clock.set(()=>this.next(),90);
        }
    }
}
module.exports={TurnReader};
