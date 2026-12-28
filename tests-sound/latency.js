'use strict';
// A/B harness for the staged entry point. All transports and storage are in memory.
const assert=require('assert'),path=require('path'),Module=require('module');
const app=process.env.SOUND_STAGE||path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const {Recorder}=require(path.join(app,'kit/record'));
const {theme}=require(path.join(app,'kit/themes'));
const spec=require(path.join(app,'kit/app-spec.json'));
const old=Module._load, noop=()=>{},wait=n=>new Promise(r=>setTimeout(r,n));
const ms=t=>{const d=process.hrtime(t);return d[0]*1000+d[1]/1e6;};
let impl,files,live,delay,frame,render,watch,reads,writes,busy,first,timer,origin;
const fake={
    readFileSync(k){if(files[k])return files[k];throw Object.assign(Error(),{code:'ENOENT'});},
    openSync:k=>k,closeSync:noop,fsyncSync:noop,writeFileSync(k,v){files[k]=v;},renameSync(a,b){files[b]=files[a];}
};
Module._load=function(req,parent,main){
    if(req==='./kit/mgu')return {run:x=>{impl=x;}};
    if(req==='fs'&&path.dirname(parent.filename)===app)return fake;
    return old.call(this,req,parent,main);
};
require(path.join(app,'app'));Module._load=old;
const base={2:0,3:0,4:0,5:0,6:0,7:0,8:0,9:0,10:0,11:0,12:0,15:0,37:1};
const other={2:1,3:-2,4:-1,5:2,6:1,7:2,8:1,9:2,10:-1,11:1,12:1,15:2,37:4};
let changed, onFrame;
const signals={
    async proxy(iface){assert(!iface.includes('CarSpecific'));return {};},
    async on(p,name,fn){if(name==='mainSinkSoundPropertyChanged')changed=fn;},
    async call(p,key,args){
        assert(!busy);busy=true;
        if(delay)await wait(delay);
        busy=false;
        if(key==='setMainSinkSoundProperty'){
            writes++;const q=args.soundProperty;live[q.type]=q.value;
            return {amError:0};
        }
        reads++;
        if(key==='getListMainSinks')return {amError:0,listMainSinks:[{sinkID:1}]};
        if(key==='getListSystemProperties')return {amError:0,listSystemProperties:[]};
        assert.strictEqual(key,'getListMainSinkSoundProperties');assert.strictEqual(args.sinkID,1);
        return {amError:0,listSoundProperties:Object.keys(live).map(k=>({type:+k,value:live[k]}))};
    }
};
function kick(){
    if(!watch||timer)return;
    timer=setTimeout(()=>{timer=null;if(watch)render();},0);
}
const ctx={dataDir:'/virtual',log:{warn:noop},settings:{get:()=> 'extended',set:noop},
    signals,theme,ui:{isVisible:()=>true,hasFocus:()=>true,onVisible:noop,onFocus:noop,
        image(name,r){frame=r;if(watch&&first===null)first=ms(origin);if(onFrame)onFrame();}},
    onTab:noop,loop(name,fps,fn){render=fn;return {kick};},
    canvas(w,h){const r=new Recorder(w,h);r.own=true;return r;}};
const tap=k=>{const t=frame.targets.find(x=>x.key===k);assert(t,k);return t.run();};
async function press(k){await tap(k);await render();}
async function setup(){
    files={};delay=0;live=Object.assign({},base);impl.start(ctx);
    await render();await new Promise(r=>setImmediate(r));await render();
}
async function measure(label,k,lag,check){
    delay=lag;reads=writes=0;first=null;watch=true;origin=process.hrtime();
    await tap(k);
    const confirmed=ms(origin), calls=reads, sent=writes;
    watch=false;clearTimeout(timer);timer=null;
    await render();const drawn=ms(origin);
    if(first===null)first=drawn;
    check();delay=0;
    await new Promise(r=>setImmediate(r));
    return {label,first,confirmed,drawn,reads:calls,writes:sent};
}
async function trial(lag){
    const res=[];
    await setup();await press('tab1');await press('slider-eq100');
    res.push(await measure('step','plus',lag,()=>assert.strictEqual(live[6],1)));
    await setup();await press('tab1');
    res.push(await measure('tone','tone-0',lag,()=>assert.deepStrictEqual(live,Object.assign({},base,{2:3,3:2,6:3,7:2,9:1,10:2,11:3,12:4}))));
    await setup();await press('tab2');
    res.push(await measure('seat','seat-1',lag,()=>assert(live[4]===-2&&live[5]===-2)));
    await setup();await press('open-Memory');
    res.push(await measure('save','save-1',lag,()=>assert(JSON.parse(files['/virtual/studio-12-v1.json']).slotProfiles[1]===1)));
    live=Object.assign({},other);await press('refresh');
    res.push(await measure('M1','load-1',lag,()=>assert.deepStrictEqual(live,base)));
    await setup();
    res.push(await measure('profile','bmw-2',lag,()=>assert.strictEqual(live[37],2)));
    await setup();delay=lag;reads=writes=0;watch=true;origin=process.hrtime();
    live[37]=4;
    await new Promise((resolve,reject)=>{
        const limit=setTimeout(()=>reject(Error('No frame after notification')),2000);
        onFrame=()=>{clearTimeout(limit);onFrame=null;resolve();};
        for(let i=0;i<8;i++)changed();
    });
    const elapsed=ms(origin);
    watch=false;delay=0;
    assert(!frame.targets.some(t=>t.key==='bmw-4') && frame.targets.some(t=>t.key==='bmw-1'));
    res.push({label:'signal',first:elapsed,confirmed:elapsed,drawn:elapsed,reads,writes});
    return res;
}
(async()=>{
    const N=Number(process.env.SOUND_RUNS||7);
    console.log('Node',process.version,'app',spec.version,'n',N,'Memory-only storage, one sink. Times in ms.');
    console.log('lag action reads writes firstMedian confirmMedian drawMedian drawMax');
    await trial(0);
    for(const lag of (process.env.SOUND_LAGS||'5,15').split(',').map(Number)){
        const runs=[];
        for(let i=0;i<N;i++)runs.push(await trial(lag));
        runs[0].forEach((row,i)=>{
            const values=k=>runs.map(a=>a[i][k]).sort((a,b)=>a-b);
            const median=k=>values(k)[Math.floor(N/2)].toFixed(2);
            for(const k of ['reads','writes'])assert(values(k).every(v=>v===row[k]));
            console.log(lag,row.label,row.reads,row.writes,median('first'),median('confirmed'),median('drawn'),values('drawn')[N-1].toFixed(2));
        });
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
