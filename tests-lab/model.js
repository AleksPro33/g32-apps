'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {Experiment,results,order,limit,fresh,duration}=require('../apps/g32_lab/experiment');
const journal=require('../apps/g32_lab/journal');
const eq=assert.deepStrictEqual;

function trial(mode) {
    const e=new Experiment('rear',100);
    e.rec.id=1;
    let t=100;
    const answer=(i,v)=>e.accept(i,v,'read',t);
    const all=()=>[0,1,2,3].forEach(i=>answer(i,0));
    assert(!e.mark());
    for(let n=0;n<7;n++){
        const side=order[n];
        if(n===0&&mode==='late') [1,2,3].forEach(i=>answer(i,0));
        else all();
        assert(e.mark());
        assert(!e.mark());assert(!e.confirm(3));
        t+=100;
        if(mode==='drop'&&n===0)e.status(0,'offline',t);
        if(mode==='bad'&&n===0)answer(0,false);
        const change=i=>{answer(i,3);t+=100;answer(i,0);};
        if(side==='L')change(mode==='swap'?3:2);
        if(side==='R')change(mode==='swap'?2:3);
        if(side==='-'&&mode==='noise')change(2);
        if(side==='R'&&mode==='both')change(2);
        if(side!=='-'&&mode==='mirror'&&side==='L')change(0);
        t+=side==='-'?5000:1200;
        all();
        if(n===0&&mode==='return')answer(2,1);
        const review=t;
        t+=3000;
        if(mode!=='silent'||n!==1){
            if(mode==='return'&&n===0)[0,1,3].forEach(i=>answer(i,0));
            else all();
        }
        e.advance(t);
        assert(!e.confirm(side==='-'?3:null,review-100));
        assert(e.confirm(side==='-'?null:mode==='wrong'&&n===0?2:3,review));
    }
    assert(e.closed);assert(!e.mark());assert(journal.valid(e.rec));
    return e.rec;
}
const sample=trial('clean'),sides=r=>results(r).map(x=>x.side);
eq(sides(sample),[null,null,'L','R']);
eq(sides(trial('swap')),[null,null,'R','L']);
eq(sides(trial('mirror')),['L',null,'L','R']);
for(const mode of ['late','drop','bad','silent','return','both','wrong','noise']){
    const result=results(trial(mode))[['late','drop','bad'].includes(mode)?0:2];
    eq(result.side,null);
    eq(result.reason,({noise:'Реакция в паузе',wrong:'Сверить ступени',both:'Обе стороны'})[mode]||'Нет данных');
}
const e=new Experiment('front',0);
e.rec.id=2;e.accept(0,1,'event',0);assert(e.mark());
e.advance(fresh+1);eq(e.rows[0].value,null);eq(e.rec.trace[1],[fresh+1,0,null,'gap']);
assert(!e.canConfirm());
assert(!e.ready());assert(e.restart());e.accept(0,0,'read',9000);assert(e.mark());
e.accept(0,3,'read',8000);eq(e.time,9000);e.advance(duration);eq(e.rec.state,'timeout');
eq(sides(e.rec),[null,null,null,null]);assert(journal.valid(e.rec));
const rear=new Experiment('rear',0);
[0,1,3].forEach(i=>rear.accept(i,0,'read',0));
assert(!rear.mark());rear.accept(2,0,'read',0);assert(rear.mark());
rear.status(2,'offline',500);rear.accept(2,0,'read',2000);
assert(!rear.confirm(0,1000));assert(rear.restart());assert(rear.mark());
const noisy=new Experiment('rear',0);noisy.rec.id=3;
for(let i=0;i<limit+20;i++)noisy.accept(0,i%4,'event',i);
eq(noisy.rec.trace.length,limit);eq(noisy.rec.state,'full');assert(journal.valid(noisy.rec));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-lab-test-'));
let history=journal.open(dir);eq(history.next(),1);
for(let id=1;id<=25;id++)assert(history.save(Object.assign({},sample,{id})));
history=journal.open(dir);eq(history.next(),26);
eq(history.list().length,20);eq(history.list()[19].id,6);eq(sides(history.list()[0]),sides(sample));
assert(history.save(Object.assign({},e.rec,{id:25})));eq(history.list()[1].id,24);
assert(!history.save(Object.assign({},sample,{trace:[[0,1,'secret','read']]})));
const file=path.join(dir,'g32-lab-v1.json');
const empty={id:26,elapsed:100,trace:[],steps:[],pair:'front',state:'stopped',version:1};
assert(!history.save(empty));
fs.writeFileSync(file,JSON.stringify([empty,sample]));
history=journal.open(dir);eq(history.list(),[sample]);eq(history.next(),27);
eq(JSON.parse(fs.readFileSync(file,'utf8')),[empty,sample]);
fs.writeFileSync(file,'broken');
history=journal.open(dir);assert(history.warning());assert(!history.save(sample));
eq(fs.readFileSync(file,'utf8'),'broken');eq(history.list().length,1);
console.log('OK: attribution, negative controls, dropouts, bounds, restart, journal retention and recovery.');
