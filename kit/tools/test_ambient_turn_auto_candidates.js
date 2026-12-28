'use strict';
const assert=require('assert');
const {analyseAuto}=require('../../apps/ambient_config/turn-auto-candidates');
function sample(order,step,offset,period){
    const rows=[];
    let t=0;
    for(const mode of order){
        const stage=mode==='hazard'?'neutral':mode;
        const both=mode==='hazard'||mode==='both';
        const cycle=both?period||640:640;
        for(const src of ['bdc','fl','fr']){
            for(let dt=0;dt<4000;dt+=step){
                const lit=Number((dt+43)%cycle<cycle/2);
                const left=both||stage==='left'?lit:0;
                const right=both?Number((dt+43+offset)%cycle<cycle/2):stage==='right'?lit:0;
                rows.push({src,t,stage,values:src==='bdc'?
                    [left,1-right,both?lit:0,lit,stage==='left'?lit:0,dt%17,0,Number(dt===0)]:
                    [src==='fl'?left*95:right*75]});
                t+=step;
            }
        }
    }
    return rows;
}
const order=['left','right','neutral','hazard','neutral'];
for(const step of [160,177,200,219,240]){
    for(const stages of [order,['right','neutral','left','hazard']]){
        const rows=sample(stages,step,0);
        const hits=analyseAuto(rows);
        assert.deepStrictEqual(hits.map(h=>[h.src,h.index,h.side,h.hazard]),[
            ['bdc',0,'left','paired'],['bdc',1,'right','paired'],
            ['fl',0,'left',null],['fr',0,'right',null]
        ]);
        assert(hits.every(h=>Math.abs(h.period-640)<45 && h.repeatEdges>=7));
        assert.strictEqual(hits[1].baseline,1);
    }
}
const explicit=analyseAuto(sample(['right','both','left'],200,0));
assert(explicit.every(h=>h.hazard==='both'));
assert(explicit.some(h=>h.index===2 && h.side==='both'));
const unpaired=analyseAuto(sample(order,200,320));
assert.strictEqual(unpaired.length,4);
assert(unpaired.every(h=>h.hazard===null));
assert(analyseAuto(sample(['hazard','left','right'],200,0)).every(h=>!h.hazard));
const neutral=sample(order,200,0);
neutral.forEach(r=>{if(r.stage==='neutral' && r.src==='bdc')r.values[1]=1;});
assert(analyseAuto(neutral).every(h=>!h.hazard));
assert.deepStrictEqual(analyseAuto(sample(order,200,0,950)),[]);
for(const remove of ['left','right','hazard']){
    assert.deepStrictEqual(analyseAuto(sample(order.filter(s=>s!==remove),200,0)),[]);
}
const rows=sample(['left','right','hazard'],200,0);
assert.deepStrictEqual(analyseAuto(rows.filter((r,i)=>r.stage!=='neutral'||i%5)),[]);
const jump=rows.map(r=>Object.assign({},r,{values:[Number(r.t===200 || r.t===24600)]}));
assert.deepStrictEqual(analyseAuto(jump),[]);
assert.deepStrictEqual(analyseAuto(rows.slice().reverse()),[]);
assert.deepStrictEqual(analyseAuto([null,{}, {src:'bdc',stage:'left'}]),[]);
assert.deepStrictEqual(analyseAuto(null),[]);
console.log('automatic turn candidates: OK');
