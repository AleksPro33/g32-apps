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
// A row is a time-aligned snapshot, not an assertion that all sensors replied
// simultaneously. Keep only the selected readings, never a full bus trace.
const aux={DB33:['actual','target'],DB57:['pinion','quality'],D7A4:['pressure','temperature']};
function offroadSample(s) {
    const row={at:s.at};
    if(Object.prototype.hasOwnProperty.call(aux,s.did)) {
        row.did=s.did;
        for(const k of aux[s.did]) row[k]=number(s[k]);
        return row;
    }
    for(const k of ['waitMs','readMs']) if(Number.isFinite(s[k])) row[k]=s[k];
    ['DBE4At','DC6DAt','DC6EAt','modeAt','modeCode','speed','reference','spread'].forEach(k=>{ row[k]=number(s[k]); });
    const sizes={wheels:4,wheelQuality:4,direction:5,speedCounts:5,ascBytes:3,fdrBytes:3};
    Object.keys(sizes).forEach(k=>{
        const n=sizes[k];
        row[k]=Array.from({length:n},(_,i)=>number(Array.isArray(s[k])?s[k][i]:null));
    });
    for(const k of ['DSC','DBE4','DC6D','DC6E']) {
        const e=s.errors && s.errors[k];
        if(typeof e==='string' && /^(NRC [0-9A-F]{1,2}|Нет ответа|Формат|Чужой ответ|Длина ответа|Канал занят|Другой вариант)$/.test(e)) {
            if(!row.errors) row.errors={};
            row.errors[k]=e;
        }
    }
    return row;
}
function steeringSample(s) {
    const row={at:s.at,unit:s.unit==='EPS'?'EPS':'HSR',cut:!!s.cut};
    if(Number.isFinite(s.waitMs)) row.waitMs=s.waitMs;
    if(row.unit==='HSR' && s.lagSame===true) row.lagSame=true;
    for(const k of ['run','ms','readMs','speed'].concat(row.unit==='EPS'?
        ['pinion','quality']:['actual','target','lagLow','lagHigh'])) row[k]=number(s[k]);
    return row;
}
class Archive {
    constructor(dir,kind) {
        this.offroad=kind==='offroad';
        this.dampers=kind===true;
        this.limit=this.offroad?720:this.dampers?1200:720;
        this.sample=this.offroad?offroadSample:this.dampers?damperSample:sample;
        this.file=path.join(dir,this.offroad?'offroad.json':this.dampers?'dampers.json':'chassis.json');
        this.steering=kind==='steering';
        if(this.steering) {
            this.limit=2000;
            this.sample=steeringSample;
            this.file=path.join(dir,'steering.json');
        }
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
        const general=!this.dampers && !this.offroad && !this.steering;
        if(general && last && s.at>=last.at && s.at-last.at<5000) return;
        const row=this.sample(s);
        if(general && !row.height.some(Number.isFinite) && !keys.slice(1).some(k=>Number.isFinite(row[k]))) return;
        if(this.offroad && !row.did) {
            if(!row.DBE4At && !row.DC6DAt && !row.DC6EAt && !row.modeAt && !row.errors) return;
            const prev=this.lastFrame || last;
            if(prev && prev.DBE4At===row.DBE4At && prev.modeCode===row.modeCode &&
                (!row.modeAt || row.modeAt-prev.at<5000) &&
                JSON.stringify(prev.errors)===JSON.stringify(row.errors) &&
                prev.DC6DAt===row.DC6DAt && prev.DC6EAt===row.DC6EAt) return;
            this.lastFrame=row;
        }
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
