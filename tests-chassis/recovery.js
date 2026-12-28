'use strict';
const assert=require('assert'),src=process.cwd()+'/dist/g32_chassis/source/javascript/';
const {Reader,profiles,units,parse}=require(src+'reader');
const {draw}=require(src+'view'),{Canvas}=require(src+'kit/canvas'),{theme}=require(src+'kit/themes');
let now=1700000000000;
Date.now=()=>now;
const wait=()=>new Promise(done=>setImmediate(done));
const ctx={settings:{get:()=>false},log:{warn(){},info(){}},ui:{onVisible(){},isVisible:()=>true}};
const ids={};units.forEach(u=>{ids[u]=profiles[u][1];});
async function recovery() {
    let attempts=0,watchers=0,closed=0,ready,stale,finish;
    const signals={
        watch:async(i,id,h)=>{if(h.VehicleCondition||h.powerStateDetailed) watchers++;},
        proxy:async()=>{
            attempts++;
            if(attempts===1 || attempts===4) throw Error('unavailable');
            if(attempts===5) await new Promise(ok=>{finish=ok;});
            return {shutdown:async()=>{closed++;}};
        },
        on:async()=>attempts!==2,
        onAvailable:async(p,cb)=>{
            if(attempts===3){stale=cb;throw Error('setup');}
            ready=cb;cb(true);
        }
    };
    const r=new Reader(Object.assign({signals},ctx));
    r.init();await wait();
    Object.assign(r,{condition:10,power:true});
    const tick=async ms=>{now+=ms;await r.tick(now);await wait();};
    await tick(999);assert.strictEqual(attempts,1);
    r.set('focus',false);await tick(1);assert.strictEqual(attempts,1);
    r.set('focus',true);await tick(0);assert.strictEqual(attempts,2);
    await tick(1999);assert.strictEqual(attempts,2);
    await tick(1);assert.strictEqual(attempts,3);
    stale(true);assert(!r.link.available);
    await tick(3999);assert.strictEqual(attempts,3);
    await tick(1);await tick(60000);
    assert.strictEqual(attempts,4);assert.strictEqual(closed,2);
    r.recheck();r.recheck();await tick(5000);
    assert.strictEqual(attempts,5);finish();await wait();
    assert.strictEqual(r.reason(),'');assert.strictEqual(watchers,4);
    ready(false);await tick(60000);assert.strictEqual(attempts,5);
    ready(true);stale(false);assert(!r.reason());
    console.log('PASS TASU bounded 1/2/4 s, focus guard, cleanup, manual retry, no duplicate watchers, stale callback');
}
async function scan(mask,status) {
    const r=new Reader(ctx,{available:true,physical:async(a,s,d)=>{
        assert.strictEqual(s,25);assert.deepStrictEqual(d,[2,12]);
        return a!==48?[89,2,255]:[89,2,mask].concat(status?[18,52,86,status]:[]);
    }});
    Object.assign(r,{visible:true,focus:true,condition:10,power:true,page:5,ids});
    r.acceptSpeed({speedVehicleCentreOfGravity:0},now);
    assert(r.scan());
    for(let i=0;i<4;i++){await r.tick(now);now+=200;}
    const cv=new Canvas(1600,520),labels=[];
    cv.chrome={};cv.text=s=>{labels.push(s);return 1;};
    draw(cv,theme(),r.snapshot(now),{page:5,codes:0},[],{});
    console.log('EPS',mask,status||0,labels.filter(s=>/кодов нет|полного скана|Только 0|Неполный скан|Формат/.test(s)));
    return labels.join(' ');
}
async function run(){
    await recovery();
    assert((await scan(255)).includes('По маске 0C кодов нет'));
    for(const mask of [4,8]){
        const empty=await scan(mask);
        assert(empty.includes('Нет полного скана')&&empty.includes('Только 0'+mask)&&!empty.includes('кодов нет'));
        const found=await scan(mask,mask);
        assert(found.includes('Неполный скан')&&found.includes('123456'));
    }
    for(const [mask,status] of [[255,1],[4,8],[0,0]]) {
        const bad=await scan(mask,status);
        assert(bad.includes('Нет полного скана')&&bad.includes('Формат')&&!bad.includes('123456'));
    }
    assert.throws(()=>parse('EPS','DTC',[89,2,255,1,2,3,1]));
    console.log('PASS complete and partial DTC masks, retained matching codes, rejected out-of-mask status');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
