'use strict';
// A single fixed-schema QR. No raw payloads, timestamps, positions or user settings.
const {items}=require('./capability-map');
const {FRESH_SECONDS}=require('./monitor');
const {AXES}=require('./comfort-probe');
const states=['idle','snapshot','denied','offline','timeout','lost','invalid','busy','stationary','expired','waiting','silent','empty','error','ok'];
const catalog=['ok','missing','denied','large','format','error','timeout'];
const inputs=['none','controller','locked','test-down','test-release','test-cancel','manual-touch'];
const outcomes=['none','released','limit','busy','returning','fault','unsafe','invalid','changed','timeout','lost'];
const modes=['unknown','manual','AUTO','stale'];
const rear=['missing','received','recognized','stale'];
// A closed vocabulary only. Do not copy raw values, error strings or positions.
function check(s,evidence){
    const e=evidence||{},f=e.feedback;
    const modeCodes=s.modes.map(v=>s.modeAge>=FRESH_SECONDS?3:Math.max(0,modes.indexOf(v)));
    const rearCodes=s.rear.map(r=>!s.online||!r.data?0:r.stale?3:r.data.known?2:1);
    const flags=(e.blocked?8:0)|(f&&f.sent?1:0)|(f&&f.reported?2:0)|(f&&f.shifted?4:0);
    return group(rearCodes.concat(modeCodes,inputs[e.input]?e.input:0,
        f?Math.max(0,outcomes.indexOf(f.outcome)):0,flags,f?f.index+1:0,f?AXES.indexOf(f.axis)+1:0,
        s.modeAge===null?0:1+Math.min(s.modeAge,29)));
}
function digit(v){return v.toString(32).toUpperCase();}
function group(list){return list.map(digit).join('');}
function hex(n){return ('0'+n.toString(16)).slice(-2).toUpperCase();}
function encode(d){
    const c=d.comfort, sides=c.sides||[];
    const side=s=>s?digit(states.indexOf(s.state))+hex(s.axes)+hex(s.counts):'00000';
    return ['G32/090',digit(catalog.indexOf(d.catalog)),group(d.codes),group(d.config.slice(0,14)),
        group(d.seen.slice(0,14)),digit(d.hints),digit(states.indexOf(c.state))+digit(d.cached?1:0)+
        digit((c.wheel?1:0)+(c.exitInfo?2:0))+side(sides[0])+side(sides[1]),d.check].join('/');
}
function decode(s){
    const p=s.split('/'), part=(v,i)=>parseInt(v[i],32);
    const extended=p[1]==='090';
    if(p.length!==(extended?9:8)||p[0]!=='G32'||!['060','070','080','081','082','090'].includes(p[1])||!p.slice(2).every(t=>/^[0-9A-V]+$/.test(t))||
        (extended&&!/^[0-3]{4}[0-6][0-9A][0-9A-F][0-2][0-5][0-9A-U]$/.test(p[8]))||
        p[2].length!==1||!catalog[part(p[2],0)]||p[3].length!==items.length||!/^[0-7]{14}$/.test(p[4])||
        !/^[0-2]{14}$/.test(p[5])||!/^[0-9A-F]$/.test(p[6])||!/^[0-9A-E][01][0-3][0-9A-E][0-9A-F]{4}[0-9A-E][0-9A-F]{4}$/.test(p[7]))
        throw Error('Invalid G32 report');
    const c=p[7], names=b=>AXES.filter((_,i)=>b&(1<<i));
    const side=i=>({state:states[part(c,i)],axes:names(parseInt(c.slice(i+1,i+3),16)),
        counters:names(parseInt(c.slice(i+3,i+5),16))});
    const flags=n=>['described','getter','notifier','setter','method'].filter((_,i)=>n&(1<<i));
    const result={catalog:catalog[part(p[2],0)],hints:part(p[6],0),comfort:{state:states[part(c,0)],cached:c[1]==='1',
        wheelReported:!!(part(c,2)&1),exitInfo:!!(part(c,2)&2),driver:side(3),passenger:side(8)},
        fields:items.map(([iface,name],i)=>({iface,name,catalog:flags(part(p[3],i)),
            app:i<14?flags(part(p[4],i)):null,reply:i<14?['none','received','recognized'][part(p[5],i)]:null}))};
    if(extended){
        const a=p[8],b=part(a,6);
        result.check={rear:[rear[a[0]],rear[a[1]]],modes:[modes[a[2]],modes[a[3]]],
            modeAgeSeconds:a[9]==='0'?null:a[9]==='U'?'29+':part(a,9)-1,
            lastInput:inputs[a[4]],lastAttempt:outcomes[part(a,5)],sent:!!(b&1),
            motionReported:!!(b&2),sensorChanged:!!(b&4),blocked:!!(b&8),
            side:['none','driver','passenger'][a[7]],axis:AXES[a[8]-1]||null};
    }
    return result;
}
module.exports={encode,decode,check};
