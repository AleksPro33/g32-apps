'use strict';
// A retained segment is not necessarily a whole journey. Never merge
// asynchronous snapshots, fast requests or DSC samples across files.
const finite=Number.isFinite;
const median=a=>{
    const v=a.slice().sort((x,y)=>x-y), n=v.length;
    return n?(v[(n-1)>>1]+v[n>>1])/2:null;
};
function segment(rows,fast) {
    let i=rows.length-1;
    while(i>0) {
        const a=rows[i-1],b=rows[i],dt=b.at-a.at;
        if(dt<0 || dt>60000) break;
        if(fast && (a.run!==b.run || !finite(a.ms) || !finite(b.ms) || b.ms<=a.ms ||
            Math.abs(dt-(b.ms-a.ms))>2000 || b.ms-a.ms>5000)) break;
        i--;
    }
    return rows.slice(Math.max(0,i));
}
function report(source,rows) {
    const fast=source==='fast', data=segment(source==='wheels'?rows.filter(r=>!r.did):rows,fast);
    const out={source,count:data.length};
    if(!data.length) return out;
    out.from=data[0].at;
    out.to=data[data.length-1].at;
    if(source==='wheels') {
        const seen=new Set(), modes=new Set(), spreads=[];
        for(const r of data) {
            if(!finite(r.DBE4At) || seen.has(r.DBE4At) || !Array.isArray(r.wheels) ||
                r.wheels.length!==4 || !r.wheels.every(finite) || !Array.isArray(r.wheelQuality) ||
                r.wheelQuality.length!==4 || !r.wheelQuality.every(q=>q>50 && q<=100)) continue;
            seen.add(r.DBE4At);
            const spread=Math.max(...r.wheels)-Math.min(...r.wheels);
            spreads.push(spread);
            if(!out.peak || spread>out.peak.spread) out.peak={spread,at:r.DBE4At,wheels:r.wheels.slice()};
            if(finite(r.modeAt) && Math.abs(r.modeAt-r.DBE4At)<=1000 && [0,1,2,4].includes(r.modeCode))
                modes.add(r.modeCode);
        }
        out.frames=seen.size;
        out.typical=median(spreads);
        out.modes=Array.from(modes);
        return out;
    }
    const rear=fast?data.filter(r=>r.unit==='HSR'):data;
    const pairs=rear.filter(r=>finite(r.actual)&&finite(r.target));
    out.pairs=pairs.length;
    out.moving=pairs.filter(r=>r.speed>0).length;
    out.stationary=pairs.filter(r=>r.speed===0).length;
    out.intervals=median(rear.slice(1).map((r,i)=>fast?(r.cut?null:r.ms-rear[i].ms):r.at-rear[i].at).filter(finite));
    for(const r of pairs) {
        if(!out.peak || Math.abs(r.actual)>Math.abs(out.peak.actual)) out.peak=r;
        if(!finite(out.maxTarget) || Math.abs(r.target)>out.maxTarget) out.maxTarget=Math.abs(r.target);
    }
    if(fast) {
        out.gaps=rear.slice(1).filter(r=>r.cut).length;
        out.isolated=rear.length>1 && out.gaps===rear.length-1;
        // Count completed measurements only. Label the last with its actual
        // timestamp even if the latest live view no longer has a lag estimate.
        const events=pairs.filter(r=>!r.cut && finite(r.lagLow) && finite(r.lagHigh) &&
            r.lagLow>=0 && r.lagLow<=r.lagHigh && r.lagHigh>0);
        out.events=events.length;
        out.last=events[events.length-1];
    }
    return out;
}
module.exports={report};
