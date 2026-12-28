'use strict';
// One timebase for BMW callbacks, requested phases and diagnostic dispatch.
// No raw payloads. Bound disk traffic even on a noisy service or a long hazard.
class TurnTrace {
    constructor(clock,log){
        this.clock=clock;
        this.log=log;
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
