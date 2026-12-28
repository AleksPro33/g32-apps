'use strict';
// Descriptive candidates only. Neutral means "no declared direction"; it is
// not an observation of the hazard switch. Times are request midpoints.
const stages=['left','right','both','neutral'];
const sources=['bdc','fl','fr','trailer','phase'];
const close=(a,b)=>Math.abs(a-b)<=Math.max(55,.1*Math.min(a,b));

// The transition lies somewhere between two samples. Fit rising and falling
// edges with a common slope and independent origins (unknown duty cycle).
function fit(edges){
    if(edges.length<7)return null;
    const groups=[[],[]];
    edges.forEach((e,i)=>groups[i%2].push(e));
    let xx=0,xy=0;
    for(const g of groups){
        const mid=(g.length-1)/2;
        g.forEach((e,i)=>{
            xx+=(i-mid)*(i-mid);
            xy+=(i-mid)*(e.t-edges[0].t);
        });
    }
    const p=xy/xx;
    if(p<480 || p>1100)return null;
    for(const g of groups){
        const t0=g.reduce((s,e,i)=>s+e.t-i*p,0)/g.length;
        if(g.some((e,i)=>Math.abs(e.t-t0-i*p)>e.half+40))return null;
    }
    return {period:Math.round(p),count:edges.length,end:edges[edges.length-1].t,
        // A common signature requires the very same BDC frames, including
        // direction of each transition after accounting for inverted polarity.
        signature:edges.map(e=>e.frame+(e.on?'+':'-')).join(',')};
}

function bursts(frames,index,baseline){
    const runs=[];
    let edges=[];
    function flush(){
        if(edges.length>=7)runs.push(fit(edges));
        edges=[];
    }
    for(let i=1;i<frames.length;i++){
        const a=frames[i-1],b=frames[i],gap=b.t-a.t;
        if(gap>350 || b.block!==a.block){flush();continue;}
        if(a.values[index]===b.values[index])continue;
        const t=a.t+gap/2;
        if(edges.length && t-edges[edges.length-1].t>1000)flush();
        edges.push({frame:b.t,t,half:gap/2,on:b.values[index]!==baseline});
    }
    flush();
    if(runs.some(r=>!r || !close(r.period,runs[0].period)))return [];
    return runs.sort((a,b)=>b.count-a.count);
}

function analyseAuto(rows){
    if(!Array.isArray(rows))return [];
    const result=[];
    for(const src of sources){
        const data=rows.filter(r=>r && r.src===src && stages.indexOf(r.stage)>=0);
        if(!data.length || !Array.isArray(data[0].values))continue;
        const width=data[0].values.length;
        if(!width || data.some((r,i)=>!Number.isFinite(r.t) || (i && r.t<=data[i-1].t) ||
            !Array.isArray(r.values) || r.values.length!==width))continue;
        const g={left:[],right:[],neutral:[],both:[]};
        let block=0;
        data.forEach((r,i)=>{
            if(i && r.stage!==data[i-1].stage)block++;
            g[r.stage].push({block,t:r.t,values:r.values});
        });
        // The opposite turn supplies the resting level in lieu of a pre-roll.
        if([g.left,g.right].some(a=>a.length<8 || !a.some((r,i)=>i>=7 &&
            r.block===a[i-7].block && r.t-a[i-7].t<=2200)))continue;
        const pairs=new Map();
        for(let index=0;index<width;index++){
            const levels=new Set(data.map(r=>r.values[index]));
            if(levels.size!==2 || Array.from(levels).some(v=>!Number.isInteger(v)||v<0||v>255))continue;
            const quiet=a=>a.every(r=>r.values[index]===a[0].values[index]);
            const left=quiet(g.left), right=quiet(g.right);
            if(!left && !right)continue;
            const side=left?(right?'both':'right'):'left';
            const baseline=(left?g.left:g.right)[0].values[index];
            if(side==='both' && g.right[0].values[index]!==baseline)continue;
            const active=Array.from(levels).find(v=>v!==baseline);
            const single=side==='both'?null:bursts(g[side],index,baseline)[0];
            if(side!=='both' && !single)continue;
            const explicit=bursts(g.both,index,baseline);
            if(!single && !explicit.length)continue;
            const repeats=explicit.length?explicit:bursts(g.neutral,index,baseline);
            const rep=repeats[0];
            if(!rep || (single && !close(single.period,rep.period)))continue;
            const hit={src,index,side,baseline,active,period:single?Math.round((single.period+rep.period)/2):rep.period,
                singleEdges:single?single.count:0,repeatEdges:rep.count,hazard:explicit.length?'both':null};
            result.push(hit);
            if(src!=='bdc' || !single || explicit.length)continue;
            for(const r of repeats){
                if(r.end<=single.end || !close(single.period,r.period))continue;
                let group=pairs.get(r.signature);
                if(!group){group={left:[],right:[]};pairs.set(r.signature,group);}
                group[side].push(hit);
            }
        }
        pairs.forEach(group=>{
            if(group.left.length && group.right.length)
                group.left.concat(group.right).forEach(hit=>{hit.hazard='paired';});
        });
    }
    return result;
}
module.exports={analyseAuto};
