'use strict';
// A single fixed-schema QR. No raw payloads, timestamps, positions or user settings.
const {items}=require('./capability-map');
const {AXES}=require('./comfort-probe');
const states=['idle','snapshot','denied','offline','timeout','lost','invalid','busy','stationary','expired','waiting','silent','empty','error','ok'];
const catalog=['ok','missing','denied','large','format','error','timeout'];
function digit(v){return v.toString(32).toUpperCase();}
function group(list){return list.map(digit).join('');}
function hex(n){return ('0'+n.toString(16)).slice(-2).toUpperCase();}
function encode(d){
    const c=d.comfort, sides=c.sides||[];
    const side=s=>s?digit(states.indexOf(s.state))+hex(s.axes)+hex(s.counts):'00000';
    return ['G32/082',digit(catalog.indexOf(d.catalog)),group(d.codes),group(d.config.slice(0,14)),
        group(d.seen.slice(0,14)),digit(d.hints),digit(states.indexOf(c.state))+digit(d.cached?1:0)+
        digit((c.wheel?1:0)+(c.exitInfo?2:0))+side(sides[0])+side(sides[1])].join('/');
}
function decode(s){
    const p=s.split('/'), part=(v,i)=>parseInt(v[i],32);
    if(p.length!==8||p[0]!=='G32'||!['060','070','080','081','082'].includes(p[1])||!p.slice(2).every(t=>/^[0-9A-V]+$/.test(t))||
        p[2].length!==1||!catalog[part(p[2],0)]||p[3].length!==items.length||!/^[0-7]{14}$/.test(p[4])||
        !/^[0-2]{14}$/.test(p[5])||!/^[0-9A-F]$/.test(p[6])||!/^[0-9A-E][01][0-3][0-9A-E][0-9A-F]{4}[0-9A-E][0-9A-F]{4}$/.test(p[7]))
        throw Error('Invalid G32 report');
    const c=p[7], names=b=>AXES.filter((_,i)=>b&(1<<i));
    const side=i=>({state:states[part(c,i)],axes:names(parseInt(c.slice(i+1,i+3),16)),
        counters:names(parseInt(c.slice(i+3,i+5),16))});
    const flags=n=>['described','getter','notifier','setter','method'].filter((_,i)=>n&(1<<i));
    return {catalog:catalog[part(p[2],0)],hints:part(p[6],0),comfort:{state:states[part(c,0)],cached:c[1]==='1',
        wheelReported:!!(part(c,2)&1),exitInfo:!!(part(c,2)&2),driver:side(3),passenger:side(8)},
        fields:items.map(([iface,name],i)=>({iface,name,catalog:flags(part(p[3],i)),
            app:i<14?flags(part(p[4],i)):null,reply:i<14?['none','received','recognized'][part(p[5],i)]:null}))};
}
module.exports={encode,decode};
