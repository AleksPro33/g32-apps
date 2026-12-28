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
assert.strictEqual(maps.localStatusOnly,true);
assert.strictEqual(maps.localSdkNotices,true);
const provisioning='ProvisioningNotifier::provisioningHandler Provisioning data missing for '+spec.id+'.';
const unloaded='personalizationAddon::unload() - personalization addon already unloaded';
async function test(reason,options={}){
    const h=harness(spec);
    const marker=path.join(h.dataDir,'safeboot.json');
    const before=JSON.stringify({fails:1,last:{step:'start',error:'previous'},starting:null});
    fs.writeFileSync(marker,before);
    let app,calls=0,starts=0,opens=0,background=0,analytics=0,status=0;
    const impl=Object.assign({},maps,{start(){starts++;}});
    const originalWarnings=[];
    let logger;
    if(options.otherClient)delete impl.localSdkNotices;
    if(options.background)impl.background=()=>{background++;};
    if(options.legacy)delete impl.completeConfigState;
    if(options.otherApp)delete impl.localStatusOnly;
    const events=['uncaughtException','exit','unhandledRejection'];
    const existing=events.map(name=>process.listeners(name));
    const ctx=await h.start(impl,sdk=>{
        const proto=sdk.OnlineApp.prototype;
        proto.sdkVersion=options.otherSDK?'27.0.0':'26.23.1';
        logger=sdk.logging.getSDKLogger();
        logger.warn=msg=>originalWarnings.push(msg);
        proto.start=async function(){
            app=this;
            this.packageJson={name:spec.id,mguLocalOnly:!options.nonlocal,
                oapAppSettings:{userLoginRequired:!!options.login}};
            if(options.configured)this.packageJson.oapAnalytics={};
            this.started=true;
            this.isInitialized=false;
            this.appStatus='INITIALIZING';
            this.startReason=reason;
            this.emit('appStatusProxyReady');
            logger.warn(provisioning);
            logger.warn(provisioning.replace(spec.id,'other_app'));
            if(options.loaded)logger.info('personalizationAddon::load() - personalization addon loaded');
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
        proto.getActiveState=function(){return this.appStatus;};
        proto.registerActive=async function(){
            if(!options.inactive)this.appStatus='ACTIVE';
            if(this.isInitialized)await this.sendStatus('appStatus');
        };
        if(!options.noStatus)proto.sendStatus=async function(name){
            assert.strictEqual(name,'appStatus');
            assert.strictEqual(this.appStatus,'ACTIVE');
            status++;calls++;
            if(options.fail)throw Error('test failure');
        };
        proto.initialized=async function(){
            analytics++;calls++;
            this.isInitialized=true;
            if(options.fail)throw Error('test failure');
        };
    });
    await new Promise(resolve=>setTimeout(resolve,10));
    const fallback=options.otherApp||options.otherSDK||options.nonlocal||options.login||options.configured||options.noStatus;
    const notices=status===1&&!options.fail&&!options.resources&&!options.otherClient;
    const initialLog=h.log();
    assert(initialLog.includes((notices?'SDK_INFO ':'SDK_WARN ')+provisioning));
    assert(initialLog.includes('SDK_WARN '+provisioning.replace(spec.id,'other_app')));
    assert.strictEqual(originalWarnings.filter(x=>x===provisioning).length,1);
    // The same text outside startup must remain a warning.
    logger.warn(provisioning);
    assert(h.log().slice(initialLog.length).includes('SDK_WARN '+provisioning));
    if(options.earlyUnload)logger.warn(unloaded);
    const stopReason=options.limit?'MEMORY_LIMIT_REACHED':'STOP_REQUEST';
    const timer=global.setTimeout;
    // Intercept only the delayed process.exit from the kit's shutdown handler.
    try {
        global.setTimeout=(fn,ms)=>{assert.strictEqual(ms,200);};
        app.emit('shutdown',{reason:stopReason,gracePeriod:2000});
    } finally {global.setTimeout=timer;}
    const exitHandlers=process.listeners('exit').filter(f=>!existing[1].includes(f));
    assert.strictEqual(exitHandlers.length,1);
    exitHandlers[0](options.crash?1:0);
    const prior=h.log();
    logger.warn(unloaded);
    const expected=notices&&!options.loaded&&!options.earlyUnload&&!options.limit&&!options.crash;
    assert(h.log().slice(prior.length).includes((expected?'SDK_INFO ':'SDK_WARN ')+unloaded));
    assert.strictEqual(originalWarnings.filter(x=>x===unloaded).length,options.earlyUnload?2:1);
    logger.warn('personalizationAddon::unload() - deInit() failed due to test failure');
    logger.error(unloaded);
    assert(h.log().includes('SDK_WARN personalizationAddon::unload() - deInit() failed'));
    assert(h.log().includes('SDK_ERROR '+unloaded));
    // Each harness starts a fresh kit in this same test process.
    events.forEach((name,i)=>process.listeners(name).forEach(fn=>{
        if(!existing[i].includes(fn))process.removeListener(name,fn);
    }));
    const log=h.log();
    assert.strictEqual(analytics,fallback?calls:0);
    assert.strictEqual(status,fallback?0:calls);
    assert.strictEqual(app.isInitialized,calls===1&&!options.fail);
    assert.strictEqual(log.includes('appStatus sent without SDK analytics'),status===1&&!options.fail);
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
        assert.strictEqual(calls,options.inactive?0:1);
        assert.strictEqual(starts,0);
        assert.strictEqual(fs.readFileSync(marker,'utf8'),before);
        assert(!log.includes('the SDK created no RHMI application'));
        assert.strictEqual(log.includes('CONFIG_STATE: notified MainApp'),!options.fail&&!options.inactive);
        if(options.fail||options.inactive)assert(log.includes('ERROR CONFIG_STATE: could not notify MainApp'));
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
    for(const key of ['otherClient','loaded','earlyUnload','limit','crash'])
        await test('CONFIG_STATE',{[key]:true});
    await test('CONFIG_STATE',{fail:true});
    await test('CONFIG_STATE',{inactive:true});
    for(const key of ['otherApp','otherSDK','nonlocal','login','configured','noStatus'])
        await test('CONFIG_STATE',{[key]:true});
    await test('CONFIG_STATE',{resources:true});
    await test('CONFIG_STATE',{legacy:true});
    await test('CONFIG_STATE',{background:true});
    for(const reason of ['ENTRY_POINT','BOOKMARK','LUM','OTHER_APP',undefined])await test(reason);
    await test('OTHER_APP',{screens:true});
    await test('OTHER_APP',{screens:true,otherApp:true});
    await test('ENTRY_POINT',{screens:true});
    process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
