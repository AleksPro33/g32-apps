'use strict';
// Offline review only. A matching waveform is a candidate, not an optical
// measurement or an instruction to drive a strip. Times are request midpoints.
const stages=['base','left','right','both','off'];
const sources=['bdc','fl','fr','trailer','phase'];

// Fit the same period to rising and falling transitions, with separate offsets
// (no assumption of a 50% duty cycle). Each edge lies between two samples.
function fit(edges){
    if(edges.length<7)return null;
    const groups=[[],[]];
    edges.forEach((e,i)=>groups[i%2].push(e));
    let xy=0,xx=0;
    groups.forEach(g=>{
        const mid=(g.length-1)/2;
        g.forEach((e,i)=>{
            xy+=(i-mid)*(e.t-edges[0].t);
            xx+=(i-mid)*(i-mid);
        });
    });
    const period=xy/xx;
    if(period<480 || period>1100)return null;
    for(const g of groups){
        const origin=g.reduce((s,e,i)=>s+(e.t-i*period),0)/g.length;
        if(g.some((e,i)=>Math.abs(e.t-origin-i*period)>e.half+45))return null;
    }
    return {period:Math.round(period),edges:edges.length};
}

function pulse(samples,index,baseline){
    // Never bridge a missing burst. Require a coherent run containing at
    // least three full cycles, and reject contradictory runs.
    const runs=[];
    let first=null,last=null;
    let edges=[];
    for(let i=1;i<samples.length;i++){
        const a=samples[i-1],b=samples[i],gap=b.t-a.t;
        if(gap>350){
            runs.push(edges);edges=[];
        }else if((a.values[index]===baseline)!==(b.values[index]===baseline)){
            const t=a.t+gap/2;
            if(first===null)first=t;
            last=t;
            edges.push({t,half:gap/2});
        }
    }
    runs.push(edges);
    if(first===null || last-first<.6*(samples[samples.length-1].t-samples[0].t))return null;
    const long=runs.filter(r=>r.length>=7).map(fit);
    if(!long.length || long.some(x=>!x))return null;
    const best=long.sort((a,b)=>b.edges-a.edges)[0];
    return long.every(x=>close(x.period,best.period))?best:null;
}

function close(a,b){return Math.abs(a-b)<=Math.max(55,Math.min(a,b)*.1);}

function candidate(src,index,g){
    const baseline=g.base[0].values[index];
    const quiet=s=>g[s].every(r=>r.values[index]===baseline);
    if(!quiet('base') || !quiet('off'))return null;
    const both=pulse(g.both,index,baseline);
    if(!both)return null;
    let side='both',single=null;
    const left=quiet('left'),right=quiet('right');
    if(!left && !right)return null;
    if(!left || !right){
        side=left?'right':'left';
        single=pulse(g[side],index,baseline);
        if(!single || !close(single.period,both.period))return null;
    }
    // Require two repeatable levels. An alive counter, CRC, or variable
    // background brightness is not an unambiguous indication.
    let active;
    for(const s of ['left','right','both']){
        for(const row of g[s]){
            const value=row.values[index];
            if(value===baseline)continue;
            if(active===undefined)active=value;
            if(active!==value)return null;
        }
    }
    return {src,index,side,baseline,active,
        period:single?Math.round((single.period+both.period)/2):both.period,
        singleEdges:single?single.edges:0,bothEdges:both.edges};
}

function analyse(rows){
    const out=[];
    if(!Array.isArray(rows))return out;
    for(const src of sources){
        const data=rows.filter(r=>r && r.src===src && stages.indexOf(r.stage)>=0);
        if(!data.length || !Array.isArray(data[0].values))continue;
        const width=data[0].values.length;
        if(!width || data.some((r,i)=>!Number.isFinite(r.t) || (i && r.t<=data[i-1].t) ||
            !Array.isArray(r.values) || r.values.length!==width))continue;
        const g={};
        for(const stage of stages)g[stage]=data.filter(r=>r.stage===stage);
        if(g.base.length<2 || g.off.length<2 || g.base[g.base.length-1].t>=g.off[0].t)continue;
        if(['left','right','both'].some(s=>g[s].length<8 ||
            g[s][g[s].length-1].t-g[s][0].t<1800 ||
            g[s][0].t<=g.base[g.base.length-1].t ||
            g[s][g[s].length-1].t>=g.off[0].t ||
            g[s].some((r,i)=>i && r.t-g[s][i-1].t>700)))continue;
        for(let index=0;index<width;index++){
            if(data.some(r=>!Number.isFinite(r.values[index])))continue;
            const c=candidate(src,index,g);
            if(c)out.push(c);
        }
    }
    return out;
}
module.exports={analyse};
