'use strict';
// Fixed-width, numeric diagnostic summary only. Deliberately omit paths,
// error strings, session IDs, times, settings and raw vehicle values.
const {known}=require('./turn-catalog');
const states=['ok','missing','denied','large','format','error','timeout'];
const issues=['none','timeout','read','subscription','service','offline'];
function issue(r){
    const a=r.access;
    if(a.readError)return /timed out|timeout|позже 3000/i.test(a.readError)?1:2;
    if(a.failed)return 3;
    if(a.error)return 4;
    return a.available===false?5:0;
}
const bit=(x,n)=>x?n:0;
const mask=r=>bit(r.access.events,1)+bit(r.access.reads,2)+bit(r.left,4)+bit(r.right,8)+bit(r.both,16);
const hex=n=>('000'+Math.min(4095,n).toString(16)).slice(-3).toUpperCase();
function encode(d,s){
    const rows=s.rows.concat({access:s.vehicle});
    const modes=values=>values.map(n=>n==null?'X':String(n)).join('');
    const buckets=[1,2,3,4].map(k=>d.candidates.filter(c=>c.kind===k).length);
    const stats=[s.fields.all.length,s.fields.seen,s.fields.changed.length].concat(buckets);
    return ['G32L','295',states.indexOf(d.status),modes(d.codes),modes(d.config),
        rows.map(r=>mask(r).toString(32).toUpperCase()).join(''),rows.map(issue).join(''),
        d.hints.join(''),stats.map(hex).join(''),bit(d.limited,1)+bit(s.fields.limited,2)].join('/');
}
function decode(text){
    const schema=/^G32L\/295\/[0-6]\/[01357X]{5}\/[01357X]{5}\/[0-9A-V]{5}\/[0-5]{5}\/[0-4]{5}\/[0-9A-F]{21}\/[0-3]$/;
    if(typeof text!=='string'||!schema.test(text))throw Error('Invalid G32L/295 report');
    const p=text.split('/'),v=p[8].match(/.../g).map(x=>parseInt(x,16));
    if(v[2]>v[1]||v[1]>v[0]||v[0]>1024||v.slice(3).reduce((a,b)=>a+b,0)>256||
        (p[2]==='0'?p[3].includes('X'):p[3]!=='XXXXX'))throw Error('Inconsistent report');
    const access=x=>x==='X'?null:{described:!!(+x&1),getter:!!(+x&2),notifier:!!(+x&4)};
    const types=['none','direction','timing','possible','hazards'];
    return {catalog:states[p[2]],catalogLimited:!!(p[9]&1),fieldsLimited:!!(p[9]&2),
        total:v[0],withValues:v[1],changed:v[2],alternatives:{direction:v[3],timing:v[4],possible:v[5],hazards:v[6]},
        sources:known.map(([iface,field],i)=>{
            const bits=parseInt(p[5][i],32);
            return {iface,field,catalog:access(p[3][i]),installed:access(p[4][i]),
                event:!!(bits&1),read:!!(bits&2),left:!!(bits&4),right:!!(bits&8),both:!!(bits&16),
                error:issues[p[6][i]],hint:types[p[7][i]]};
        })};
}
module.exports={encode,decode,issue};
