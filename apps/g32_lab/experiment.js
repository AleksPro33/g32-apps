'use strict';
// A single foreground session. Timestamps on disk are relative to its start.
const order = ['L','R','-','R','L','L','R'];
const names = ['Водитель','Пассажир','Сзади слева','Сзади справа'];
const fields = ['DR','PS','DRR','PSR'].map(x => 'statusSeatHeating' + x);
const fresh = 6500, limit = 512, duration = 15 * 60 * 1000;
const four = f => [0,1,2,3].map(f);
const level = v => Number.isInteger(v) && v >= 0 && v <= 3;
function now() {
    const t = process.hrtime();
    return t[0] * 1000 + Math.floor(t[1] / 1000000);
}
function row() {
    return {value:null, at:null, changed:null, status:'waiting', events:0, reads:0, source:null};
}
function active(s,t) { return s.at !== null && t >= s.at && t - s.at <= fresh && level(s.value); }
function transitions(rec, i, step) {
    return rec.trace.slice(step.first, step.last).filter(e=>e[1]===i && level(e[2])).map(e=>e[2]);
}
// Do not infer the meaning of a field from its name. Evaluate every channel against both sequences.
function score(rec,i,side) {
    let own=0, opposite=0, matches=0, quiet=null, missing=0;
    for (const step of rec.steps) {
        if (!step.good[i]) { missing++; continue; }
        const xs=transitions(rec,i,step);
        if (step.side==='-') quiet=xs.length===0;
        else if (step.side===side && xs.length) {
            own++;
            if (xs[0]===step.choice && xs[xs.length-1]===step.base[i] && xs.length>1) matches++;
        } else if (step.side!==side && xs.length) opposite++;
    }
    const partial=rec.steps.length!==order.length || rec.state!=='done';
    const reason=missing?'Нет данных':partial?'Не завершён':!quiet?'Реакция в паузе':
        opposite?'Другая сторона':!own?'Без изменений':own<3?'Мало совпадений':
        matches!==3?'Сверить ступени':'Кандидат';
    return {own,opposite,matches,missing,quiet,reason,pass:reason==='Кандидат'};
}
function results(rec) {
    return four(i=>{
        const l=score(rec,i,'L'), r=score(rec,i,'R');
        return {l,r,side:l.pass?'L':r.pass?'R':null,
            reason:l.pass?'Вероятно слева':r.pass?'Вероятно справа':
                l.own && r.own && !l.missing && rec.state==='done' && l.quiet?'Обе стороны':
                (l.own>=r.own?l:r).reason};
    });
}
class Experiment {
    constructor(pair, start) {
        this.start=start;
        this.rows=four(row);
        this.rec={version:1,pair,elapsed:0,trace:[],steps:[],state:'open'};
        this.current=null;
        this.closed=false;
        this.time=0;
    }
    advance(t) {
        if (this.closed) return;
        this.time=Math.max(this.time,t-this.start);
        this.rec.elapsed=this.time;
        if (this.time>=duration) { this.close('timeout'); return; }
        this.rows.forEach((s,i)=>{
            if (s.value!==null && !active(s,this.time)) this.invalidate(i,'stale');
        });
    }
    append(i,v,kind) {
        if(this.rec.trace.length>=limit) { this.close('full'); return; }
        this.rec.trace.push([this.time,i,v,kind]);
    }
    invalidate(i,code) {
        const s=this.rows[i];
        if (this.current) this.current.good[i]=false;
        if(s.value!==null) this.append(i,null,'gap');
        s.value=null; s.status=code;
    }
    status(i,code,t) {
        this.advance(t);
        if(this.closed)return;
        if(['offline','bad','failed','missing','timeout'].includes(code)) this.invalidate(i,code);
        else this.rows[i].status=code;
    }
    accept(i,v,kind,t) {
        this.advance(t);
        if(this.closed) return;
        if(!level(v)) { this.invalidate(i,'bad'); return; }
        const s=this.rows[i], first=s.value===null;
        if(first || s.value!==v) {
            this.append(i,v,kind);
            s.changed=first?null:this.time;
        }
        s.source=kind;
        s[kind==='event'?'events':'reads']++;
        s.value=v; s.at=this.time;
    }
    target() {
        const side=order[this.rec.steps.length];
        return (this.rec.pair==='rear'?2:0)+(side==='R'?1:0);
    }
    ready() {
        const i=this.target();
        return active(this.rows[i],this.time) &&
            (order[this.rec.steps.length]!=='-'||active(this.rows[i+1],this.time));
    }
    mark() {
        if(this.closed||this.current||!this.ready()||this.rec.steps.length>=order.length)return false;
        this.current={side:order[this.rec.steps.length],from:this.time,first:this.rec.trace.length,
            base:this.rows.map(s=>s.value),good:this.rows.map(s=>active(s,this.time))};
        return true;
    }
    intact() {
        const p=this.current,i=this.target();
        return !!p && this.ready() && p.good[i] && (p.side!=='-'||p.good[i+1]);
    }
    canConfirm() {
        const p=this.current;
        if(this.closed||!this.intact())return false;
        if(p.side==='-')return this.time-p.from>=5000;
        // Allow completion even if no channel heard the button. Never guess a candidate.
        return this.time-p.from>=1000;
    }
    confirm(choice,reviewAt) {
        const p=this.current;
        if(!this.canConfirm() || (p.side==='-'?choice!==null:!level(choice)))return false;
        p.to=this.time;
        p.last=this.rec.trace.length;
        p.choice=choice;
        p.good=p.good.map((ok,i)=>{
            const s=this.rows[i];
            // Silence cannot prove that the control channel stayed at its initial level.
            return ok && active(s,this.time) && s.at>p.from && s.value===p.base[i] &&
                (transitions(this.rec,i,p).length>0 || s.at>=Math.max(reviewAt||0,p.to-3500));
        });
        this.rec.steps.push(p);
        this.current=null;
        if(this.rec.steps.length===order.length)this.close('done');
        return true;
    }
    restart() { if(this.current&&!this.closed){this.current=null;return true;} return false; }
    snapshot(state) {
        const record=Object.assign({},this.rec,{state:state||this.rec.state});
        if(this.current)record.pending={side:this.current.side,from:this.current.from};
        return record;
    }
    close(state) {
        if(this.closed)return;
        this.rec=this.snapshot(state||'stopped');
        this.closed=true;
    }
}
module.exports={Experiment,order,names,fields,level,now,active,results,transitions,fresh,limit,duration};
