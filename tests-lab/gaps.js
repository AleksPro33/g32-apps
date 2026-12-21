'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert');
const recorder=require('../apps/g32_lab/recorder'), gaps=require('../apps/g32_lab/gaps');
const outbox=require('../apps/g32_lab/outbox'), eq=assert.deepStrictEqual;
const k=i=>recorder.channels[i];
eq([k(0).key,k(9).key,k(10).key],['speed','stalk','stalk2']);
async function run(){
    const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'lab-gaps-'));
    let ms=0;
    const watch={}, signals={
        loadConfig(){return {fields:{IndicatorSteeringColumn:{notifier:true},
            IndicatorSteeringColumnComplete:{notifier:true},statusCarSpeed2:{notifier:true}}};},
        async watch(iface,instance,h,log,o){
            watch[iface]={h,o};
            o.onService('online');
            for(const f of Object.keys(h))o.onSubscription(f,'ok');
            return {shutdown(){}};
        }
    };
    const box=outbox.open(dataDir);
    await box.scan();
    const r=recorder.create({signals,dataDir},()=>ms,()=>1700000000000+ms);
    await r.ready;assert(r.enable(24));await new Promise(resolve=>setImmediate(resolve));
    const light=watch[k(9).iface].o;
    const emit=(i,v)=>watch[k(i).iface].h[k(i).field](v);
    const speed=v=>emit(0,{speedVehicleCentreOfGravity:64*v});
    emit(10,255); speed(1);emit(9,0);
    ms=100;emit(9,{operationColumnStalks:16,other:'PRIVATE'});emit(9,16);emit(9,512);
    ms=200;emit(9,0);
    ms=300;light.onService('offline');light.onService('online');
    ms=400;emit(9,0);
    ms=500;light.onSubscription(k(9).field,'skipped');
    ms=600;light.onSubscription(k(9).field,'ok');emit(9,0);
    ms=700;light.onService('error');
    ms=3000;speed(0);eq(r.snapshot().counts[0][2],0);
    ms+=26832;speed(0);
    ms+=3001;speed(20);
    ms+=5000;speed(1);
    await r.off();
    const b=JSON.parse(fs.readFileSync(path.join(dataDir,'lab-drive-1.json'),'utf8'));
    eq(b.gaps.codes,[[10,255,1],[9,16,2]]);
    eq(b.gaps.rows,[[9,1,0,100,200,0],[9,2,200,300,400,0],[9,3,400,500,600,0],
        [9,4,600,700,-1,0],[0,0,3000,29832,29832,1],[0,0,29832,32833,32833,0],[0,0,32833,37833,37833,0]]);
    eq(b.summary.stoppedMs,3000);eq(b.summary.distanceKm,0);
    assert(recorder.valid(b,1));assert(!JSON.stringify(b).includes('PRIVATE'));
    eq(box.batch().items.find(x=>x.kind==='drive').data.gaps,b.gaps);box.close();
    const old=Object.assign({},b);delete old.gaps;assert(recorder.valid(old,1));
    for(const bad of [null,{codes:[],rows:[],extra:1},{codes:[[9,8,1]],rows:[]},
        {codes:[[9,16,1],[9,16,1]],rows:[]},{codes:[],rows:[[9,0,0,3500,3500,0]]},
        {codes:[],rows:[[9,1,200,100,300,0]]},{codes:[],rows:[[9,1,0,100,99,0]]},
        {codes:[],rows:[[0,0,0,3000,3000,1]]},{codes:[],rows:[[0,2,0,1,2,1]]}]){
        assert(!recorder.valid(Object.assign({},b,{gaps:bad}),1));
    }
    for(let i=0;i<400;i++){
        gaps.add(b,0,0,0,40000+i,false);gaps.codeCount(b.gaps.codes,9,i);
    }
    eq(b.gaps.rows.length,256);eq(b.gaps.codes.length,32);eq(b.counts[0][2],403);
    assert(recorder.valid(b,1));assert(Buffer.byteLength(JSON.stringify(b))<recorder.MAX);
    console.log('Lab gaps OK: five reasons, boundaries, recovery, unknown codes, legacy, outbox, limits.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
