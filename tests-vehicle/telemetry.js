'use strict';
const assert = require('assert');
const G = require('../apps/live_data/g32');
const S = require('../apps/live_data/signals');
const entry = (n,t) => ({n,t});
const rpm = (cds,obd) => G.engineReading('rpm',cds,obd,12000);
assert.deepStrictEqual(rpm(entry(701,11900),entry(800,11000)),{n:701,source:'CDS'});
assert.deepStrictEqual(rpm(entry(701,9900),entry(710,11900)),{n:710,source:'OBD'});
assert.deepStrictEqual(rpm(null,entry(701,10000)),{n:null,source:null});
assert.strictEqual(rpm(entry(0,12000),null).n,0);
assert.strictEqual(rpm(entry(810,12001),entry(NaN,11000)).n,null);
assert.strictEqual(G.engineReading('coolant',entry(71,1000),entry(72,2000),11900).n,72);
assert.strictEqual(G.engineReading('coolant',entry(71,1000),null,26000).n,null);
assert.deepStrictEqual(['0C','05','10','42'].map(k=>G.obdInterval('OBD '+k)),[500,5000,1000,2000]);
const windows=G.cadence();
[1000,1050,1200].forEach(t=>windows.feed('rpm',t));
assert.strictEqual(windows.flush(),'rpm=3/100/150');
assert.strictEqual(windows.flush(),'');
for (const id of ['pFL','pFR','pRL','pRR','ptFL','ptFR','ptRL','ptRR','boost','boostMax']) {
    const it=S.ITEMS[id], read=n=>S.value(it,it,{[it.m]:n});
    S.units.press=null;
    assert(read(100).bad && read(2500).bad);
    S.units.press='KPA';
    const tyre=id[0]==='p';
    assert.strictEqual(read(tyre ? 2500 : 100).n,tyre ? 2.5 : 1);
    S.units.press='BAR';
    assert.strictEqual(read(tyre ? 25 : 100).n,tyre ? 2.5 : 1);
    if (tyre) assert(read(2500).bad);
}
async function check() {
    const u={}, calls=[];
    let fail=true;
    async function ask(base) {
        calls.push(base);
        if (base===0) return [0x41,0,8,16,0,1];
        if (fail) { fail=false; return null; }
        return [0x41,32,0,0,0,0];
    }
    assert.strictEqual(await G.probePids(u,ask),false);
    assert(u.obdRetry>Date.now());
    assert.deepStrictEqual(u.obd,[5,12,32]);
    assert.strictEqual(await G.probePids(u,ask),true);
    assert.deepStrictEqual(calls,[0,32,32]);
    assert.deepStrictEqual(u.obd,[5,12,32]);
    assert.strictEqual(u.obdRetry,0);
    const broken={};
    assert.strictEqual(await G.probePids(broken,async()=>[0x41,32,255,255,255,255]),false);
    assert(!broken.obd);
    const item=S.ITEMS.oil,key=item.i+' '+item.f,last={[key]:{t:0}}, reads=[];
    const refresh=S.temperatureReader(last,(i,f,v)=>{last[key]={t:10000,v};},{info(){}});
    const sub={iface:item.i,available:true,proxy:{getValue(f){
        reads.push(f);
        return {temperatureEngineOilDrive:120,temperatureEngineDrive:119};
    }}};
    await refresh([sub],9999);
    assert.strictEqual(reads.length,0);
    await refresh([sub],10000);
    assert.deepStrictEqual(reads,['statusEngineTemperature']);
    assert.strictEqual(S.value(item,item,last[key].v).n,72);
    await refresh([sub],10001);
    assert.strictEqual(reads.length,1);
    console.log('Telemetry: fresh sources, PID recovery, pressure guards, silent temperature and cadence OK');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
