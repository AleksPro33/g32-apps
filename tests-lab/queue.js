'use strict';
// Live IPC between the two built kits, Lab's real guarded reader and Comfort.
// All signals, ECUs and installed packages are synthetic.
const assert=require('assert'), fs=require('fs'), os=require('os'), path=require('path');
const eq=assert.deepStrictEqual, sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32q-'));
const sock=process.env.G32_DIAG_SOCKET=path.join(dir,'q');
const lab='../dist/g32_lab/source/javascript/', dpf='../dist/dpf/source/javascript/';
const source = require('../mgu-repo.json').components;
const {Diag}=require(lab+'kit/diag'), queue=require(lab+'kit/g32-queue');
const {ReadOnlyDiag}=require(dpf+'kit/readonly-diag');
const compat=require(lab+'compat'), catalog=require(lab+'suite-catalog');
const arb=require('../tools/iteriodev-comfort/arbiter').create({busy:()=>false});
const log={info(){},warn(){}};
let calls=[],inflight=0,maximum=0,dispatch, deferred;
const signals={
    hasNative:()=>true,
    async watch(iface,id,h){
        if(h.VehicleCondition)h.VehicleCondition({statusConditionVehicle:10});
        else h.powerStateDetailed(99);
        return {shutdown(){}};
    },
    async proxy(){return {shutdown(){},callMethod(name,a){
        eq(name,'sendTasuRequest');eq(a.serviceID,34);
        const ecu=a.targetAddress,did=a.udsData.readUInt16BE(0);
        const payload={0xf150:ecu===18?[15,31,232]:[15,37,208],0x44be:[1,3],0x44bf:[0,0,9,10],
            0x467e:[0,0,0,0],0x44bb:[4],0x6000:[90]}[did];
        assert(payload);
        calls.push(did);maximum=Math.max(maximum,++inflight);
        setTimeout(()=>{
            inflight--;
            this.reply([0,0,0,0,0,0,ecu,0,0,98,did>>8,did&255].concat(payload));
        },12);
        return 'NO_ERROR';
    }};},
    on(p,event,fn){p.reply=fn;},onAvailable(p,fn){fn(true);},
    call(p,name,args){return deferred?new Promise((resolve,reject)=>{
        dispatch=()=>{try{resolve(p.callMethod(name,args));}catch(e){reject(e);}};
    }):p.callMethod(name,args);}
};
function inventory(){
    const files={}, error=code=>Object.assign(Error(code),{code});
    const io={statSync(p){
        if(!files[p])throw error('ENOENT');
        if(files[p]==='denied')throw error('EACCES');
        return {isFile:()=>true,size:100};
    },readFileSync:p=>JSON.stringify(files[p])};
    const c='/var/opt/iteriodev-comfort/current/component.json',root='/var/opt/public/oap/oap_';
    // The catalog tracks the actual packages; minimum is an independent protocol floor.
    for(const id of Object.keys(compat.minimum)){
        const row = catalog.rows.find(r=>r.id===id);
        const entry = source.find(r=>r.id===id);
        if (entry) eq(row.version,entry.version || require('../'+entry.path+'/component.json').version);
        assert(require(lab+'suite').compare(row.version,compat.minimum[id])>=0);
    }
    eq(compat.minimum.zf8hp,'1.5.24');
    assert(compat.check(io).includes('Lab'));
    files[root+'12201/data/apps/g32_lab.json']={userId:123};
    files[root+'123/source/package.json']={name:'g32_lab',version:'0.8.0'};
    assert(compat.check(io));files[c]={id:'iteriodev-comfort',version:'0.6.16'};
    assert(compat.check(io).includes('0.7.0'));
    files[c].version='0.7.0';eq(compat.check(io),'');
    files[root+'12201/data/apps/zf8hp.json']={userId:112};
    const zf=files[root+'112/source/package.json']={name:'zf8hp',version:'1.5.23'};
    assert(compat.check(io).includes('1.5.24'));
    for(const v of ['1.5.24','1.6.0','1.7.0','1.8.0']){zf.version=v;eq(compat.check(io),'');}
    const record=root+'12201/data/apps/dpf.json',pkg=root+'111/source/package.json';
    files[record]='denied';assert(compat.check(io));
    files[record]={userId:111};assert(compat.check(io));
    files[pkg]={name:'dpf',version:'0.1.81'};assert(compat.check(io).includes('0.1.82'));
    files[pkg].version='0.1.82';eq(compat.check(io),'');
    for(const id of ['g32_lab','dpf','warmup','live_data','zf8hp','dtc_scanner','ambient_config']){
        for(const name of ['g32-queue','g32-transaction']){
            eq(fs.readFileSync('dist/'+id+'/source/javascript/kit/'+name+'.js'),fs.readFileSync('kit/runtime/'+name+'.js'));
        }
    }
    for(const location of ['tools/bimmervision-recorder/files/','tools/bmrmodz-car-equipment/'])
        eq(fs.readFileSync(location+'g32-queue.js'),fs.readFileSync('kit/runtime/g32-queue.js'));
}
async function fail(p,pattern){
    let error;
    try{await p;}catch(e){error=e;}
    assert(error&&pattern.test(error.message),String(error));
}
async function until(test){
    for(let i=0;i<200&&!test();i++)await sleep(5);
    assert(test());
}
async function test(){
    inventory();
    const fg=await new ReadOnlyDiag(signals,log).init();
    const bg=await new Diag(Object.assign({g32Background:true},signals),log).init();
    const read=()=>bg.physical(18,34,[68,190],200);
    await fail(read(),/G32_QUEUE_ENOENT/);eq(calls.length,0);
    const server=arb.listen(sock);
    await new Promise((ok,no)=>server.once('listening',ok).once('error',no));
    const other=await new Diag(signals,log).init();
    await Promise.all([fg.read(18,0x44be),other.physical(24,34,[96,0],300)]);
    eq(maximum,1);eq(calls.length,2);
    const sample=await read();
    eq(sample,[98,68,190,1,3]);assert(sample.g32Age>=0);eq(calls.length,2);
    const result=await new Promise(resolve=>{
        const active=require(lab+'health-diag').create({g32Background:true,signals,log},()=>true,resolve);
        assert(active.start({slow:false}));
    });
    eq(result.dde,'ok');eq(result.egs,'ok');eq(result.values.atf,50);
    eq(calls.filter(x=>x===0x44be).length,1);eq(calls.filter(x=>x===0x6000).length,1);
    const lease=await queue.take({priority:'recorder',wait:500,ttl:1000});
    await fail(read(),/QUEUE_BUSY/);
    const waiting=fg.read(18,0x44be);
    await sleep(20);fg.cancel();
    eq(await waiting,undefined);assert(lease.valid());lease.release();
    await until(()=>!arb.active());
    arb.invalidate();deferred=true;
    const pending=read();await until(()=>!!dispatch);
    arb.interrupt();await sleep(30);dispatch();
    await fail(pending,/QUEUE_REVOKED/);deferred=false;
    eq(calls.filter(x=>x===0x44be).length,1);
    await read();eq(calls.filter(x=>x===0x44be).length,2);
    await until(()=>!arb.active());
    const expired=await queue.take({priority:'lab',wait:0,ttl:60});
    await sleep(100);assert(!expired.valid());expired.release();
    // Real application clients change state while blocked on a third client.
    const Reader=require('../dist/zf8hp/source/javascript/reader');
    const {Strobe}=require('../dist/ambient_config/source/javascript/strobe');
    const reader=new Reader({settings:{get:()=>'off'},log});
    reader.diag=other;reader.setVisible(true);
    const lights=new Strobe({diag:other,log});
    const held=await queue.take({priority:'normal',wait:100,ttl:1000});
    const before=calls.length;
    const queued=[reader.read('F150'),lights._ask(18,34,[68,190],200)];
    await sleep(20);
    reader.setVisible(false);lights.stop();held.release();
    await Promise.all(queued);
    eq(calls.length,before);eq(lights.failed,'G32_QUEUE_CANCELLED');
    await until(()=>!arb.active());
    const manual=await queue.take({priority:'interactive',wait:100,ttl:500});
    manual.release();await fail(read(),/QUEUE_BUSY/);
    await until(()=>!arb.active());
    arb.close();
    await fail(fg.read(18,0x44be),/QUEUE_/);
    eq(maximum,1);eq(inflight,0);
    console.log('G32 0.7: 7 builds, mixed versions, DPF + Lab guarded DDE/EGS, real IPC, cache age, cancel, hidden EGS, light stop, revoke, expiry, busy and service loss OK');
}
test().then(()=>fs.rmdirSync(dir),e=>{console.error(e);process.exit(1);});
