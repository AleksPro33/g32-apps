'use strict';
// In-memory transport only. Exercise the staged app on the target Node runtime.
const assert=require('assert'),path=require('path');
const app=process.env.SOUND_STAGE || path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const {Audio,CAREQ}=require(path.join(app,'audio'));
const {clean,report}=require(path.join(app,'debug'));
const eq=assert.strictEqual;
let mode='ok',calls=0,opens=0,subscriptions=0,active=0,peak=0;
const signals={
    async proxy(iface,n){
        if(iface===CAREQ){
            opens++;
            if(n==='2')throw Error('connection timed out');
        }
        return {iface,n};
    },
    async on(p){if(p.iface===CAREQ)subscriptions++;},
    async call(p,key,args){
        active++;peak=Math.max(active,peak);
        await new Promise(resolve=>setImmediate(resolve));active--;
        if(key==='getListSystemProperties')return {amError:0,listSystemProperties:[]};
        if(key==='getListMainSinks')return {amError:0,listMainSinks:[{sinkID:1},{sinkID:2}]};
        if(key==='getListMainSinkSoundProperties'){
            if(args.sinkID===2)throw Error('secondary failure');
            return {amError:0,listSoundProperties:[{type:2,value:0}]};
        }
        eq(key,'getAllEQData');calls++;
        if(mode==='timeout')throw Object.assign(Error('example'),{code:'ETIMEDOUT'});
        if(mode==='read')throw Error('private text');
        if(mode==='reply')return {};
        if(mode==='list')return {amError:0,wrong:[]};
        if(mode==='am:E_NOT_POSSIBLE')return {amError:'E_NOT_POSSIBLE'};
        if(mode==='am:7')return {amError:7};
        const row={key:1,data:mode==='invalid'?null:1};
        return {amError:0,eqDataSetArray:mode==='duplicate'?[row,row]:[row]};
    }
};
(async()=>{
    const warnings=[];
    let online=false;
    const slow=new Audio({proxy:async()=>({isAvailable:()=>online})},{warn:s=>warnings.push(s)});
    await slow.connect();
    const elapsed=await slow.waitForPrimary(()=>true);
    assert(elapsed>=300&&elapsed<1500);
    eq(warnings.length,1);eq(slow.pendingPrimary,true);
    online=true;
    eq(await slow.waitForPrimary(()=>true),0);eq(slow.pendingPrimary,false);
    const log={warn(){}},audio=new Audio(signals,log),complete=index=>!!index['sink:1:2'];
    await audio.connect();eq(opens,0);
    const normal=audio.snapshot(complete),repeat=audio.snapshot(complete),diagnostic=audio.snapshot();
    const fast=await normal;eq(await repeat,fast);
    assert.deepStrictEqual(fast.errors,['sink:2: read']);eq(fast.scopes.includes('car:1'),false);
    const full=await diagnostic;eq(full.scopes.includes('car:1'),true);
    eq(full.reasons['car:2'],'connectTimeout');eq(subscriptions,0);eq(opens,2);eq(calls,1);
    const fullFirst=audio.snapshot(),normalAfter=audio.snapshot(complete);
    eq((await fullFirst).scopes.includes('car:1'),true);
    eq((await normalAfter).scopes.includes('car:1'),false);eq(calls,2);eq(peak,1);
    for (mode of ['timeout','read','reply','list','am:E_NOT_POSSIBLE','am:7','duplicate','invalid']) {
        const saved=clean(await audio.snapshot());
        eq(saved.reasons['car:1'],mode);eq(clean(saved).reasons['car:1'],mode);
        eq(JSON.stringify(saved).includes('private text'),false);
        const detail=report([saved]).issues.find(x=>x.source==='car:1');
        assert(detail && detail.reason!=='Причина не сохранена');
        saved.reasons['car:1']='untrusted';eq(clean(saved).reasons['car:1'],undefined);
    }
    mode='ok';
    const bound=new Audio(signals,log,[1,2]);
    await bound.connect();const shot=await bound.snapshot(complete);
    eq(subscriptions,1);eq(shot.scopes.includes('car:1'),true);
    eq(shot.reasons['car:2'],'connectTimeout');
    console.log('Sound sources · serialized reads, optional dependencies and 8 error categories passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
