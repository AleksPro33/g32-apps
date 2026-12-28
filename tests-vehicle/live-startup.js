'use strict';
// Run the staged client with the actual kit and a simulated SDK. No car or IPC.
const assert=require('assert'), fs=require('fs'), path=require('path');
const EventEmitter=require('events');
const {harness,mkdirp}=require('../kit/tools/kit_harness');
const stage=path.resolve(__dirname,'../dist/live_data/source/javascript');
const spec=Object.assign({},require(path.join(stage,'kit/app-spec.json')),{id:'live_data2'});
process.env.MGU_RENDERER='software';
process.env.MGU_PANIC_DIR=fs.mkdtempSync(path.join(stage,'../startup-'));
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let client;
require.cache[path.join(stage,'kit/mgu.js')]={loaded:true,exports:{run(x){client=x;}}};
require(path.join(stage,'kit/readonly-diag')).ReadOnlyDiag=class {
    async init(){this.stats={};}
    cancel(){} wake(){} silent(){return false;}
};
require(path.join(stage,'app.js'));
const baseline=process.argv.includes('--baseline');

async function run(mode) {
    const h=harness(spec), writes=[], lifecycle=[], components={}, feeds={};
    const ownNotice='ProvisioningNotifier::provisioningHandler Provisioning data missing for '+spec.id+'.';
    const otherNotice='ProvisioningNotifier::provisioningHandler Provisioning data missing for live_data.';
    const originalWarnings=[];
    const fallback=['external','other-id','login','analytics','other-sdk'].includes(mode);
    const noScreens=mode==='headless' || mode==='config';
    const processEvents=['exit','uncaughtException','unhandledRejection'];
    const oldListeners=processEvents.map(name=>process.listeners(name));
    let sdkLogger;
    const resource={createResourceHandles:async()=>{},getResourceHandle:()=>1,destroyResourceHandles:async()=>{}};
    let app,ctx;
    const full=mode==='local';
    const comp=name=>{
        if(name==='KIT_HMI_ID8')return null;
        if(components[name])return components[name];
        const c=components[name]=new EventEmitter();
        c.getId=()=>name;
        c.getResourceBundle=()=>resource;
        c.getStringBundle=()=>({setStrings:async()=>{}});
        for (const op of ['updateResources','setProperty','setRowCount','setValue'])
            c[op]=async(...args)=>{writes.push([name,op].concat(args));};
        return c;
    };
    mkdirp(path.join(h.root,'rhmiData/resources'));
    fs.writeFileSync(path.join(h.root,'rhmiData/application.json'),
        JSON.stringify({application:{entryPoints:[{uuid:'parameters'}]}}));
    const impl=Object.assign({},client);
    if (!full) { impl.start=()=>{}; impl.background=()=>{}; }
    else impl.start=c=>{
        ctx=c;
        c.signals.hasNative=()=>true;
        c.signals.watch=async(i,n,fields)=>{
            Object.assign(feeds,fields);
            return {iface:i,available:true,shutdown(){}};
        };
        return client.start(c);
    };
    await h.start(impl,sdk=>{
        sdkLogger=sdk.logging.getSDKLogger();
        sdkLogger.warn=message=>originalWarnings.push(message);
        const proto=sdk.OnlineApp.prototype;
        proto.sdkVersion=mode==='other-sdk'?'27.0.0':'26.23.1';
        proto.createStartWidgetRhmiApplication=()=>{};
        proto.start=async function(){
            app=this;
            app.startReason=mode==='config'?'CONFIG_STATE':'AUTOSTART';
            app.started=true;
            app.packageJson={name:mode==='other-id'?'live_data':spec.id,mguLocalOnly:mode!=='external',
                oapAppSettings:{userLoginRequired:mode==='login'}};
            if(mode==='analytics')app.packageJson.oapAnalytics={};
            app.emit('appStatusProxyReady');
            sdkLogger.warn(ownNotice);
            if(mode==='repeat')sdkLogger.warn(ownNotice);
            sdkLogger.warn(otherNotice);
            if(mode==='sdk-error')sdkLogger.error('CurrentVehicleUnits::initVehicleDataProxy failed');
            if(noScreens)return;
            const rhmi=app.rhmiApplication=new EventEmitter();
            rhmi.getByName=comp;
            rhmi.getResourceBundle=()=>resource;
            rhmi.mapEntryState=async()=>{};
            rhmi.openEntryState=async()=>{lifecycle.push('open');};
        };
        proto.getActiveState=()=> 'ACTIVE';
        proto.sendStatus=async k=>{
            assert(!h.log().includes('SDK_INFO '+ownNotice),'classified before appStatus');
            if(mode==='status-failure')throw Error('test appStatus failure');
            lifecycle.push(k);
        };
        proto.initialized=async()=>{lifecycle.push('standard');};
    }).catch(error=>{
        if(mode!=='status-failure')throw error;
        assert.strictEqual(error.message,'test appStatus failure');
    });
    await turn();
    if(!baseline) {
        const info=full || mode==='repeat';
        const log=h.log();
        const count=line=>log.split(line+'\n').length-1;
        assert.strictEqual(count('SDK_INFO '+ownNotice),info?1:0,mode+' first notice');
        assert.strictEqual(count('SDK_WARN '+ownNotice),info && mode!=='repeat'?0:1,mode+' warnings');
        assert.strictEqual(count('SDK_WARN '+otherNotice),1,mode+' other ID');
        if(mode==='sdk-error')assert(log.includes('SDK_ERROR CurrentVehicleUnits::initVehicleDataProxy failed'));
        if(mode==='status-failure')assert(log.includes('FATAL start failed: Error: test appStatus failure'));
        sdkLogger.warn(ownNotice);
        assert(h.log().slice(log.length).includes('SDK_WARN '+ownNotice),mode+' late notice');
        const expected=mode==='repeat'?[ownNotice,ownNotice]:[ownNotice];
        assert.deepStrictEqual(originalWarnings.filter(w=>w===ownNotice || w===otherNotice),
            expected.concat([otherNotice,ownNotice]),mode+' original SDK warnings');
    }
    if (!full) {
        const expected=noScreens || mode==='status-failure'?[]:[fallback?'standard':'appStatus'];
        assert.deepStrictEqual(lifecycle,expected,mode);
        processEvents.forEach((name,i)=>process.listeners(name).forEach(fn=>{
            if(!oldListeners[i].includes(fn))process.removeListener(name,fn);
        }));
        return;
    }
    assert(ctx,'main did not start');
    ctx.display._hmiBar();
    await delay(100);
    const hidden=()=>writes.filter(x=>!x[0].endsWith('_WIDGET'));
    console.log(spec.version,'hidden RHMI operations',hidden().length,'initialization',lifecycle.join(','));
    if (baseline) {
        assert(hidden().length>0 && lifecycle.includes('standard'));
        console.log('Hidden components:',Array.from(new Set(hidden().map(x=>x[0]))).join(' '));
        return;
    }
    assert.deepStrictEqual(lifecycle,['appStatus']);
    assert.strictEqual(app.isInitialized,true);
    assert.deepStrictEqual(hidden(),[]);
    assert(feeds.bcDataAll,'trip subscriptions must start before showing MAIN');
    ctx.settings.set('autoScan',false);
    const widget=comp('LIVE_DATA2_WIDGET');
    widget.spawnedInstances={1:{widgetSize:1},2:{widgetSize:2}};
    app.emit('startWidgetInitialized',{getByName:comp});
    for(let i=0;i<50 && !writes.some(x=>x[0]==='LIVE_DATA2_WIDGET' && x[3]==='BackgroundImage1');i++)await delay(40);
    assert(writes.some(x=>x[0]==='LIVE_DATA2_WIDGET' && x[2]===1 && x[3]==='Title'));
    assert(writes.some(x=>x[0]==='LIVE_DATA2_WIDGET' && x[2]===2 && x[3]==='BackgroundImage1'));
    widget.emit('action',{spawnId:1});
    await turn();
    assert(lifecycle.includes('open'));
    assert.strictEqual(ctx.ui.isVisible('MAIN'),false);
    assert.deepStrictEqual(hidden(),[],'no writes on entry acknowledgement');
    const images=()=>writes.filter(x=>x[0]==='MAIN_GFX' && x[1]==='setValue').length;
    async function frame(previous){
        for(let i=0;i<40 && images()===previous;i++)await delay(25);
        assert(images()>previous,'missing visible image: '+h.log().slice(-600));
    }
    comp('MAIN').emit('visible',{visible:true});
    await frame(0);
    assert(hidden().some(x=>x[0]==='BTN_ACTION'));
    assert(!hidden().some(x=>x[0].startsWith('SET')));
    comp('MAIN').emit('visible',{visible:false});
    await turn();
    const before=hidden().length;
    ctx.settings.set('currency','EUR');
    ctx.display._hmiBar();
    await delay(40);
    assert.strictEqual(hidden().length,before);
    comp('SETTINGS').emit('visible',{visible:true});
    await turn();
    const rows=hidden().slice(before);
    assert.strictEqual(rows[0][0],'SETTINGS');
    assert(rows.some(x=>x[0]==='SET_INJECTIONLOG'));
    comp('SETTINGS').emit('visible',{visible:false});
    const old=images();
    app.emit('entryPointExecute','parameters','ENTRY_POINT','parameters');
    await turn();
    assert(!ctx.ui.isVisible('MAIN'));
    app.rhmiApplication.emit('applicationStackChanged',{ROOT_APP:['MAIN']});
    await frame(old);
    app.rhmiApplication.emit('applicationStackChanged',{});
    assert(!ctx.ui.isVisible('MAIN'));
    assert(!/FATAL|ERROR|app start failed/.test(h.log()),h.log().slice(-750));
}
(async()=>{
    if(!baseline)for(const mode of ['external','other-id','login','analytics','other-sdk',
        'repeat','sdk-error','status-failure','headless','config'])await run(mode);
    await run('local');
    console.log(baseline?'Baseline reproduced':'PASS local appStatus, SDK notices, fallback profiles, hidden trips, widgets, opening and settings');
    process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
