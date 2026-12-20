'use strict';
const {errorText,display}=require('./turn-monitor');

// Only getters exposed in this app's installed configuration. One request at
// a time. Polls are state samples, never a sequence of lamp edges.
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
        this.update();
    }
    update(){
        this.epoch++;
        const s=this.sync;
        if(this.timer!=null)s.clock.clear(this.timer);
        this.timer=null;
        if(this.closed || s.control._away || this.busy)return;
        const rows=this.monitor.rows.concat(this.monitor.vehicle);
        this.rows=rows.filter(r=>{
            if(!this.open && (r.i>=2 || !this.active()))return false;
            const def=this.monitor.definition(r), sub=r.group && r.group.result;
            return def && def.getter && sub && sub.proxy && typeof sub.proxy.getValue==='function';
        });
        if(this.rows.length)this.timer=s.clock.set(()=>this.next(),100);
    }
    async next(){
        this.timer=null;
        const s=this.sync, m=this.monitor;
        if(this.closed || this.busy || s.control._away || (!this.open && !this.active()))return;
        const now=s.clock.now();
        if(this.open && now>=this.until)return this.diagnostic(false);
        // A slow auxiliary service must not starve an active direction.
        const due=r=>(r.retry||0)<=now && r.group.result.available!==false &&
            (r.i>=2 || s.eventsAt[r.i+1]==null || now-s.eventsAt[r.i+1]>=600);
        let row=this.rows.find(r=>r.i+1===s.owner && due(r));
        for(let i=0;!row && i<this.rows.length;i++){
            const r=this.rows[this.cursor++%this.rows.length];
            if(!due(r) || (!this.open && r.i>=2))continue;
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
            if(row.i<2 && (serial!==s.eventSerial || s.eventsAt[row.i+1]>=now))return;
            row.readError=null;
            row.retry=s.clock.now()+(row.i<2?180:750);
            row.reads++;
            if(row.i===4){
                // Vehicle2 is a candidate only. Do not infer a turn from beam,
                // steering angle or unnamed numeric fields.
                const keys=Object.keys(v).filter(k=>/indicat|blinker|turnSignal|richtung/i.test(k));
                row.sample=keys.length?keys.slice(0,3).map(k=>k+' = '+display(v[k])).join('  /  ').slice(0,180):
                    'Нет полей поворотника в ответе';
            }else if(row.i<2)s.direction(v,row.i+1,true);
            else s.observe(v,row.i,true);
        }catch(e){
            if(current()){
                row.readError=errorText(e);
                row.retry=s.clock.now()+3000;
            }
        }finally{
            this.busy=false;
            if(epoch!==this.epoch)this.update();
            else if(!this.closed && !s.control._away)this.timer=s.clock.set(()=>this.next(),90);
        }
    }
}
module.exports={TurnReader};
