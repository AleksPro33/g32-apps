'use strict';
const fs=require('fs'), path=require('path');
const keys=['speed','pinion','actual','target','pressure','temperature'];
const number=v=>Number.isFinite(v)?v:null;
function sample(s) {
    const row={at:s.at};
    keys.forEach(k=>{ row[k]=number(s[k]); });
    row.height=[0,1,2,3].map(i=>number(s.height && s.height[i]));
    return row;
}
function damperSample(s) {
    const row={at:s.at,speed:number(s.speed)};
    ['current','set','mode'].forEach(k=>{
        row[k]=[0,1,2,3].map(i=>number(Array.isArray(s[k])?s[k][i]:null));
    });
    return row;
}
class Archive {
    constructor(dir,dampers) {
        this.dampers=!!dampers;
        this.limit=dampers?1200:720;
        this.sample=dampers?damperSample:sample;
        this.file=path.join(dir,dampers?'dampers.json':'chassis.json');
        this.rows=[]; this.dirty=false; this.lastWrite=0; this.error='';
        try {
            if(fs.statSync(this.file).size>500000) throw Error();
            const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));
            if(saved.version!==1 || !Array.isArray(saved.rows)) throw Error();
            this.rows=saved.rows.slice(-this.limit).filter(s=>s && Number.isSafeInteger(s.at) && s.at>0).map(this.sample);
        } catch(e) { if(e.code!=='ENOENT') this.error='Архив не прочитан'; }
    }
    add(s) {
        if(s.demo || s.reason || this.error==='Архив не прочитан') return;
        const last=this.rows[this.rows.length-1];
        if(!this.dampers && last && s.at>=last.at && s.at-last.at<5000) return;
        const row=this.sample(s);
        if(!this.dampers && !row.height.some(Number.isFinite) && !keys.slice(1).some(k=>Number.isFinite(row[k]))) return;
        this.rows.push(row);
        if(this.rows.length>this.limit) this.rows.shift();
        this.dirty=true;
        if(!this.lastWrite || s.at<this.lastWrite || s.at-this.lastWrite>=30000) this.flush();
    }
    flush() {
        if(!this.dirty) return;
        this.lastWrite=Date.now();
        try {
            fs.writeFileSync(this.file+'.new',JSON.stringify({version:1,rows:this.rows}));
            fs.renameSync(this.file+'.new',this.file);
            this.dirty=false;
            this.error='';
        } catch(e) { this.error='Ошибка записи'; }
    }
}
// Only adjacent stationary samples separated by a recording gap.
// The gap does not imply the car remained parked or was on level ground.
function compare(rows) {
    const complete=r=>r.speed===0 && r.height.length===4 && r.height.every(Number.isFinite);
    for(let i=rows.length-1;i>0;i--) {
        const a=rows[i-1], b=rows[i];
        if(b.at-a.at>=900000 && complete(a) && complete(b)) return [a,b];
    }
    return [];
}
module.exports={Archive,sample,damperSample,compare};
