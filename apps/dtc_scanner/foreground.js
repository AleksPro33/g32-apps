'use strict';
// A single foreground request, only after an explicit OTHER_APP request.
// ID7 sends DataPowerTrain2 at 1 Hz. Never infer P from speed or cached UI data.
function clock(){
    const t=process.hrtime();
    return t[0]*1000+Math.floor(t[1]/1e6);
}
function attach(ctx, now=clock, cancelRead=()=>{}){
    const {app,ui,signals,log}=ctx;
    let pending=null, active=null, stopped=false, panic=false, closing=false;
    function finish(reason,close){
        const s=active;
        if(!s)return;
        active=null;
        clearInterval(s.timer);
        s.close=close && s.sent;
        if(s.close)cancelRead();
        s.subs.forEach(drop);
        log.info('remote: '+reason);
        if(s.close && s.accepted) dismiss();
    }
    function drop(sub){
        Promise.resolve().then(()=>sub.shutdown()).catch(()=>{});
    }
    function dismiss(){
        closing=true;
        Promise.resolve().then(()=>ui.rhmi.closeState('MAIN'))
            .then(()=>{closing=false;},()=>{closing=false;log.warn('remote: close rejected');});
    }
    function request(){
        if(pending||active||stopped||panic||closing||!ui.rhmi||ui.isVisible('MAIN'))return;
        const s=active={start:now(),subs:[],last:[],count:[0,0],since:null};
        function current(){
            if(active!==s)return false;
            const t=now();
            if(s.accepted && !s.visible && t-s.acceptedAt>=3000){
                finish('MAIN visibility timeout',true);
                return false;
            }
            if(t<s.start || (!s.accepted && t-s.start>4000) ||
               s.last.some((at,i)=>t<at || t-at>(i===0?1150:800)) ||
               s.subs.some(sub=>sub.error || (s.since!==null && sub.available!==true))){
                finish('parking confirmation expired, age ms '+s.last.map(at=>t-at).join('/'),true);
                return false;
            }
            return true;
        }
        function sample(i,ok){
            if(!current())return;
            if(!ok){finish('not parked or invalid signal',true);return;}
            // The second gearbox field is silent on some ID7 builds. If it
            // reports a conflicting stage the entire request is cancelled.
            if(i<2){s.last[i]=now();s.count[i]++;}
            check();
        }
        // The first software frame may occupy the event loop for several
        // hundred ms. Begin with two recent samples, never extend the expiry.
        function aligned(){
            const t=now();
            return t-s.last[0]<=160 && t-s.last[1]<=90;
        }
        function check(){
            if(!current()||s.sent||s.subs.length!==2||s.subs.some(sub=>sub.available!==true)||!s.count[0]||!s.count[1])return;
            if(s.since===null)s.since=now();
            if(now()-s.since<1000||s.count[0]<2||s.count[1]<2||s.preparing||!aligned())return;
            if(ui.isVisible('MAIN'))return finish('already visible',false);
            s.preparing=true;
            open().catch(()=>{if(active===s)finish('MAIN rejected',s.sent);});
        }
        async function open(){
            // Recheck the latest signals before requesting the screen. No model writes here.
            await Promise.resolve();
            if(!current())return;
            if(!aligned()){s.preparing=false;return;}
            if(ui.isVisible('MAIN'))return finish('already visible',false);
            pending=s;
            s.sent=true;
            s.requested=now();
            log.info('remote: parked, requesting MAIN after '+(now()-s.start)+' ms');
            try{
                await ui.rhmi.openState("MAIN");
            }finally{
                pending=null;
                if(s.close) dismiss();
            }
            if(active!==s)return;
            if(!current()){dismiss();return;}
            s.accepted=true;
            log.info('remote: MAIN accepted');
            // Acceptance is not visibility. Only a native MAIN event may start a scan.
            s.acceptedAt=now();
        }
        async function watch(iface,handlers){
            let online=false;
            const sub=await signals.watch(iface,'1',handlers,null,{
                latestOnly:true,pollMs:handlers.statusCarSpeed2?120:0,
                // Discard getter replies that cross a polling window, even
                // if the JS event loop stalled before issuing the next read.
                readEpoch:()=>Math.floor(now()/150),
                onService(status){
                    if(active!==s)return;
                    if(status==='online')online=true;
                    else if(online||status==='error')finish('service unavailable',true);
                }
            });
            if(active!==s)return drop(sub);
            s.subs.push(sub);
            if(sub.error)finish('subscription failed',true);
        }
        s.timer=setInterval(check,50);
        log.info('remote: checking parking');
        const failed=()=>{if(active===s)finish('signals unavailable',true);};
        watch('de.bmw.infrastructure.VehicleInformation',{
            DataPowerTrain2:v=>sample(0,v && (v.statusGearSelectionDrive==='P'||v.statusGearSelectionDrive===3)),
            statusGearboxDrive:v=>sample(2,v && (v.statusActualStageDrive==='P'||v.statusActualStageDrive===1))
        }).catch(failed);
        watch('de.bmw.infotainment.vehicle.Vehicle2',{
            statusCarSpeed2:v=>sample(1,v && v.speedVehicleCentreOfGravity===0)
        }).catch(failed);
    }
    app.on('entryPointExecute',()=>{
        if(pending)pending.close=false;
        finish('manual entry',false);
    });
    app.on('shutdown',()=>{stopped=true;finish('shutdown',false);});
    app.on('changeVisibility',e=>{
        log.info('remote: visibility event, OTHER_APP='+!!(e && e.reason==='OTHER_APP'));
        if(e && e.visible===true && e.reason==='OTHER_APP')request();
        else if(e && e.visible===false)finish('hidden by HMI',false);
    });
    ui.onVisible((name,on)=>{
        if(name!=='MAIN'||!active)return;
        if(!on && !active.visible)return;
        if(!on||!active.sent)return finish('HMI navigation',false);
        active.visible=true;
        log.info('remote: MAIN visible');
    });
    ctx.onPanic(on=>{panic=on;if(on)finish('stop all',true);});
    const initial=app.visibilityData;
    if(initial ? initial.visible===true && initial.reason==='OTHER_APP' : app.startReason==='OTHER_APP')request();
    // The PNG encoder and software fallback share the Node 8 event loop
    // with SOME/IP. During a cold start or renderer reconnect, allow the
    // getters and 1 Hz selector event to run before another expensive frame.
    return function canDraw(){
        const s=active;
        if(!s || !s.sent)return true;
        const t=now();
        const gpu=ctx.display && ctx.display.gpu;
        // Let display.js reconnect the ID7 controller before encoding a cached scan.
        if(gpu && t-s.requested<2000 && (!gpu.ready || (gpu.native && gpu.info &&
            !gpu.info.controller && !ctx.display.ctlTries)))return false;
        if(gpu && gpu.onScreen && gpu.ready)return true;
        if(t-s.last[0]>520 || t-s.last[1]>160)return false;
        if(s.drawAt!==undefined && s.drawAt>=s.last[1])return false;
        s.drawAt=t;
        return true;
    };
}
module.exports={attach};
