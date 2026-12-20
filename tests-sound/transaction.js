'use strict';
const assert=require('assert'), path=require('path');
const app=process.env.SOUND_STAGE || path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const Audio=require(path.join(app,'audio')).Audio;
const bindings=require(path.join(app,'observed-controls')).bindings();
async function probe(mode){
    const audio=new Audio({}, {warn(){}});
    const live={bass:0,eq100:0,treble:0}, original=Object.assign({},live);
    const writes=[];
    let reads=0, failed=false;
    audio.readBinding=async b=>{
        if(mode==='race' && ++reads===5)live.eq100=4;
        return live[b.control];
    };
    audio.writePoint=async (b,v)=>{
        writes.push(b.control);live[b.control]=v;
        if(!failed && b.control==='eq100'){
            failed=true;
            if(mode==='concurrent')live.bass=-3;
            if(mode==='coupled')live.treble=4;
            if(mode!=='coupled')throw Error('timeout after write');
        }
    };
    let err;
    try{await audio.apply(bindings,{bass:1,eq100:2,treble:1},original,()=>mode!=='blur'||!failed);}
    catch(e){err=e;}
    assert(err && Array.isArray(err.rollbackFailed));
    assert(!writes.includes('treble'));
    if(mode==='blur'){assert.deepStrictEqual(writes,['bass','eq100']);assert.strictEqual(err.rollbackFailed.length,2);}
    if(mode==='concurrent'){assert.strictEqual(live.bass,-3);assert.deepStrictEqual(err.rollbackFailed,['bass']);}
    if(mode==='coupled'){assert.strictEqual(live.treble,4);assert.deepStrictEqual(err.rollbackFailed,['treble']);}
    if(mode==='race'){assert.strictEqual(live.eq100,4);assert.deepStrictEqual(writes,['bass','bass']);}
    if(mode==='timeout'){assert.deepStrictEqual(live,original);assert.deepStrictEqual(err.rollbackFailed,[]);}
}
(async()=>{
    for(const mode of ['timeout','blur','concurrent','coupled','race'])await probe(mode);
    console.log('Sound transactions · 5 failure paths passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
