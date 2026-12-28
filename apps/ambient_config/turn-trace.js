'use strict';
// One timebase for BMW callbacks, requested phases and diagnostic dispatch.
// No raw payloads. Bound disk traffic even on a noisy service or a long hazard.
class TurnTrace {
    constructor(clock,log){
        this.clock=clock;
        this.log=log;
        this.notices=Object.create(null);
    }
    // Outside a recognised gesture there used to be no evidence of an
    // unrecognised input. Only fixed field names and normalised codes here.
    // Bound each channel independently so a noisy stalk cannot hide hazards.
    notice(channel,value){
        try{
            const now=Math.round(this.clock.now());
            const n=this.notices[channel] || (this.notices[channel]={start:now,count:0,skipped:0});
            if(now-n.start>=30000){n.start=now;n.count=0;}
            if(n.count>=120 || (n.value===value && now-n.at<5000)){
                n.skipped++;
                return;
            }
            this.log.info('turn: input t='+now+' '+channel+' '+value+
                (n.skipped?' skipped='+n.skipped:''));
            n.at=now;n.value=value;n.count++;n.skipped=0;
        }catch(e){ /* logging must not affect a signal */ }
    }
    begin(id,side,now,origin){
        this.end('switch');
        this.tag=id+' '+side+' '+origin;
        this.zero=now;
        this.parts=[];
        this.blocks=0;
        this.skipped=0;
    }
    add(name,value){
        if(!this.tag)return;
        const part=Math.round(this.clock.now()-this.zero)+'/'+name+'='+value;
        if(this.parts.join(' ').length+part.length>176)this.flush();
        if(this.blocks>=32){this.skipped++;return;}
        this.parts.push(part);
    }
    flush(summary){
        try {
            this.log.info('turn: ms '+this.tag+' '+this.parts.join(' ')+(summary?' end='+summary+' omitted='+this.skipped:''));
        }catch(e){ /* telemetry cannot interrupt the writer */ }
        this.parts.length=0;
        this.blocks++;
    }
    end(summary){
        if(!this.tag)return;
        this.flush(summary);
        this.tag=null;
    }
}
module.exports={TurnTrace};
