'use strict';
// A synthetic proxy only. Tests load the actual staged modules.
const assert=require('assert'), path=require('path');
const root=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=name=>require(path.join(root,'source/javascript',name));
const {create,FIELD,CHANNELS,encode}=app('climate-control');
const monitor=app('monitor'), {FIELDS,MODE}=monitor;
const manifest=require(path.join(root,'source/manifest.json'));
const attrs=manifest.proxies[FIELDS[0].iface].attributes;
assert.deepStrictEqual(Object.keys(attrs).filter(k=>attrs[k].includes('w')),[FIELD]);
assert.strictEqual(attrs[FIELD],'w');
assert.strictEqual(attrs[MODE],'rs');
assert.deepStrictEqual(CHANNELS,[0,1,3,4]);
const names=['HeaterAICDriver','ClimateAICDriver',null,'HeaterAICPassenger','ClimateAICPassenger'];
const modes=(a,b)=>({statusModeAirConditioningDR:a,statusModeAirConditioningPS:b});
assert.deepStrictEqual(monitor.modes(modes(1,0)),['AUTO','manual']);
assert.deepStrictEqual(monitor.modes(modes(3,'AUTO')),[null,null]);
assert.deepStrictEqual(monitor.modes([modes(0,0),modes(0,0)]),[null,null]);

async function fixture(){
    let t=1000,safe=true,respond,fail,sub;
    const calls=[],fields={[MODE]:{},[FIELD]:{setter:{}}};
    for(const f of FIELDS)fields[f.name]={};
    const signals={
        loadConfig:()=>({fields}),
        async watch(iface,id,handlers){
            const s={handlers,proxy:{setValue(field,value,limit){calls.push({proxy:this,field,value,limit});
                return new Promise((ok,no)=>{respond=ok;fail=no;});}},available:true};
            if(iface===FIELDS[0].iface)sub=s;
            return s;
        },
        set(proxy,field,value,limit){
            return proxy.setValue(field,value,limit);
        }
    };
    const source=monitor.create(signals,()=>t);
    await Promise.resolve();
    const send=(i,n)=>sub.handlers[FIELDS[i].name](n);
    const mode=(a,b)=>sub.handlers[MODE](modes(a,b));
    for(const i of CHANNELS)send(i,0);
    mode(0,0);
    const locked=create(signals,source,()=>true);
    for(const i of CHANNELS)for(let n=0;n<4;n++)assert(!locked.request(i,n));
    assert(!locked.view(source.snapshot()).enabled && !calls.length);
    const ctl=create(signals,source,()=>safe,()=>t);
    ctl.arm({0:true,1:true,3:true,4:true});
    return {source,mode,send,sub,ctl,fields,calls,signals,
        later:n=>{t+=n;},unsafe:()=>{safe=false;},resolve:v=>respond(v),reject:()=>fail(Error('offline')),
        view:()=>ctl.view(source.snapshot()),ask:()=>ctl.request(0,3)};
}

async function run(){
    for(const i of CHANNELS)for(let n=0;n<4;n++){
        const f=await fixture();
        f.send(i,n===0?2:0);
        assert(f.ctl.request(i,n));
        assert(!f.ctl.request(i,n));
        assert.strictEqual(f.calls.length,1);
        const {field,value,proxy}=f.calls[0];
        assert.strictEqual(field,FIELD);
        assert.strictEqual(proxy,f.sub.proxy);
        assert.strictEqual(Object.keys(value).length,17);
        for(const k of Object.keys(value)){
            const wanted='oPFunctionStageSeat'+names[i];
            assert.strictEqual(value[k],k===wanted?'STUFE_'+n:k.startsWith('oPStratification')?31:'KEINE_AKTION');
        }
        assert.strictEqual(value['oPFunctionStageSeat'+names[i]],'STUFE_'+n);
        if(n%2)f.send(i,n);
        assert(f.view().pending);
        f.resolve();await Promise.resolve();
        if(!(n%2)){assert(f.view().pending);f.send(i,n);}
        assert.strictEqual(f.view().result,'Получен нужный уровень');
        assert(!f.ctl.request(i,n));assert.strictEqual(f.calls.length,1);
    }
    const blocked=await fixture();
    for(const pair of [[0,4],[0,-1],[0,1.2],[0,'1'],[0,null],[2,1],[5,1],['0',1],[-1,0]]){
        assert.throws(()=>encode(...pair));assert(!blocked.ctl.request(...pair));
    }
    for(const alter of [
        f=>f.mode(1,0), f=>f.mode(3,0), f=>f.unsafe(), f=>f.send(4,15), f=>f.later(6000),
        f=>{f.sub.available=false;}, f=>{f.fields[FIELD]={};}, f=>f.source.resetCheck(true),
        f=>{f.sub.proxy=null;}, f=>f.source.show(false)
    ]){
        const f=await fixture();alter(f);assert(!f.ask());assert(!f.calls.length);
    }
    for(const alter of [
        f=>f.mode(1,0), f=>f.unsafe(), f=>f.send(4,1), f=>f.send(0,2),
        f=>f.later(5500), f=>{f.sub.available=false;}, f=>f.ctl.cancel(),
        f=>f.source.restart(), f=>f.send(1,15)
    ]){
        const f=await fixture();assert(f.ask());alter(f);
        assert(!f.view().pending);
        f.resolve();await Promise.resolve();f.send(0,3);
        assert.notStrictEqual(f.view().result,'Получен нужный уровень');assert.strictEqual(f.calls.length,1);
    }
    for(const fail of [f=>f.reject(),f=>f.resolve(false),f=>f.resolve({accepted:false})]){
        const f=await fixture();assert(f.ask());fail(f);await Promise.resolve();assert(!f.view().pending);
    }
    const g=await fixture();g.mode(0,1);
    assert.deepStrictEqual(g.view().allowed,[0,1]);
    g.source.resetCheck(true);
    const seen=()=>g.source.snapshot().rows.map(r=>r.seen);
    g.send(0,0);g.send(4,15);g.send(4,0);assert.deepStrictEqual(seen(),[0,0,0,0,0,0]);
    for(const n of [3,2,1,0])g.send(1,n);
    g.send(3,2);g.send(3,0);
    assert.deepStrictEqual(seen(),[0,15,0,5,0,0]);
    g.later(15001);g.send(0,2);assert.strictEqual(seen()[0],0);
    assert.deepStrictEqual(g.source.snapshot().modes,[null,null]);
    g.source.finishCheck();g.send(0,1);assert.strictEqual(seen()[0],0);
    assert(g.source.snapshot().summary);
    g.sub.available=false;assert.deepStrictEqual(seen(),[0,0,0,0,0,0]);
    assert(!g.source.snapshot().summary);
    console.log('Climate: 16 typed requests, 9 invalid inputs, 10 interlocks, 9 interruptions, 3 rejections, readback and change tracking OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
