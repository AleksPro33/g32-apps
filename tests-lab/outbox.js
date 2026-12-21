'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert');
const out=require('../apps/g32_lab/outbox'),health=require('../apps/g32_lab/health');
const recorder=require('../apps/g32_lab/recorder'),inspection=require('../apps/g32_lab/inspection');
const targets=require('../apps/g32_lab/targets'),journal=require('../apps/g32_lab/journal');
const eq=assert.deepStrictEqual,epoch=1700000000000;
const write=(dir,key,row)=>fs.writeFileSync(path.join(dir,key),JSON.stringify(row));
const directory=dir=>path.join(dir,'lab-outbox-v1');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'lab-outbox-'));
const empty={pending:0,damaged:0,lost:0};
const record=id=>({version:1,id,pair:'front',elapsed:500,state:'interrupted',steps:[],
    trace:[[1,0,1,'event']],pending:{side:'L',from:100,extra:'PRIVATE'},other:'PRIVATE'});
const row=id=>({id,at:epoch+id,ms:0,values:{heatDR:[1,1,1,0,1,0]},other:'PRIVATE'});
function page(dir,first){
    write(dir,'lab-health-'+Math.floor(first/8)%128+'.json',{v:1,rows:Array.from({length:8},(_,j)=>row(first+j))});
}
async function hooks(){
    const dir=temp();
    let t=1000,rx,q=out.open(dir);
    await q.scan();eq(q.stats(),empty);
    assert(!out.forget(dir));
    assert.throws(()=>out.open(dir));
    const r=recorder.create({dataDir:dir,onPanic(){}},()=>t,()=>epoch+t,{
        create(s,value){rx=value;return {start(){},stop(){}};}
    });
    await r.ready;assert(r.enable(24));rx('speed',5);rx('heatDR',1);await r.off();
    const ui=inspection.create(dir,()=>({age:{}}),()=>epoch);
    for(const k of ['inspect','newLog','input1','num9','saveLog'])ui.act(k);
    const fields=targets.createFields(dir,{loadConfig:()=>({fields:{statusAirConditionDRStatus:{notifier:1}}})});
    const screen=targets.screen(dir,{recording:()=>true},()=>true);
    for(const k of ['calibrate','zoneDR','targetStart'])screen.act(k);
    for(const n of [20,20.5,21,20]){
        fields[0].decode({temperatureTargetDRIHKA:n});
        screen.act('targetPoint');
    }
    screen.act('targetSave');
    const j=journal.open(dir);assert(j.save(record(1)));
    assert(j.save(Object.assign(record(1),{elapsed:777})));
    const a=q.batch();eq(a.ack,0);eq(a.lost,0);
    assert(/^[a-f0-9]{32}$/.test(a.archive));
    eq(a.items.map(i=>i.kind).sort(),['drive','experiment','health','inspection','zones']);
    eq(a.items.map(i=>i.seq),[1,2,3,4,5]);
    const item=k=>a.items.find(i=>i.kind===k);
    eq(item('zones').id,'current');assert(/^[a-f0-9]{64}$/.test(item('inspection').id));
    eq(item('experiment').data.elapsed,777);
    assert(!JSON.stringify(a).includes('PRIVATE'));
    assert(!q.ack(6));assert(!q.ack(-1));
    q.close();assert(!q.ack(5));
    assert(j.save(record(2)));
    eq(q.stats().pending,5);
    q=out.open(dir);await q.scan();
    const b=q.batch();
    eq(b.archive,a.archive);eq(b.items.slice(0,5),a.items);eq(b.items.length,6);
    assert(q.ack(5));assert(q.ack(5));eq(q.batch().items.map(i=>i.seq),[6]);
    assert(q.ack(6));q.close();
    q=out.open(dir);await q.scan();eq(q.stats(),empty);eq(q.batch().ack,6);
    write(directory(dir),'untouched.json',{other:true});
    const pending=q.scan();q.close();assert(out.forget(dir));await pending;
    eq(fs.readdirSync(directory(dir)),['untouched.json']);
    assert(fs.existsSync(path.join(dir,'g32-lab-v1.json')));
    q=out.open(dir);await q.scan();assert(q.batch().archive!==a.archive);eq(q.stats().pending,6);
    q.close();assert(out.forget(dir));
}
async function correction(){
    const dir=temp(),q=out.open(dir);await q.scan();
    const h=health.create(dir,()=>1000,()=>epoch);
    await h.ready;assert(h.receive('heatDR',1));assert(h.tick(65000));
    const a=q.batch();eq(a.items.length,1);
    assert(h.diagnostic({auto:true,battery:'ok',values:{voltage:13},measured:{voltage:600}}));
    const b=q.batch();eq(b.items.length,2);
    eq(a.items[0],b.items[0]);eq(b.items[1].id,b.items[0].id);
    eq(b.items[1].data.at,b.items[0].data.at-400);
    assert(q.ack(1));eq(q.batch().items,[b.items[1]]);
    assert(q.ack(2));await q.scan();eq(q.stats(),empty);
    q.close();assert(out.forget(dir));
}
async function rotation(){
    const dir=temp();
    for(let i=0;i<1024;i+=8)page(dir,i);
    let q=out.open(dir);await q.scan();eq(q.stats().pending,1024);
    page(dir,1024);await q.scan();eq(q.stats().pending,1032);
    q.close();q=out.open(dir);await q.scan();
    let id=0;
    while(q.stats().pending){
        const b=q.batch();assert(b.items.length&&b.items.length<=128);
        for(const x of b.items){eq(x.id,String(id++));eq(x.seq,id);}
        assert(q.ack(id));
    }
    eq(id,1032);eq(q.stats(),empty);
    await q.scan();eq(q.stats(),empty);
    q.close();assert(out.forget(dir));
}
async function limits(){
    const dir=temp(),q=out.open(dir);
    const counts=recorder.channels.map(()=>[0,0,0]);counts[0][0]=1800;
    const drive={version:2,order:recorder.channels.map(c=>c.key).join(','),at:epoch,ms:3599999,counts,
        summary:require('../apps/g32_lab/driving').merge([]),events:[],points:Array.from({length:1800},(_,i)=>[i*2000,1111])};
    for(let i=0;i<recorder.SLOTS;i++)write(dir,'lab-drive-'+i+'.json',Object.assign({id:i},drive));
    await q.scan();const b=q.batch();
    assert(b.items.length>1&&b.items.length<recorder.SLOTS);
    assert(Buffer.byteLength(JSON.stringify(b))<=512*1024);
    for(let i=0;i<2048;i+=8){
        page(dir,i);out.changed(dir,'health',Math.floor(i/8)%128);
    }
    eq(q.stats(),{pending:2048,lost:recorder.SLOTS,damaged:0});
    eq(q.batch().items[0].seq,recorder.SLOTS+1);
    assert(q.ack(b.items[b.items.length-1].seq));eq(q.stats().pending,2048);
    q.close();assert(out.forget(dir));
}
async function faults(){
    const dir=temp(),q=out.open(dir),j=journal.open(dir);
    write(dir,'lab-health-0.json',{v:1,rows:[row(1)]});
    write(dir,'lab-health-1.json',{v:1,rows:[row(8)]});
    write(dir,'lab-climate-zones.json',{version:1,zones:[{field:'bad'}]});
    fs.symlinkSync(path.join(dir,'lab-health-1.json'),path.join(dir,'lab-health-2.json'));
    await q.scan();eq(q.stats(),{pending:1,lost:0,damaged:3});
    const rename=fs.renameSync;
    try{
        fs.renameSync=(src,dst)=>{
            if(dst===path.join(directory(dir),'index.json'))throw Error('disk full');
            rename(src,dst);
        };
        assert(j.save(record(2)));eq(j.warning(),'');eq(q.stats().pending,1);
        assert.throws(()=>q.batch());assert(!q.ack(1));
    }finally{fs.renameSync=rename;}
    await q.scan();eq(q.stats().pending,2);
    const b=q.batch();
    const payload=fs.readdirSync(directory(dir)).map(n=>path.join(directory(dir),n))
        .find(n=>n.includes('object-')&&JSON.parse(fs.readFileSync(n,'utf8')).kind==='health');
    fs.writeFileSync(payload,'broken');
    eq(q.batch(),b);eq(q.stats().lost,0);
    fs.writeFileSync(payload,'broken');
    fs.unlinkSync(path.join(dir,'lab-health-1.json'));
    eq(q.batch().items,[b.items[1]]);eq(q.stats().lost,1);eq(q.stats().damaged,4);
    assert(q.ack(2));q.close();
    write(directory(dir),'index.json',{});assert.throws(()=>out.open(dir));
    assert(out.forget(dir));
    fs.symlinkSync(dir,directory(dir));assert(!out.forget(dir));assert.throws(()=>out.open(dir));
}
(async()=>{
    await hooks();await correction();await faults();await rotation();await limits();
    console.log('outbox ok',process.version);
})().catch(e=>{console.error(e);process.exitCode=1;});
