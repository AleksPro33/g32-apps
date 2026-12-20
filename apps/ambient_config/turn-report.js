'use strict';
// Fixed-width, numeric diagnostic summary only. Deliberately omit paths,
// error strings, session IDs, times, settings and raw vehicle values.
const {known}=require('./turn-catalog');
const states=['ok','missing','denied','large','format','error','timeout'];
const issues=['none','timeout','read','subscription','service','offline'];
const services=['unknown','online','offline','error'];
const subscriptions=['unknown','skipped','pending','ok','failed'];
const first=['none','left','right','both','off','other'];
const index=(list,item)=>Math.max(0,list.indexOf(item));
function delivery(r){
    const a=r.access,e=a.firstEvent;
    const kind=!e?'none':e.side || (e.reason==='off'?'off':'other');
    return ''+index(services,a.service)+index(subscriptions,a.subscription)+index(first,kind)+hex(a.events||0);
}
function issue(r){
    const a=r.access;
    if(a.readError)return /timed out|timeout|позже 3000/i.test(a.readError)?1:2;
    if(a.failed)return 3;
    if(a.error)return 4;
    if(a.service==='error')return 4;
    return (a.service?a.service==='offline':a.available===false)?5:0;
}
const bit=(x,n)=>x?n:0;
const mask=r=>bit(r.access.events,1)+bit(r.access.reads,2)+bit(r.left,4)+bit(r.right,8)+bit(r.both,16);
const hex=n=>('000'+Math.min(4095,n).toString(16)).slice(-3).toUpperCase();
function encode(d,s){
    const rows=s.rows.concat({access:s.vehicle});
    const modes=values=>values.map(n=>n==null?'X':String(n)).join('');
    const buckets=[1,2,3,4].map(k=>d.candidates.filter(c=>c.kind===k).length);
    const stats=[s.fields.all.length,s.fields.seen,s.fields.changed.length].concat(buckets);
    const stalks=(s.stalks||[{},{}]).map(r=>String(index(subscriptions,r.subscription))+
        (bit(r.events,1)+bit(r.left,2)+bit(r.right,4)+bit(r.invalid,8)+bit(r.active,16)).toString(32).toUpperCase());
    return ['G32L','299',states.indexOf(d.status),modes(d.codes),modes(d.config),
        rows.map(r=>mask(r).toString(32).toUpperCase()).join(''),rows.map(issue).join(''),
        d.hints.join(''),stats.map(hex).join(''),bit(d.limited,1)+bit(s.fields.limited,2),
        rows.slice(0,2).map(delivery).join(''),stalks.join('')].join('/');
}
function decode(text){
    const schema=/^G32L\/29[56789]\/[0-6]\/[01357X]{5}\/[01357X]{5}\/[0-9A-V]{5}\/[0-5]{5}\/[0-4]{5}\/[0-9A-F]{21}\/[0-3](?:\/(?:[0-3][0-4][0-5][0-9A-F]{3}){2}(?:\/(?:[0-4][0-9A-V]){2})?)?$/;
    if(typeof text!=='string'||!schema.test(text))throw Error('Invalid G32L report');
    const p=text.split('/'),v=p[8].match(/.../g).map(x=>parseInt(x,16));
    if(p.length!==Math.min(12,10+(Number(p[1])-295)))throw Error('Invalid G32L version');
    const stalks=p[11]?require('./turn-stalk').fields.map((field,i)=>{
        const n=parseInt(p[11][2*i+1],32);
        return {field,subscription:subscriptions[p[11][2*i]],event:!!(n&1),left:!!(n&2),
            right:!!(n&4),invalid:!!(n&8),active:!!(n&16)};
    }):null;
    if(v[2]>v[1]||v[1]>v[0]||v[0]>1024||v.slice(3).reduce((a,b)=>a+b,0)>256||
        (p[2]==='0'?p[3].includes('X'):p[3]!=='XXXXX'))throw Error('Inconsistent report');
    const access=x=>x==='X'?null:{described:!!(+x&1),getter:!!(+x&2),notifier:!!(+x&4)};
    const types=['none','direction','timing','possible','hazards'];
    return {catalog:states[p[2]],stalks,catalogLimited:!!(p[9]&1),fieldsLimited:!!(p[9]&2),
        total:v[0],withValues:v[1],changed:v[2],alternatives:{direction:v[3],timing:v[4],possible:v[5],hazards:v[6]},
        sources:known.map(([iface,field],i)=>{
            const bits=parseInt(p[5][i],32);
            let delivery=null;
            if(p[10] && i<2){
                const group=p[10].slice(i*6,i*6+6);
                const events=parseInt(group.slice(3),16);
                if(!!events!==!!(bits&1) || (!events && group[2]!=='0'))throw Error('Invalid event count');
                delivery={service:services[group[0]],subscription:subscriptions[group[1]],
                    firstEvent:first[group[2]],events,eventLimit:events===4095};
            }
            return {iface,field,catalog:access(p[3][i]),installed:access(p[4][i]),
                delivery,
                event:!!(bits&1),read:!!(bits&2),left:!!(bits&4),right:!!(bits&8),both:!!(bits&16),
                error:issues[p[6][i]],hint:types[p[7][i]]};
        })};
}
module.exports={encode,decode,issue};
