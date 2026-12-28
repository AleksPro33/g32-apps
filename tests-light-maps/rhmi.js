'use strict';
// Real kit lifecycle with an isolated OnlineApp stub, no vehicle services.
const assert=require('assert'), fs=require('fs'), path=require('path'), os=require('os');
const {harness,mkdirp}=require('../kit/tools/kit_harness');
const stage=path.resolve(__dirname,'../dist/g32_maps/source/javascript');
const spec=require(path.join(stage,'kit/app-spec.json'));
process.env.MGU_RENDERER='software';
process.env.MGU_PANIC_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'maps-panic-'));
let maps;
const kit=path.join(stage,'kit/mgu.js');
require.cache[kit]={loaded:true,exports:{run(impl){maps=impl;}}};
require(path.join(stage,'app.js'));
assert.strictEqual(maps.completeConfigState,true);
async function test(reason,options={}){
    const h=harness(spec);
    const marker=path.join(h.dataDir,'safeboot.json');
    const before=JSON.stringify({fails:1,last:{step:'start',error:'previous'},starting:null});
    fs.writeFileSync(marker,before);
    let calls=0,starts=0,opens=0,background=0;
    const impl=Object.assign({},maps,{start(){starts++;}});
    if(options.background)impl.background=()=>{background++;};
    if(options.legacy)delete impl.completeConfigState;
    const events=['uncaughtException','exit','unhandledRejection'];
    const existing=events.map(name=>process.listeners(name));
    const ctx=await h.start(impl,sdk=>{
        const proto=sdk.OnlineApp.prototype;
        proto.start=async function(){
            this.startReason=reason;
            this.emit('appStatusProxyReady');
            if(options.screens){
                this.rhmiApplication={
                    on(){},getByName(){return {on(){}};},
                    mapEntryState:async()=>{},openEntryState:async()=>{opens++;}
                };
                this.getLastExecutedEntryPointUuid=()=>'map-entry';
                mkdirp(path.join(h.root,'rhmiData'));
                fs.writeFileSync(path.join(h.root,'rhmiData/application.json'),
                    JSON.stringify({application:{entryPoints:[{uuid:'map-entry'}]}}));
            }else if(options.resources){
                sdk.logging.getSDKLogger().info("Can't get resources due to test failure. Not creating RHMI App");
            }
        };
        proto.initialized=async function(){
            calls++;
            if(options.fail)throw Error('test failure');
        };
    });
    await new Promise(resolve=>setTimeout(resolve,10));
    // Each harness starts a fresh kit in this same test process.
    events.forEach((name,i)=>process.listeners(name).forEach(fn=>{
        if(!existing[i].includes(fn))process.removeListener(name,fn);
    }));
    const log=h.log();
    if(options.screens){
        assert(ctx && ctx.app.rhmiApplication);
        assert.strictEqual(starts,1);
        assert.strictEqual(calls,1);
        assert.strictEqual(opens,reason==='ENTRY_POINT'?1:0);
        assert(!log.includes('no RHMI application'));
    }else if(options.background){
        assert.strictEqual(background,1);
        assert.strictEqual(calls,0);
        assert(log.includes('running in the background'));
    }else if(reason==='CONFIG_STATE'&&!options.legacy){
        assert.strictEqual(calls,1);
        assert.strictEqual(starts,0);
        assert.strictEqual(fs.readFileSync(marker,'utf8'),before);
        assert(!log.includes('the SDK created no RHMI application'));
        assert.strictEqual(log.includes('CONFIG_STATE: notified MainApp'),!options.fail);
        if(options.fail)assert(log.includes('ERROR CONFIG_STATE: could not notify MainApp'));
        if(options.resources)assert(log.includes('SDK_ERROR'));
    }else{
        assert.strictEqual(calls,0);
        assert.strictEqual(starts,0);
        assert(log.includes('ERROR the SDK created no RHMI application (start reason '+(reason||'UNKNOWN')+')'));
    }
    console.log('PASS',String(reason),JSON.stringify(options));
}
(async()=>{
    await test('CONFIG_STATE');
    await test('CONFIG_STATE',{fail:true});
    await test('CONFIG_STATE',{resources:true});
    await test('CONFIG_STATE',{legacy:true});
    await test('CONFIG_STATE',{background:true});
    for(const reason of ['ENTRY_POINT','BOOKMARK','LUM','OTHER_APP',undefined])await test(reason);
    await test('OTHER_APP',{screens:true});
    await test('ENTRY_POINT',{screens:true});
    process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
