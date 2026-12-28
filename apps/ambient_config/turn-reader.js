'use strict';
const {errorText}=require('./turn-monitor');

// Never put a native exception, BMW payload or arbitrary error code into the log.
function lampFailure(error){
    const raw=error && (error.code!=null?error.code:error.errno);
    const code=(typeof raw==='string' && /^(ETIMEDOUT|E_TIMEOUT|TIMEOUT|EACCES|EPERM|E_READ|ENOTCONN|E_UNAVAILABLE|EINVAL|ECONNRESET|ENOSYS)$/.test(raw)) ||
        (Number.isInteger(raw) && Math.abs(raw)<=65535) ? '/'+raw : '';
    const timeout=/time[\s_-]*d?[\s_-]*out/i.test(errorText(error));
    return (timeout?'timeout':'exception')+code;
}

function logLampRead(s,row,probe,outcome,elapsed,limit){
    const channel=row.i===3?'CDS2':'Indicators';
    const detail=outcome+'/'+Math.round(elapsed)+'/'+limit;
    s.trace.add(probe?'probe':'readError',row.i+'/'+detail);
    if(s.trace.notice)s.trace.notice('read'+row.i,channel+'/'+(probe?'probe':'live')+'/'+detail);
}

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
    // A configured event can stay silent. Keep its getter as a backup
    // only during a recognised turn, never for starting a gesture.
    trackLamp(){
        const s=this.sync;
        const enabled=s.side==='both' || (s.settings.get('turnSync')!==false && s.settings.get('turnGlow')===true);
        const side=this.active() && enabled ? s.side : null;
        if(side!==this.lampSide || this.gesture!==s.gesture){
            this.gesture=s.gesture;
            this.lampSide=side;
            this.lampEpoch=(this.lampEpoch||0)+1;
            s.sampleRise=s.lastLampEvent=s.ignoredSource=null;
            this.lampCursor=0;
            this.cdsFailures=0;
            this.cdsProbed=false;
            if(s.rhythm){
                delete s.rhythm.levels['Indicators/read'];
                delete s.rhythm.levels['CDS2/read'];
            }
            if(this.lampTimer!=null)s.clock.clear(this.lampTimer);
            this.lampTimer=null;
        }
        if(!side || this.lampTimer!=null || this.lampBusy)return;
        this.lampRows=this.monitor.rows.slice(2).filter(row=>{
            const sub=row.group && row.group.result;
            if(!sub || !sub.proxy || typeof sub.proxy.getValue!=='function')return false;
            const def=this.monitor.definition(row);
            return def && def.getter;
        });
        if(this.lampRows.length)this.lampTimer=s.clock.set(()=>this.readLamp(),1);
    }
    async readLamp(){
        this.lampTimer=null;
        const s=this.sync, start=s.clock.now(), epoch=this.lampEpoch;
        if(!this.lampSide || !this.active())return;
        const live=s.lastLampEvent!=null && start-s.lastLampEvent<.8*s.period;
        const ready=r=>!r.pending && r.group.result.available!==false &&
            r.group.service!=='offline' && r.group.service!=='error' && (r.lampRetry||0)<=start;
        // Keep the existing request budget. Alternate candidates until a
        // working channel is found, then give that channel the full rate.
        const candidates=live?[]:this.lampRows.filter(r=>{
            const def=this.monitor.definition(r);
            // Give an event subscription a head start. Never infer a
            // transition from a getter sample taken before a live event.
            if((def.notifier || def.event) && !r.failed && start-s.rhythm.start<100)return false;
            return ready(r);
        });
        const locked=s.fromRead && start-s.rise<1.15*s.period &&
            candidates.find(r=>(r.i===2?'Indicators':'CDS2')===s.source);
        const row=locked || (candidates.length && candidates[this.lampCursor++%candidates.length]);
        if(row){
            const sub=row.group.result, gen=this.monitor.generation, serial=row.serial;
            const valid=()=>epoch===this.lampEpoch && gen===this.monitor.generation &&
                this.active() && sub.available!==false && row.serial===serial &&
                row.group.service!=='offline' && row.group.service!=='error' &&
                (s.lastLampEvent==null || s.lastLampEvent<start);
            // Replace one ordinary retry, never add a concurrent request. A
            // slow getter must not block a working alternate or time a flash.
            const probe=row.i===3 && !this.cdsProbed && this.cdsFailures>=2 &&
                this.lampRows.length===1 && !s.source;
            const limit=probe?500:100;
            if(probe)this.cdsProbed=true;
            this.lampBusy=row.pending=true;
            try{
                let value, failure;
                try{value=await sub.proxy.getValue(row.field,limit);}
                catch(e){failure=lampFailure(e);}
                if(valid()){
                    const now=s.clock.now(),elapsed=now-start;
                    if(!failure && value==null)failure='empty';
                    if(!failure && elapsed>limit)failure='late';
                    if(failure || probe){
                        row.lampRetry=now+3000;
                        if(s.rhythm)delete s.rhythm.levels[row.i===2?'Indicators/read':'CDS2/read'];
                        if(failure){
                            if(row.i===3)this.cdsFailures++;
                            row.readError=failure==='empty'?'Пустой ответ':failure==='late'?
                                'Ответ позже '+limit+' мс':failure;
                        }
                        logLampRead(s,row,probe,failure || 'reply',elapsed,limit);
                    }else{
                        if(row.i===3)this.cdsFailures=0;
                        row.readError=null;
                        row.reads++;
                        s.lamp(value,row.i===2?'Indicators':'CDS2',true);
                    }
                }
            }catch(e){
                if(valid()){
                    row.lampRetry=s.clock.now()+3000;
                    row.readError='Ошибка обработки ответа';
                    logLampRead(s,row,probe,'handler',s.clock.now()-start,limit);
                }
            }finally{this.lampBusy=row.pending=false;}
        }
        if(epoch!==this.lampEpoch)return this.trackLamp();
        if(this.lampSide && this.active()){
            const delay=row ? Math.max(10,50-(s.clock.now()-start)) : 80;
            this.lampTimer=s.clock.set(()=>this.readLamp(),delay);
        }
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
            if(this.lampSide && this.lampRows && this.lampRows.indexOf(row)>=0)continue;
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
        this.trackLamp();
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
