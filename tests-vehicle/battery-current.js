'use strict';
const assert = require('assert');
const SIG = require('../apps/live_data/signals');
const G = require('../apps/live_data/g32');
const B = require('../apps/live_data/board-trip');

async function battery() {
    const item = SIG.ITEMS.battery, key = item.i+' '+item.f;
    const packet = n => ({conditionBatteryChargingCondition:n});
    const last = {[key]:{v:packet(95),t:0}}, reports = [], requests = [];
    let now = 0, answer;
    const refresh = SIG.batteryReader(last,(i,f,v,demo)=>{
        assert.strictEqual(demo,false);
        last[i+' '+f] = {v,t:now};
    }, {info:s=>reports.push(s)});
    const sub = {iface:item.i,available:true,proxy:{getValue(f,timeout) {
        requests.push([f,timeout]);
        return answer();
    }}};
    const tick = t => {now=t;return refresh([{iface:'other'},sub],now);};
    const visible = t => G.fresh(last[key],t,G.signalAge('battery')) ?
        SIG.value(item,item,last[key].v).n : null;
    await tick(29999);
    assert.strictEqual(requests.length,0);
    answer=()=>Promise.resolve(packet(95));
    await tick(30000);
    assert.deepStrictEqual(requests,[['statusBattery2',3000]]);
    assert.strictEqual(visible(60000),95);
    await tick(59999);
    assert.strictEqual(requests.length,1);
    answer=()=>Promise.reject(Error('timeout'));
    await tick(60000);
    await tick(89999);
    assert.strictEqual(requests.length,2);
    assert.strictEqual(visible(90000),null);
    answer=()=>Promise.resolve(packet(255));
    await tick(90000);
    assert.strictEqual(last[key].t,30000);
    sub.available=false;
    await tick(120000);
    assert.strictEqual(requests.length,3);
    sub.available=true;
    let done;
    answer=()=>new Promise(resolve=>{done=resolve;});
    const pending=tick(120001);
    await tick(120002);
    assert.strictEqual(requests.length,4);
    last[key]={v:packet(97),t:120003};
    done(packet(94));
    await pending;
    assert.strictEqual(visible(120004),97);
    answer=()=>{throw Error('offline');};
    await tick(150003);
    assert.strictEqual(last[key].t,120003);
    answer=()=>packet(0);
    await tick(180003);
    assert.strictEqual(visible(180004),0);
    answer=()=>packet(100);
    await tick(210003);
    await tick(240003);
    assert.strictEqual(visible(240004),100);
    assert.strictEqual(reports.length,6);
}
function trace() {
    const clock=Date.now, logs=[], received=[];
    let now=1000;
    Date.now=()=>now;
    try {
        const board=B.create({watch:(i,n,h)=>{
            if (h.bcDataAll) received.push(h.bcDataAll);
            return {};
        }},{info:s=>logs.push(s)});
        const row={resetOption:'STARTOFDRIVING',consumptionCombustionCurrentDigit:999,
            consumptionCombustionCurrentScale:870,consumptionCombustionAverageDigit:114};
        const packet={bcUnits:{consumption:'CONSUMPTION_KM'},bcData:[{resetOption:1},row],activeResetLogic:4};
        board.sync(true);
        received[0](packet);
        board.sync('hunter');
        board.sync(true);
        received[0](packet);
        const feed=received[1];
        feed(Object.assign({},packet,{activeResetLogic:1}));
        feed(Object.assign({},packet,{bcData:[row,row]}));
        assert.strictEqual(logs.length,0);
        feed(packet);
        feed(packet);
        assert.strictEqual(logs.length,1);
        assert.strictEqual(logs[0],'BMW current STARTOFDRIVING '+JSON.stringify({
            unit:'CONSUMPTION_KM',digit:999,scale:870,average:114}));
        now+=200;
        row.consumptionCombustionCurrentDigit=0;
        feed(packet);
        assert(logs[1].includes('"digit":0'));
        now=91000;
        feed(packet);
        assert.strictEqual(logs.length,2);
        board.sync(false);
        board.sync(true);
        received[2](packet);
        assert.strictEqual(logs.length,2);
    } finally { Date.now=clock; }
}
battery().then(()=>{trace();console.log('Battery refresh, expiry, races and bounded BMW current trace OK');})
    .catch(e=>{console.error(e);process.exit(1);});
