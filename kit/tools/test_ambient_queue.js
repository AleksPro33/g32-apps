'use strict';
// Deliberately stall the same channel used by the colour picker. No sockets or BMW services.
const assert=require('assert');
const {Lights}=require('../../apps/ambient_config/lights');
const {message}=require('../../apps/ambient_config/light-status');
const log={info(){},warn(){}};
const refusal='transport refused: APP_REQUEST_TEMPORARILY_NOT_ACCEPTED';
const scene=rgb=>({kind:'solid',upper:{rgb,bright:80},lower:{rgb,bright:60}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
let checks=0;
function eq(a,b){assert.deepStrictEqual(a,b); checks++;}
function rig(){
    let now=1000;
    const queue=[], history=[];
    const diag={physical(target,sid,bytes,timeout,accept,opts){
        eq(queue.length,0);
        const item={sid,bytes,opts};
        history.push(item);
        return new Promise((resolve,reject)=>queue.push({item,resolve,reject}));
    }};
    const l=new Lights({diag,log,now:()=>now,known:[{bus:0,nad:1,name:'Driver front door top',part:'upper'}]});
    const reply=async val=>{
        const q=queue.shift();
        if (typeof val==='string') q.reject(new Error(val));
        else q.resolve(val);
        await tick();
    };
    return {l,history,queue,reply,advance:ms=>{ now+=ms; l._kick(); }};
}
async function test(){
    const a=rig();
    a.l.show(scene([90,20,20]));
    eq(a.history[0].opts.maxRetries,0);
    a.l.show(scene([80,70,50]));
    await a.reply(refusal);
    eq(a.l.status.last,{at:1000,op:'write',bus:0,code:'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED'});
    eq(a.l.notice,'Канал занят. Изменение цвета не подтверждено');
    a.l.show(scene([20,40,90]));
    a.advance(99);eq(a.history.length,1);
    a.advance(1);eq(a.history[1].bytes.slice(5,8),[20,40,90]);
    await a.reply([0x6e]);
    eq(a.l.notice,null);eq(a.l.status.count,1);eq(a.l.status.busyCount,1);
    eq(a.l.writes,1);a.l.stop();
    const b=rig();
    b.l.show(scene([90,20,20]));
    const one=b.l.find(), two=b.l.find();
    eq(one===two,true);eq(b.history.length,1);
    await b.reply([0x6e]);
    eq(b.history[1].sid,0x22);
    b.l.show(scene([10,90,30]));eq(b.history.length,2);
    await b.reply(refusal);await one;
    eq(b.l.status.last.op,'read');eq(b.history[2].sid,0x2e);
    eq(b.history[2].bytes.slice(5,8),[10,90,30]);
    await b.reply([0x6e]);eq(b.l.notice,null);b.l.stop();
    const c=rig();
    c.l.show(scene([30,60,90]));
    for(const ms of [100,200,400,10000]){
        await c.reply([0x7f,0x2e,0x21]);c.advance(ms-1);eq(c.queue.length,0);c.advance(1);
    }
    eq(c.l.status.busyCount,4);eq(c.history.length,5);
    await c.reply([0x6e]);eq(c.l.error,null);
    c.l.carColour();await c.reply(refusal);eq(c.l.status.last.op,'release');
    c.advance(100);eq(c.history[6].bytes[3],0);
    await c.reply([0x6e]);eq(c.l._last.size,0);c.l.stop();
    const d=rig();
    d.l.show(scene([20,30,40]));await d.reply(refusal);
    d.l.carColour();d.advance(200);eq(d.history.length,1);d.l.stop();
    const e=rig();
    e.l.show(scene([20,30,40]));await e.reply(refusal);
    await e.l.hold('other',true);e.advance(500);eq(e.history.length,1);
    await e.l.hold('other',false);eq(e.history.length,2);
    await e.reply([0x6e]);e.l.stop();
    const f=rig();
    f.l.show(scene([70,80,90]));await f.reply(refusal);
    f.l.stop();f.advance(500);eq(f.history.length,1);
    // Busy while a profile write is in flight: retry only the latest phase,
    // then restore the latest background rather than replaying obsolete hues.
    const g=rig(), green=[0,230,60];
    g.l.lights.push({bus:0,nad:2,name:'Driver front door bottom',part:'lower'});
    g.l.show(scene([90,40,30]));
    let on=true;
    g.l.overlay('turn',l=>l.nad===1,()=>({rgb:on?green:[0,0,0],bright:on?100:0}),true);
    await g.reply(refusal);
    g.l.show(scene([30,60,90]));g.advance(100);
    eq(g.history[1].bytes.slice(2,3),[1]);eq(g.history[1].bytes.slice(5,8),green);
    await g.reply(refusal);
    on=false;g.l.turnEdge();g.advance(200);
    eq(g.history[2].bytes[4],0);eq(g.history[2].bytes[2],1);
    await g.reply([0x6e]);eq(g.queue.length,0);
    g.l.show(scene([70,20,90]));eq(g.history.length,3);
    g.l.overlay('turn',null);
    eq(g.history[3].bytes[2],1);eq(g.history[3].bytes.slice(5,8),[70,20,90]);
    await g.reply([0x6e]);eq(g.history[4].bytes[2],2);
    await g.reply([0x6e]);eq(g.queue.length,0);g.l.stop();
    // A long turn can renew an animation's short-lived physical colour
    // without leaking a new animation frame onto the bus.
    const h=rig();
    h.l.lights.push({bus:0,nad:2,name:'Driver front door bottom',part:'lower'});
    h.l._last.set(h.l.lights[1],{rgb:[20,40,60],bright:45,hold:5,at:1000});
    h.l.overlay('turn',l=>l.nad===1,()=>({rgb:green,bright:100}),true);
    h.l.show(Object.assign(scene([30,60,90]),{kind:'wave'}));
    await h.reply([0x6e]);h.advance(2900);eq(h.queue.length,0);
    h.advance(101);eq(h.history[1].bytes[2],1);await h.reply([0x6e]);
    eq(h.history[2].bytes[2],2);eq(h.history[2].bytes.slice(4,8),[45,20,40,60]);
    await h.reply([0x6e]);h.l.overlay('turn',null);
    eq(h.history[3].bytes[2],0);eq(h.l.scene.kind,'wave');h.l.stop();
    await h.reply([0x6e]);
    // A delayed BUSY from a superseded whole-bus release must not requeue it.
    const i=rig();
    i.l.show(scene([90,40,30]));await i.reply([0x6e]);
    i.l.carColour();eq(i.history[1].bytes[3],0);
    i.l.overlay('turn',l=>l.nad===1,()=>({rgb:green,bright:100}),true);
    await i.reply(refusal);i.advance(100);
    eq(i.history[2].bytes[2],1);eq(i.history[2].bytes.slice(5,8),green);
    await i.reply([0x6e]);eq(i.queue.length,0);
    i.l.overlay('turn',null);eq(i.history[3].bytes[3],0);
    await i.reply([0x6e]);i.l.stop();
    eq(message('no answer from the body module','write'),'Нет ответа от блока подсветки');
    eq(message(refusal,'read').includes('Канал занят'),true);
    eq(message('internal: secret','write').includes('secret'),false);
    console.log('ambient queue: '+checks+' checks passed');
}
test().catch(err=>{console.error(err);process.exit(1);});
