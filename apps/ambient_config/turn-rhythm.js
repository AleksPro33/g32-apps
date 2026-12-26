'use strict';
// A single gesture. Keep arrival times separate from any scheduled light writes.
// Periods describe the input stream, never the physical light output.
class TurnRhythm {
    constructor(side, start) {
        this.side=side;
        this.start=start;
        this.fields={};
        this.levels={};
        this.echoes=0;
        this.rejected=0;
        this.resetSeries();
    }
    resetSeries(){
        this.intervals=[];
        this.rises=0;
        this.falls=0;
        this.stable=false;
        this.ms=null;
    }
    // A single short echo may follow each announcement. Compare consecutive
    // raw arrivals too, so that a fast periodic status cannot be decimated
    // into an apparent turn signal. Never join notifications across fields.
    repeat(field,key,now){
        const prev=this.fields[field];
        const start=()=>{this.fields[field]={key,at:now,latest:now};};
        if(!prev || prev.key!==key){start();return null;}
        const dt=now-prev.at, quiet=now-prev.latest;
        if(dt>=0 && dt<=150 && !prev.echo){
            this.echoes++;
            prev.echo=true;
            prev.latest=now;
            return null;
        }
        start();
        if(dt<480 || dt>1100 || quiet<330){
            this.rejected++;
            return null;
        }
        return prev.at;
    }
    rise(reset,dt,valid){
        if(reset)this.resetSeries();
        else if(valid){
            const a=this.intervals;
            a.push(Math.round(dt));
            if(a.length>9)a.shift();
            const sorted=a.slice(-5).sort((x,y)=>x-y);
            const mid=Math.floor(sorted.length/2);
            this.ms=Math.round((sorted[mid]+sorted[(sorted.length-1)-mid])/2);
            const tolerance=Math.max(35,this.ms*.09);
            const good=sorted.filter(x=>Math.abs(x-this.ms)<=tolerance).length;
            this.stable=good>=Math.max(2,sorted.length-1) && Math.abs(dt-this.ms)<=tolerance;
        }else{
            this.rejected++;
            this.resetSeries();
        }
        this.rises++;
    }
}
module.exports={TurnRhythm};
