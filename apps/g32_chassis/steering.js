'use strict';
// HSR sends target and actual in the SAME frame. EPS is asynchronous.
// Keep monotonic request windows, separate from the wall clock in the log.
const clock=()=>{ const t=process.hrtime(); return t[0]*1000+t[1]/1e6; };
const WINDOW=12000, GAP=600, LEVEL=0.2;
const valid=Number.isFinite;
class Run {
    constructor() {
        this.lines={HSR:[],EPS:[]};
        this.last={};
        this.peak={};
        this.cut={};
        this.period={};
        this.count=0;
        this.lag=null;
    }
    interrupt(unit) {
        for(const u of unit?[unit]:['HSR','EPS']) {
            this.cut[u]=true;
            delete this.last[u];
            delete this.period[u];
            if(u==='HSR') { this.armed=false; this.pending=null; this.lag=null; }
        }
    }
    add(r) {
        const u=r.unit, prev=this.last[u], list=this.lines[u];
        if(!list || !valid(r.start) || !valid(r.end) || r.start>r.end) return;
        const good=u==='HSR'?valid(r.actual)&&valid(r.target):valid(r.pinion);
        if(!good || !prev || r.start<prev.end || r.end-prev.end>GAP || r.end-r.start>GAP) this.interrupt(u);
        r.cut=!!this.cut[u];
        this.cut[u]=false;
        for(const k of u==='HSR'?['actual','target']:['pinion']) {
            if(valid(r[k])) this.peak[k]=Math.max(this.peak[k]||0,Math.abs(r[k]));
        }
        if(good && r.end-r.start<=GAP) {
            if(this.last[u]) {
                this.period[u]=Math.round(r.end-prev.end);
                if(u==='HSR') this.crossing(prev,r);
            }
            if(u==='HSR' && Math.abs(r.target)<0.1 && Math.abs(r.actual)<0.1) this.armed=true;
            this.last[u]=r;
        }
        this.count++;
        list.push(r);
        while(list.length>512 || list[0].end<r.end-WINDOW) list.shift();
    }
    crossing(prev,r) {
        // Start from neutral only. Reject leading feedback, reversals and
        // incomplete manoeuvres instead of timing a different steering input.
        if(this.armed && Math.abs(r.target)>=LEVEL) {
            const sign=Math.sign(r.target);
            this.armed=false;
            this.lag=null;
            if(sign*prev.actual<LEVEL && sign*prev.target<LEVEL && sign*r.actual>-LEVEL) {
                this.pending={sign,earliest:prev.start,latest:r.end};
            }
        }
        if(this.armed && Math.abs(r.actual)>=LEVEL) this.armed=false;
        const p=this.pending;
        if(!p) return;
        if(p.sign*r.target<LEVEL || p.sign*r.actual<=-LEVEL || r.end-p.latest>1500) {
            this.pending=null; return;
        }
        if(p.sign*r.actual>=LEVEL && p.sign*prev.actual<LEVEL) {
            // Each crossing lies between the previous request and this reply.
            // Report the outer bounds, never a spurious exact zero.
            this.lag={low:Math.max(0,Math.floor(prev.start-p.latest)),
                high:Math.ceil(r.end-p.earliest),end:r.end};
            r.lagLow=this.lag.low;
            r.lagHigh=this.lag.high;
            this.pending=null;
        }
    }
}
// The frame loop wakes the pump, but never sets its sampling frequency.
class Pump {
    constructor(reader,warn) { this.reader=reader; this.warn=warn; this.token=0; }
    stop() {
        this.token++;
        clearTimeout(this.timer);
        this.active=false;
    }
    wake() {
        if(this.active) return;
        const r=this.reader, token=++this.token;
        this.active=true;
        const step=async()=>{
            if(token!==this.token) return;
            if(!r.fast || r.hold || r.reason()) { this.stop(); return; }
            try { await r.tick(Date.now()); }
            catch(e) { this.warn(); this.stop(); return; }
            if(token!==this.token) return;
            const left=r.next-Date.now();
            this.timer=setTimeout(step,left>0?left:r.busy?25:180);
        };
        step();
    }
}
module.exports={Run,Pump,clock,WINDOW,LEVEL};
