'use strict';
// Run the staged Sound entry and the real kit against a deliberately slow SDK.
const assert=require('assert'), fs=require('fs'), path=require('path');
const EventEmitter=require('events');
const {harness,mkdirp}=require('../kit/tools/kit_harness');
const stage=path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const spec=require(path.join(stage,'kit/app-spec.json'));
const h=harness(spec);
process.env.MGU_RENDERER='software';
process.env.MGU_PANIC_DIR=h.dataDir;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let pending,app,opens=0,drops=0,started=false,ready=false,watches=0;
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
    if(name==='KIT_HMI_ID8')return null;
    if(components[name])return components[name];
    const c=new EventEmitter();
    c.getId=()=>name;
    c.getStringBundle=()=>({setStrings:async()=>{}});
    for(const key of ['updateResources','setValue','setProperty','setRowCount'])c[key]=async()=>{};
    return components[name]=c;
}
function sdkStub(sdk){
    sdk.OnlineApp.prototype.start=async function(){
        app=this;started=true;assert.strictEqual(watches,2);
        this.startReason='OTHER_APP';
        const rhmi=this.rhmiApplication=new EventEmitter();
        rhmi.getByName=component;
        rhmi.mapEntryState=async()=>{};
        rhmi.openState=async id=>{assert(ready);assert.strictEqual(id,'MAIN');opens++;};
        rhmi.closeState=async()=>{};
        mkdirp(path.join(h.root,'rhmiData'));
        fs.writeFileSync(path.join(h.root,'rhmiData','application.json'),
            JSON.stringify({application:{entryPoints:[{uuid:'test'}]}}));
        await wait(600);
    };
    sdk.OnlineApp.prototype.initialized=async function(){
        await wait(650);assert.strictEqual(opens,0);ready=true;
    };
}
async function run(){
    process.argv.push('--startReason','OTHER_APP');
    require.cache[path.join(stage,'kit/mgu.js')]={loaded:true,exports:{run(impl){
        const original=impl.beforeSdkStart;
        impl.beforeSdkStart=base=>original(Object.assign({},base,{signals}));
        return pending=h.start(impl,sdkStub);
    }}};
    require(path.join(stage,'app.js'));
    const ctx=await pending;
    await wait(120);
    assert(ctx && ctx.ui.isVisible('MAIN'),h.log().slice(-800));
    assert.strictEqual(opens,1);
    app.emit('changeVisibility',{visible:false});
    await wait(20);assert.strictEqual(drops,2);
    console.log('Sound SDK: both watches before start, no UI until initialized, single MAIN and cleanup OK');
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
