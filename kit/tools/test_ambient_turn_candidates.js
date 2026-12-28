'use strict';
const assert=require('assert');
const {analyse}=require('../../apps/ambient_config/turn-candidates');

function experiment(step,hazardPeriod){
    const rows=[];
    let t=0;
    for(const stage of ['base','left','right','both','off']){
        const active=stage==='both';
        const period=active?hazardPeriod:638;
        const duration=stage==='base'||stage==='off'?step*3:5000;
        for(let dt=0;dt<duration;dt+=step){
            const lit=Number((dt+97)%period<period/2);
            const left=(active || stage==='left')?lit:0;
            const right=(active || stage==='right')?lit:0;
            rows.push({src:'bdc',t,stage,values:[
                left,1-right,active?lit:0,dt%16,lit,stage==='left'?lit:0,
                left?1+(dt%7):0,0
            ]});
            const values=new Array(24).fill(0);
            values[22]=left*95;
            rows.push({src:'fl',t:t+7,stage,values});
            t+=step;
        }
    }
    return rows;
}
for(const step of [150,187,200,219,240]){
    const rows=experiment(step,638);
    const result=analyse(rows);
    assert.deepStrictEqual(result.map(c=>[c.src,c.index,c.side]),[
        ['bdc',0,'left'],['bdc',1,'right'],['bdc',2,'both'],['fl',22,'left']
    ]);
    result.forEach(c=>assert(Math.abs(c.period-638)<35 && c.bothEdges>=7));
    assert(result[1].baseline===1 && result[1].active===0);
}
const rows=experiment(200,638);
for(const s of ['left','right','both','base','off']){
    assert.deepStrictEqual(analyse(rows.filter(r=>r.stage!==s)),[]);
}
assert.deepStrictEqual(analyse(rows.slice().reverse()),[]);
assert.deepStrictEqual(analyse(rows.map(r=>r.stage==='off'?Object.assign({},r,{values:r.values.map(x=>x+1)}):r)),[]);
assert.deepStrictEqual(analyse(rows.filter((r,i)=>r.stage!=='both'||i%4<2)),[]);
assert(analyse(rows.filter((r,i)=>i!==12)).some(c=>c.src==='bdc' && c.side==='left'));
assert(!analyse(experiment(200,910)).some(c=>c.side!=='both'));
// An isolated burst ending halfway through the hazard stage is insufficient.
const partial=experiment(200,638);
const start=partial.find(r=>r.stage==='both').t;
for(const r of partial){
    if(r.stage==='both' && r.t-start>=2400)r.values.fill(0);
}
assert.deepStrictEqual(analyse(partial),[]);
const wrong=experiment(200,638).filter(r=>r.src==='bdc');
wrong.find(r=>r.stage==='right').values[0]=1;
assert(!analyse(wrong).some(c=>c.index===0));
const short=experiment(200,638);
short[1].values.pop();
assert(!analyse(short).some(c=>c.src==='fl'));
assert.deepStrictEqual(analyse([null,{}, {src:'bdc',stage:'base'}]),[]);
assert.deepStrictEqual(analyse([]),[]);
console.log('turn candidates: OK');
