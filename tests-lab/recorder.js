'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {channels,create,SLOTS,pairings,valid,MAX}=require('../apps/g32_lab/recorder');
const eq=assert.deepStrictEqual,H=3600000;
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'lab-roll-'));
const at=k=>channels.findIndex(c=>c.key===k);
const stalk=at('stalk'),lamps=at('lamps');
eq(pairings([[0,stalk,null,1],[10,lamps,0,1]]),{});
eq(pairings([[0,stalk,0,1],[20,lamps,0,2],[22,lamps,0,1]]),{stalk:[1,0,0]});
eq(pairings([[0,stalk,0,1],[1501,lamps,0,1]]),{stalk:[1,0,0]});
eq(pairings([[0,stalk,0,1],[120,lamps,0,1],[140,lamps,0,1]]),{stalk:[1,1,120]});
let t=0;
function boot(dir){
    const ref={opened:0,closed:0};
    const source={create(s,value,state){
        ref.value=value;ref.status=state;
        return {start(){ref.opened++;},stop(){ref.closed++;return ref.delay;}};
    }};
    const app=create({dataDir:dir,onPanic(f){ref.panic=f;}},()=>t,()=>1700000000000+t,source);
    return Object.assign(ref,app);
}
async function sessions(){
    const dir=tmp(),r=boot(dir),zeros=channels.map(()=>0),empty=channels.map(()=>null);
    await r.ready;
    function blank(s){
        eq(s.sessionCounts,zeros);eq(s.sessionChanges,zeros);
        eq(s.ageMs,empty);assert(!s.freshSpeed);
    }
    blank(r.snapshot());assert(!r.retry());assert(r.enable(24));blank(r.snapshot());
    assert(r.snapshot().canRetry);
    channels.forEach(c=>r.value(c.key,0));
    assert(!r.snapshot().canRetry);assert(!r.retry());
    t+=1000;r.value('speed',5);r.value('heatDR',0);r.value('heatDR',2);
    const before=r.snapshot();
    eq(before.ageMs.slice(0,3),[0,0,1000]);
    eq(before.sessionCounts.slice(0,3),[2,3,1]);
    eq(before.sessionChanges.slice(0,3),[1,1,0]);
    r.status('heatDR','offline');r.status('heatDR','listening');
    eq(r.snapshot().ageMs[1],null);assert(r.snapshot().canRetry);
    r.value('heatDR',3);eq(r.snapshot().sessionChanges[1],1);
    r.value('heatDR',4);eq(r.snapshot().sessionCounts[1],4);
    eq(r.snapshot().ageMs[1],null);
    let release;
    r.delay=new Promise(resolve=>{release=resolve;});
    assert(r.retry());assert(!r.retry());assert(!r.snapshot().canRetry);
    eq([r.opened,r.closed],[1,1]);
    r.value('speed',50);r.status('knob','error');
    eq(r.snapshot().ageMs,empty);eq(r.snapshot().states.knob,'waiting');
    t+=200;release();await r.settled();
    eq([r.opened,r.closed],[2,1]);
    eq(r.snapshot().remaining,before.remaining-200);
    assert(!r.snapshot().freshSpeed);assert(!r.retry());
    r.value('speed',6);r.value('heatDR',1);r.value('knob',1);
    const after=r.snapshot();
    eq(after.sessionChanges.slice(0,2),[1,1]);eq(after.sessionChanges[at('knob')],0);
    eq(after.sessionCounts.slice(0,2),[3,5]);
    eq(after.counts[at('knob')][1],0);
    eq(after.summary.distanceKm,before.summary.distanceKm);
    eq(before.sessionCounts.slice(0,2),[2,3]);
    t+=9800;assert(r.snapshot().canRetry);
    channels.forEach(c=>{if(c.key!=='speed')r.value(c.key,0);});
    assert(r.snapshot().canRetry); // only speed is stale
    r.value('speed',10);assert(!r.snapshot().canRetry);
    eq(r.snapshot().sessionChanges[0],1);
    r.status('speed','invalid');assert(!r.snapshot().freshSpeed);
    assert(r.retry());await r.off();eq(r.opened,2);
    blank(r.snapshot());assert(!r.retry());assert(r.enable(-1));blank(r.snapshot());
    r.value('speed',36);assert(r.snapshot().freshSpeed);await r.off();
    assert(r.enable(24));blank(r.snapshot());await r.off();
    const loaded=boot(dir);await loaded.ready;blank(loaded.snapshot());
    eq(loaded.snapshot().skipped,0);eq(loaded.snapshot().all.length,2);
    const file=path.join(dir,'lab-drive-1.json'),slot=JSON.parse(fs.readFileSync(file,'utf8'));
    const single=JSON.parse(fs.readFileSync(path.join(dir,'lab-drive-2.json'),'utf8'));
    single.summary.maxKmh=40;assert(!valid(single,2));
    for(const bad of [{points:[],events:[]},{summary:{}},{counts:slot.counts.map(()=>[0,0,0])},
        {events:[[0,1,null,9]]},{summary:Object.assign({},slot.summary,{maxKmh:999})}]){
        assert(!valid(Object.assign({},slot,bad),1));
    }
    fs.writeFileSync(file,'null');fs.writeFileSync(path.join(dir,'lab-drive-2.json'),'');
    const broken=boot(dir);await broken.ready;
    eq(broken.snapshot().skipped,2);eq(broken.snapshot().all,[]);blank(broken.snapshot());
    assert(broken.enable(24));t+=24*H;
    assert(!broken.snapshot().canRetry);assert(!broken.retry());assert(!broken.snapshot().running);
}
async function test(){
    await sessions();
    t=0;
    let dir=tmp(),r=boot(dir);await r.ready;
    assert(!r.snapshot().running);eq(r.opened,0);eq(fs.readdirSync(dir),[]);
    assert(!r.enable(0));assert(r.enable(48));assert(!r.enable(24));
    for(t=0;t<48*H;t+=1000){
        r.value('speed',60);
        if(t%10000===0)r.tick();
        if(t%60000===0)r.value('heatDR',(t/60000)%4);
    }
    r.value('speed',60);
    const d=r.snapshot();
    eq(d.all.length,48);eq(d.counts[0][0],172800);eq(d.counts[1][1],2879);
    assert(!d.running);eq(r.closed,1);
    // Each hour starts a new independent measurement window, without bridging its first sample.
    eq(d.summary.movingMs,48*(H-1000));
    const check=boot(dir);await check.ready;
    eq(check.snapshot().summary,d.summary);assert(!check.snapshot().running);
    const report=require('./report').report(dir);
    assert(report.includes('прочитано — 48')&&report.includes('172800')&&report.includes('2879'));
    const b=JSON.parse(fs.readFileSync(path.join(dir,'lab-drive-1.json'),'utf8'));
    eq(b.points.length,1800);assert(valid(b,1));assert(!valid(Object.assign({},b,{order:'wrong'}),1));
    assert(check.enable(-1));t+=5000;
    for(let i=0;i<80;i++){
        check.value('speed',10);t+=H;
    }
    check.value('knob',0);check.value('knob',1);check.value('knob',1);
    check.status('knob','offline');check.value('knob',0);
    check.value('phone','PRIVATE');check.value('constructor',2);
    check.value('speed',20);t+=4000;check.value('speed',20);
    const before=check.snapshot();
    eq(before.counts[at('knob')],[4,1,1]);eq(before.counts[0][2],1);
    eq(before.all.length,SLOTS);await check.off();
    const files=fs.readdirSync(dir);eq(files.filter(f=>!f.startsWith('lab-health-')).length,SLOTS+1);
    assert(files.some(f=>f.startsWith('lab-health-')));
    for(const f of files){
        const p=path.join(dir,f);assert(fs.statSync(p).size<=MAX);
        assert(!fs.readFileSync(p,'utf8').includes('PRIVATE'));
    }
    // Simulated restart from the last checkpoint without invoking shutdown.
    dir=tmp();r=boot(dir);await r.ready;r.enable(24);
    r.value('stalk',0);t+=60000;r.tick();
    const restarted=boot(dir);await restarted.ready;
    eq(restarted.opened,1);eq(restarted.snapshot().all.length,1);
    t+=24*H;restarted.tick();eq(restarted.closed,1);assert(!restarted.snapshot().running);
    await r.off();
    const stale=boot(dir);await stale.ready;assert(!stale.snapshot().running);
    stale.enable(-1);
    for(let i=0;i<3000;i++){t+=50;stale.value('stalk',i%2);}
    stale.panic(true);stale.value('stalk',2);
    assert(!stale.snapshot().running);assert(!stale.enable(24));
    stale.panic(false);assert(!stale.snapshot().running);
    const back=boot(dir);await back.ready;eq(back.snapshot().counts[stalk][1],2999);
    fs.writeFileSync(path.join(dir,'lab-drive-1.json'),'{bad');
    fs.writeFileSync(path.join(dir,'lab-mode.json'),'{bad');
    const bad=boot(dir);await bad.ready;eq(bad.snapshot().skipped,1);assert(!bad.enable(-1));
    const storage=boot(path.join(tmp(),'missing'));await storage.ready;assert(!storage.enable(24));
    const actual=tmp(),watches=[];
    let shutdowns=0;
    const signals={
        loadConfig(name){
            const fields={};
            channels.filter(q=>q.iface===name).forEach(q=>{fields[q.field]={notifier:true};});
            return {fields};
        },
        async watch(name,id,h,log,opts){
            assert(opts.manualRead);watches.push(h);
            return {shutdown(){shutdowns++;}};
        }
    };
    const bg=create({dataDir:actual,signals},()=>t);
    await bg.ready;assert(bg.enable(-1));await new Promise(resolve=>setImmediate(resolve));
    eq(watches.length,6);
    const speed=watches.find(h=>h.statusCarSpeed2).statusCarSpeed2;
    speed({speedVehicleCentreOfGravity:64*36});t+=1000;speed({speedVehicleCentreOfGravity:64*36});
    assert(bg.retry());await bg.settled();eq(shutdowns,6);eq(watches.length,12);
    speed({speedVehicleCentreOfGravity:64*80});eq(bg.snapshot().sessionCounts[0],2);
    assert(!bg.snapshot().freshSpeed);
    await bg.off();eq(shutdowns,12);eq(bg.snapshot().summary.distanceKm,0.01);
    speed({speedVehicleCentreOfGravity:64*80});eq(bg.snapshot().counts[0][0],2);
    console.log('OK: session counters, retry, late events, 48 simulated hours, 172800 speed samples, 72 slots, restart, expiry, panic, gaps, full and corrupt data.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
