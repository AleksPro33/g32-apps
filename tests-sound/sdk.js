'use strict';
// Run the staged Sound entry and the real kit against a deliberately slow SDK.
const assert=require('assert'), fs=require('fs'), path=require('path');
const EventEmitter=require('events');
const {harness,mkdirp}=require('../kit/tools/kit_harness');
const stage=path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const spec=require(path.join(stage,'kit/app-spec.json'));

process.env.MGU_RENDERER='software';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let pending,app,opens=0,drops=0,started=false,ready=false,watches=0;
const mode=process.argv[2]||'normal', config=mode==='config';
if(mode==='declared') spec.screens[0].buttons=[['BTN_SETTINGS','Settings']];
const h=harness(spec);
process.env.MGU_PANIC_DIR=h.dataDir;
const notice='ProvisioningNotifier::provisioningHandler Provisioning data missing for '+spec.id+'.';
const originalWarnings=[];let sdkCalls=0,statusCalls=0;
const signals={async watch(iface,instance,handlers,log,opts){
    assert(!started);watches++;
    opts.onService('online');
    const send=()=>{
        if(handlers.DataPowerTrain2)handlers.DataPowerTrain2({statusGearSelectionDrive:'P'});
        if(handlers.statusCarSpeed2)handlers.statusCarSpeed2({speedVehicleCentreOfGravity:0});
    };
    const timer=setInterval(send,40);
    return {available:true,shutdown(){clearInterval(timer);drops++;}};
}};
const components={};
function component(name){
    if(name==='KIT_HMI_ID8'||(name==='BTN_SETTINGS'&&mode!=='present'))return null;
    if(components[name])return components[name];
    const c=new EventEmitter();
    c.getId=()=>name;
    c.getStringBundle=()=>({setStrings:async()=>{}});
    for(const key of ['updateResources','setValue','setProperty','setRowCount'])c[key]=async()=>{};
    return components[name]=c;
}
function sdkStub(sdk){
    sdk.logging.getSDKLogger().warn=x=>originalWarnings.push(x);
    let active=false;
    sdk.OnlineApp.prototype.registerActive=async function(){
        if(mode==='slow')await wait(100);
        if(mode!=='inactive')active=true;
    };
    sdk.OnlineApp.prototype.getActiveState=()=>active?'ACTIVE':'INACTIVE';
    sdk.OnlineApp.prototype.sendStatus=async function(key){
        assert.strictEqual(key,'appStatus');statusCalls++;
        await wait(mode==='slow'?1100:650);assert.strictEqual(opens,0);
        if(mode==='reject')throw Error('rejected');
        ready=true;
    };
    sdk.OnlineApp.prototype.sdkVersion=mode==="otherSDK"?"27.0.0":"26.23.1";
    sdk.OnlineApp.prototype.start=async function(){
        app=this;started=true;assert.strictEqual(watches,config?0:2);
        this.packageJson={name:spec.id,mguLocalOnly:mode!=='cloud',oapAppSettings:{userLoginRequired:mode==='login'}};
        if(mode==='analytics')this.packageJson.oapAnalytics={};
        this.started=true;
        this.emit('appStatusProxyReady');
        sdk.logging.getSDKLogger().warn(notice);
        if(mode==='fault')sdk.logging.getSDKLogger().error('real startup failure');
        if(config){this.startReason='CONFIG_STATE';return;}
        this.startReason='OTHER_APP';
        const rhmi=this.rhmiApplication=new EventEmitter();
        rhmi.getByName=component;
        rhmi.getResourceBundle=()=>({createResourceHandles:async()=>{},getResourceHandle:()=>1,destroyResourceHandles:async()=>{}});
        mkdirp(path.join(h.root,'rhmiData','resources'));
        rhmi.mapEntryState=async()=>{};
        rhmi.openState=async id=>{assert(ready);assert.strictEqual(id,'MAIN');opens++;};
        rhmi.closeState=async()=>{};
        mkdirp(path.join(h.root,'rhmiData'));
        fs.writeFileSync(path.join(h.root,'rhmiData','application.json'),
            JSON.stringify({application:{entryPoints:[{uuid:'test'}]}}));
        if(mode!=='slow')await wait(600);
    };
    sdk.OnlineApp.prototype.initialized=async function(){sdkCalls++;
        await wait(650);assert.strictEqual(opens,0);ready=true;
    };
}
async function run(){
    process.argv.push('--startReason',config?'CONFIG_STATE':'OTHER_APP');
    require.cache[path.join(stage,'kit/mgu.js')]={loaded:true,exports:{run(impl){
        assert(impl.localStatusOnly&&impl.localSdkNotices&&impl.optionalSettingsButton);
        const original=impl.beforeSdkStart;
        impl.beforeSdkStart=base=>original(Object.assign({},base,{signals}));
        return pending=h.start(impl,sdkStub);
    }}};
    require(path.join(stage,'app.js'));
    let ctx,err;
    try{ctx=await pending;}catch(e){err=e;}
    const fail=mode==='reject'||mode==='inactive';
    const fallback=['otherSDK','cloud','analytics','login'].includes(mode);
    await wait(130);
    assert.strictEqual(sdkCalls,fallback?1:0);
    assert.strictEqual(statusCalls,fallback||mode==='inactive'?0:1);
    assert.strictEqual(!!err,fail);
    assert.strictEqual(originalWarnings.filter(x=>x===notice).length,1);
    const log=h.log();
    assert.strictEqual(log.includes('SDK_INFO '+notice),!fail&&!fallback&&mode!=='fault',log.slice(-600));
    assert.strictEqual(log.includes('SDK_WARN '+notice),fail||fallback||mode==='fault');
    if(mode==='fault')assert(log.includes('SDK_ERROR real startup failure'));
    assert.strictEqual(log.includes('no RHMI component named BTN_SETTINGS'),mode==='declared');
    if(mode==='present')assert(components.BTN_SETTINGS);
    if(!fallback&&!fail)assert.strictEqual(app.isInitialized,true);
    console.log(mode, 'initialized calls',sdkCalls,'appStatus calls',statusCalls,'MAIN',opens,'error',err?err.message:'none');
    if(config||fail){assert.strictEqual(opens,0);assert.strictEqual(drops,config?0:2);return;}
    await wait(120);
    assert(ctx && ctx.ui.isVisible('MAIN'),h.log().slice(-800));
    assert.strictEqual(opens,1);
    app.emit('changeVisibility',{visible:false});
    await wait(20);assert.strictEqual(drops,2);

}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
