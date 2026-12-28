'use strict';
// Notification timing, transport faults and the profile stability barrier.
const assert=require('assert'),path=require('path');
const app=process.env.SOUND_STAGE || path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const {Audio}=require(path.join(app,'audio')),BMW=require(path.join(app,'bmw'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const evt=(type,value)=>({sinkID:1,soundProperty:{type,value}});
const hooks={};
const a=new Audio({
    async proxy(){return {};},
    async on(p,name,f){hooks[name]=f;}
},{warn(){}});
const emit=e=>hooks.mainSinkSoundPropertyChanged(e);
async function delayed(delay){
    let reads=0,writes=0,live=0;
    const began=Date.now();
    await a.writeConfirmed(6,1,async()=>{
        writes++;
        if(!delay)live=1;
        else setTimeout(()=>{live=1;},delay);
    },async()=>{reads++;return live===1;});
    assert.strictEqual(writes,1);
    assert(reads<=6);
    if(!delay)assert.strictEqual(reads,1);
    assert.strictEqual(a.feedback,null);
    assert(Date.now()-began>=delay-2);
}
async function rejected(action){
    let rejected=false;
    try{await action();}catch(e){rejected=true;}
    assert(rejected);assert.strictEqual(a.feedback,null);
}
async function profile(blink){
    let id=1,writes=0,confirmedAt,readAt,checks=0;
    const audio=new Audio({async call(p,k,arg){
        if(k==='getListMainSinkSoundProperties'){
            if(writes===1 && id===0){
                if(!checks++)confirmedAt=Date.now();
                else {readAt=Date.now();if(blink)id=1;}
            }
            return {amError:0,listSoundProperties:[2,3,4,5,6,7,8,9,10,11,12,15,37].map(type=>({type,value:type===37?id:0}))};
        }
        assert.strictEqual(k,'setMainSinkSoundProperty');
        assert.strictEqual(arg.soundProperty.type,37);
        writes++;
        audio.changed(evt(37,0)); // early event alone must not confirm
        setTimeout(()=>{id=0;audio.changed(evt(37,0));},5);
        return {amError:0};
    }},{warn(){}});
    audio.command={};
    const h={last:null,previous(){return null;},save(v){this.last=v;}};
    const base=await BMW.snapshot(audio);
    let ok=false;
    try{const state=await BMW.change(audio,h,base.state,0,()=>true);ok=state.id===0;}catch(e){assert(blink);}
    assert.strictEqual(ok,!blink);
    assert.strictEqual(writes,1);
    assert(readAt-confirmedAt>=175);
    assert.strictEqual(audio.feedback,null);
}
(async()=>{
    await a.connect();
    for(const n of [0,5,10,15,30,50,180,350])await delayed(n);
    let reads=0,writes=0;
    await a.writeConfirmed(6,1,async()=>{
        writes++;
        hooks.systemPropertyChanged(evt(6,1));
        for(const e of [null,{},evt(5,1),evt(6,2),Object.assign(evt(6,1),{sinkID:2})])emit(e);
        assert.strictEqual(a.feedback.seen,false);
        emit(evt(6,1));emit(evt(6,1));assert(a.feedback.seen);
    },async()=>++reads===3);
    assert.strictEqual(reads,3);assert.strictEqual(writes,1);
    let wake=false;
    await a.writeConfirmed(37,0,async()=>{},async()=>{
        if(wake)return true;
        setImmediate(()=>{wake=true;emit(evt(37,0));});
        return false;
    });
    assert(wake);emit(evt(37,0));assert.strictEqual(a.feedback,null);
    await rejected(()=>a.writeConfirmed(6,1,async()=>{throw Error('write');},async()=>true));
    await rejected(()=>a.writeConfirmed(6,1,async()=>{},async()=>{throw Error('external');}));
    let polls=0;
    await rejected(()=>a.writeConfirmed(6,1,async()=>emit(evt(6,1)),async()=>{polls++;return false;}));
    assert.strictEqual(polls,6);
    await profile(false);await profile(true);
    console.log('Sound feedback · delayed reads 0–350 ms, stale, absent, false, duplicate and early events, rejection and profile stability passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
