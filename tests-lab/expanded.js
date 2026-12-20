'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const eq=assert.deepStrictEqual,base=1700000000000;
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'lab-six-'));
const root='../dist/g32_lab/source/javascript/';
const {create}=require(root+'poll'),archive=require(root+'health'),log=require(root+'inspection');
const passive=require(root+'passive'),brakes=require(root+'brakes');
function scheduler(){
    let t=0,active=true,record=true,age,result,records=[],calls=[];
    const drivers=[0,1].map(id=>({create(ctx,valid,done){
        return {start(plan){
            assert(valid());calls.push({id,plan});result=done;return true;
        },cancel(){}};
    }}));
    const trips={recording:()=>record,health:()=>({age:{atf:age}}),diagnostic:r=>records.push(r)};
    const panel=require(root+'suite').dpfPanel;
    const io={statSync:()=>({isFile:()=>true,size:112}),readFileSync:p=>p.endsWith('dpf.json')?
        '{"userId":"12345"}':p.endsWith('package.json')?'{"name":"dpf"}':'{"regenClusterPanel":true}'};
    eq(panel(io),true);eq(panel({}),null);
    let conflict=true;
    const h=create({},trips,()=>active,()=>{},()=>t,drivers,()=>conflict);
    h.press(false,true);eq(calls,[]);assert(!h.state.auto);conflict=false;
    const tick=n=>{t+=n;h.tick();};
    tick(1);eq(calls,[]);
    h.press(false,true);eq(calls[0],{id:0,plan:{dde:true,egs:true}});
    tick(1000);assert(h.busy());result({dde:'ok',egs:'ok',values:{atf:52,soot:4}});
    assert(records[0].auto);age=8000;tick(58999);eq(calls.length,1);tick(1);
    eq(calls[1].plan,{dde:true,egs:false});
    result({dde:'unknown',values:{}});tick(60000);eq(calls.length,2);
    age=61000;tick(60000);eq(calls[2].plan,{dde:false,egs:true});
    result({egs:'offline',values:{}});tick(60000);assert(!h.state.auto);eq(calls.length,3);
    h.press(true,true);eq(calls[3],{id:1,plan:{battery:true}});
    result({battery:'ok',values:{voltage:13.88}});tick(60000);eq(calls[4].id,1);
    active=false;tick(1);assert(!h.busy()&&!h.state.auto);
    result({battery:'ok',values:{voltage:19}});eq(records.length,4);
    active=true;h.press(true,true);record=false;tick(1);assert(!h.state.auto);
    record=true;h.press(false,true);h.press(false,true);assert(!h.busy()&&!h.state.auto);
    h.press(false,false);result({dde:'partial',egs:'ok',values:{atf:40}});assert(!records[4].auto);
    h.press(false,true);result({dde:'ok',egs:'unknown',values:{soot:5}});tick(121000);assert(!h.state.auto);
}
async function retention(){
    let t=0;
    const dir=tmp(),db=archive.create(dir,()=>t,()=>base+t);await db.ready;
    const sample=(regen,soot)=>assert(db.diagnostic({auto:true,dde:'ok',egs:'ok',values:{
        regen,soot,atf:48,ash:0,average:673.12,since:40}}));
    for(let i=0;i<1440;i++){
        sample(0,i/100);
        assert(db.diagnostic({auto:true,battery:'ok',values:{voltage:12.123}}));
        t+=60000;
    }
    const before=db.snapshot();eq(before.rows.length,24);
    eq(before.rows[0].values.soot,[14.39,13.8,14.39,3540000,60,59]);
    eq(before.rows[0].values.voltage[4],60);eq(before.state.atfEgs,'seen');
    sample(0,20);t+=60000;sample(2,22);t+=60000;sample(0,3);
    assert(db.diagnostic({auto:true,battery:'unknown',values:{}}));
    eq(db.snapshot().state.voltage,'unknown');eq(db.snapshot().state.soot,'seen');
    assert(db.close());const other=archive.create(dir,()=>t,()=>base+t);await other.ready;
    const data=other.snapshot();eq(data.skipped,0);eq(data.rows.length,27);
    eq(data.rows.slice(0,3).map(r=>r.values.regen[0]),[0,2,0]);
    eq(data.recent.voltage.values.voltage[0],12.123);
}
async function getter(){
    const f=brakes.fields[0],readings={};let handler,reply,visible=true;
    const list=n=>[{cBSIdentifier:2,cBSServiceName:'Передние колодки',cBSColor:3,cBSServiceWay:n+' км'}];
    const rx=passive.create({
        loadConfig:()=>({fields:{[f.field]:{notifier:1,getter:1}}}),
        async watch(name,id,h){
            if(name!==f.iface)return {};
            handler=h[f.field];return {shutdown(){},proxy:{getValue:()=>new Promise(r=>{reply=r;})}};
        }
    },(k,v)=>{readings[k]=v;},()=>{},()=>brakes.fields);
    await rx.start();
    async function read(before,n){
        const p=rx.refreshBrakes(()=>visible);await Promise.resolve();before();reply(list(n));await p;
    }
    await read(()=>{},1000);eq(readings.brakeFrontKm,1000);
    await read(()=>handler(list(700)),900);eq(readings.brakeFrontKm,700);
    await read(()=>{visible=false;},500);eq(readings.brakeFrontKm,700);
    await rx.stop();
}
function logs(){
    const dir=tmp(),f=path.join(dir,'lab-inspections.json');
    const init=()=>log.create(dir,()=>({age:{},recent:{}}),()=>base);
    const doc=init(),act=doc.act;
    function enter(i,n){act('input'+i);for(const d of String(n))act(d==='-'?'sign':d==='.'?'decimal':'num'+d);}
    act('inspect');act('newLog');act('saveLog');assert(!fs.existsSync(f));
    enter(0,300000);act('changed');
    [6,7,8,7.5,10,2].forEach((v,i)=>enter(i+1,v));act('saveLog');
    const rows=()=>JSON.parse(fs.readFileSync(f,'utf8')).rows;
    assert(log.summary(rows()[0]).includes('50 %'));
    act('axle');act('newLog');enter(2,5);act('saveLog');
    assert(!log.summary(rows()[0]).includes('%'));eq(rows()[0].kind,'rear');
    act('leaveLog');act('testBattery');act('newLog');enter(1,12.473);enter(2,-7.3);enter(3,-5);enter(4,101);
    act('saveLog');eq(rows().length,2);act('erase');act('saveLog');
    eq(rows()[0].v,[null,12.473,-7.3,-5,10]);eq(rows().length,3);
    const report=require('../tools/g32-health-export').report([dir,dir]);
    eq(report.inspections,3);eq(report.damaged,0);
    assert(report.tsv.includes('Замена комплекта')&&report.tsv.includes('-7,3')&&report.tsv.includes('Вручную'));
    const reboot=init();reboot.act('inspect');let text=[];
    reboot.draw({txt:v=>text.push(v),button(){},box(){}},()=>'-');
    assert(text.some(v=>v.includes('50 %')));
    fs.writeFileSync(f,'corrupt');const bad=init();
    for(const k of ['inspect','newLog','changed','saveLog'])bad.act(k);
    eq(fs.readFileSync(f,'utf8'),'corrupt');
}
(async()=>{
    scheduler();logs();await getter();await retention();
    console.log('Lab 0.6: one scheduler, per-ECU profiles, ATF freshness, sleep, stop, CBS getter races, workshop log and 1440 polls / 24 buckets OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
