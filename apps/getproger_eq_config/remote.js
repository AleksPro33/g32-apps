'use strict';
// A single foreground request, independent of sound, presets and manual entry.
// ID7 sends DataPowerTrain2 at 1 Hz. Never infer P from speed or cached UI data.
function clock(){
    const t=process.hrtime();
    return t[0]*1000+Math.floor(t[1]/1e6);
}
function prepare({app,signals,log}, argv, now=clock){
    let ctx=null, ui=null, initialized=false;
    let pending=null, active=null, stopped=false, panic=false, closing=false;
    function finish(reason,close){
        const s=active;
        if(!s)return;
        active=null;
        clearInterval(s.timer);
        s.close=close && s.sent;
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
    function occupied(){
        return ui.isVisible('MAIN') || ui.isVisible('SETTINGS');
    }
    function request(cold){
        if(pending||active||stopped||panic||closing||app.shuttingDown)return;
        if(!cold && (!initialized||!ui.rhmi||occupied()))return;
        const s=active={start:now(),subs:[],last:[],count:[0,0],since:null};
        s.check=check;
        function current(){
            if(active!==s)return false;
            const t=now();
            if(app.shuttingDown || t<s.start || (!s.accepted && t-s.start>4000) ||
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
            if(!initialized||now()-s.since<1000||s.count[0]<2||s.count[1]<2||s.preparing||!aligned())return;
            if(occupied())return finish('already visible',false);
            s.preparing=true;
            open().catch(()=>{if(active===s)finish('MAIN rejected',s.sent);});
        }
        async function open(){
            const main=ui.comp('MAIN');
            if(main && main.updateResources)await main.updateResources();
            if(!current())return;
            if(!aligned()){s.preparing=false;return;}
            if(occupied())return finish('already visible',false);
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
            ui._setVisible('MAIN',true);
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
        log.info('remote: checking parking'+(cold?' during SDK startup':''));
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
        if(e && e.visible===true && e.reason==='OTHER_APP')request(false);
        else if(e && (e.visible===false || !initialized))finish('HMI navigation',false);
    });
    // The command-line hint only starts read-only watches. Never use it to
    // authorize MAIN, restart a cancelled request or reset the 4 s deadline.
    const index=argv.indexOf('--startReason');
    if(index>=0 && index===argv.lastIndexOf('--startReason') && argv[index+1]==='OTHER_APP')request(true);
    function bind(value){
        ctx=value;
        ui=ctx.ui;
        ui.onVisible((name,on)=>{
            if(!active)return;
            if((name==='MAIN' && (on?!active.sent:active.accepted)) ||
                (name==='SETTINGS' && on && !active.sent))finish('HMI navigation',false);
        });
        ctx.onPanic(on=>{panic=on;if(on)finish('stop all',true);});
        return frameMode;
    }
    function cancel(){
        stopped=true;
        finish('startup cancelled',false);
    }
    function ready(value){
        if(stopped||!ctx||ctx!==value||ctx.app!==app||!ui.rhmi||app.shuttingDown)return cancel();
        initialized=true;
        if(!active)return;
        if(app.startReason!=='OTHER_APP'||panic||occupied()||
           (app.getLastExecutedEntryPointUuid && app.getLastExecutedEntryPointUuid())){
            return finish('remote start not confirmed',false);
        }
        active.check();
    }
    return {bind,ready,cancel};
    // The PNG encoder and software fallback share the Node 8 event loop
    // with SOME/IP. During a cold start or renderer reconnect, allow the
    // getters and 1 Hz selector event to run before another expensive frame.
    function frameMode(){
        const s=active;
        if(!s || !s.sent)return true;
        const t=now();
        const gpu=ctx.display && ctx.display.gpu;
        // On this ID7 the first foreground notification can cause the kit to
        // reconnect to acquire the controller. With no cached frame yet the
        // disconnect cannot synchronously replay and encode that frame again.
        if(gpu && t-s.requested<2000 && (!gpu.ready || (gpu.native && gpu.info &&
            !gpu.info.controller && !ctx.display.ctlTries)))return false;
        if(gpu && gpu.onScreen && gpu.ready && s.full)return true;
        if(t-s.last[0]>520 || t-s.last[1]>160)return false;
        if(s.drawAt!==undefined && s.drawAt>=s.last[1])return false;
        const first=s.drawAt===undefined;
        s.drawAt=t;
        if(first && gpu)return 'preview';
        s.full=true;
        return true;
    }
}
module.exports={prepare};
