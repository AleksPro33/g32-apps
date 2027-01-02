'use strict';
const mgu=require('./kit/mgu');
const {frame}=require('./kit/gauges');
const {create}=require('./monitor');
const parking=require('./parking');
const comfort=require('./comfort-probe');
const {createReview,surface,menu}=require('./interface');
const transferScreen=require('./transfer-screen');
const cockpit=require('./cockpit-view');
const cockpitAssets=require('./cockpit-assets');
const cockpitRender=require('./cockpit-render');

mgu.run({
    localStatusOnly: true,
    localSdkNotices: true,
    waitForActive: true,
    completeConfigState: true,
    async start(ctx){
        let dirty=true, last=0, loop, shown=ctx.ui.isVisible('MAIN');
        const opening=require('./opening').create(ctx,parking.time);
        const ui=ctx.ui, monitor=create(ctx.signals,parking.time,shown,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        // Pre-warm OP.IMAGE seat & icon buffers in background so Frame 1 renders in ~4 ms
        setTimeout(()=>{try{cockpitAssets.prewarm();}catch(_){}},60);
        const backs=require('./rear-backrest').create(ctx.signals,parking.time);
        const storage={
            getItem:()=>ctx.settings.get('localDemoM1'),
            setItem:(key,value)=>ctx.settings.set('localDemoM1',value)
        };
        const bmw=createReview(), demo=createReview(Date.now,storage);
        let model=bmw, page=0;
        let wantManual=false, wantPresets=false;
        let serviceOpen=false, diagOpen=false;
        let panic=!ctx.onPanic, revision=0;
        let capabilitiesOpen=false, capabilitiesTab=0;
        let transferOpen=false, transferConfirm=null;

        const probe=comfort.create(()=>{
            if(model===bmw&&shown&&!panic&&ui.isVisible('MAIN')&&!transferOpen&&!capabilitiesOpen&&!serviceOpen&&!diagOpen&&
                probe.snapshot().state==='snapshot'){
                if(page===1&&wantManual&&!manual.isOpen()){
                    revision++;focus=-1;manual.select('manual');
                }else if(page===3&&wantPresets){
                    if(!manual.isOpen()){revision++;focus=-1;manual.select('manual');}
                    if(manual.isOpen()&&!(manual.view()&&manual.view().presets)){
                        revision++;focus=-1;manual.select('preset-open');
                    }
                }
            }
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        const manual=require('./drive-screen').create(ctx,probe,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });

        const transferAvailable=()=>model===bmw&&(page===1||page===3)&&shown&&!panic&&
            ui.isVisible('MAIN')&&ui.hasFocus&&ui.hasFocus('MAIN')&&!ctx.display.sheet;
        const transfer=require('./transfer').create(ctx,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        },()=>transferOpen&&transferAvailable());
        function closeTransfer(){
            if(!transferOpen)return;
            transferOpen=false;
            transferConfirm=null;
            transfer.close();
            focus=-1;revision++;dirty=true;
        }

        const capabilities=require('./capabilities').create(ctx.signals,monitor,probe,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        function closeCapabilities(){
            if(!capabilitiesOpen)return;
            capabilitiesOpen=false;
            capabilities.clear();
            focus=-1;revision++;dirty=true;
        }

        const liveSession=require('./live-session').create(ctx.signals,monitor,p=>
            model===bmw&&shown&&!panic&&ui.hasFocus&&ui.hasFocus('MAIN')&&ui.isVisible('MAIN')&&
            !serviceOpen&&!diagOpen&&!transferOpen&&!capabilitiesOpen&&
            (page===p&&(p===0||p===2)),()=>{dirty=true;if(loop&&shown)loop.kick();},
            msg=>{if(ctx.log&&ctx.log.warn)ctx.log.warn(msg);});

        function ensureManual(){
            if(model!==bmw||page!==1||!shown||panic||serviceOpen||diagOpen)return;
            wantManual=true;wantPresets=false;
            if(probe.snapshot().state==='snapshot'){
                if(!manual.isOpen()){revision++;focus=-1;manual.select('manual');}
                else if(manual.view()&&manual.view().presets){revision++;focus=-1;manual.select('preset-back');}
            }else probe.start(false);
        }
        function ensurePresets(){
            if(model!==bmw||page!==3||!shown||panic||serviceOpen||diagOpen)return;
            wantPresets=true;wantManual=false;
            if(probe.snapshot().state==='snapshot'){
                if(!manual.isOpen()){revision++;focus=-1;manual.select('manual');}
                if(manual.isOpen()&&!(manual.view()&&manual.view().presets)){
                    revision++;focus=-1;manual.select('preset-open');
                }
            }else probe.start(false);
        }
        function syncPage(){
            if(model!==bmw||!shown||panic)return;
            if(serviceOpen||diagOpen||transferOpen||capabilitiesOpen)return;
            if(page===0||page===2){
                if(manual.isOpen())manual.close();
                liveSession.close();
                liveSession.open(page);
            }else if(page===1){
                liveSession.close();
                ensureManual();
            }else if(page===3){
                liveSession.close();
                ensurePresets();
            }
        }
        function leaveOverlays(){
            closeTransfer();closeCapabilities();
            serviceOpen=false;diagOpen=false;
            backs.close();
        }

        if(ctx.onPanic)ctx.onPanic(on=>{
            panic=!!on;
            if(on){opening.reset(false);leaveOverlays();liveSession.close();manual.close();dirty=true;}
        });
        if(ui.onFocus)ui.onFocus((name,on)=>{
            if(name==='MAIN'&&!on){leaveOverlays();liveSession.close();dirty=true;}
            if(name==='MAIN'&&on&&shown){syncPage();dirty=true;if(loop)loop.kick();}
        });

        const motion=[];
        let held=null, steps=[], fallback=[], focus=-1, flash=null;
        const inside=(t,x,y)=>x>=t.x&&y>=t.y&&x<t.x+t.w&&y<t.y+t.h;
        ctx.onTouch((phase,x,y)=>{
            if(manual.isOpen()&&manual.touch(phase,x,y))return true;
            if(phase===1){
                // Highlight on DOWN. The kit still validates UP before acting.
                if(shown&&!panic&&!ctx.display.sheet&&ctx.display.active('MAIN')){
                    const hit=(ctx.display.pageTargets||[]).find(b=>inside(b,x,y));
                    if(hit&&!/^(hold|check|locked)-/.test(hit.key)){
                        flash={key:hit.key,revision,until:parking.time()+90};
                        dirty=true;if(loop)loop.kick();
                    }
                }
                const t=steps.find(b=>inside(b,x,y));
                if(!t||model!==demo||page!==1)return false;
                action(t.key);
                held={t,next:Date.now()+520,expires:Date.now()+3000};
                return true;
            }
            if(phase===3||(held&&!inside(held.t,x,y)))held=null;
        });

        function animate(side,target,now){
            let m=motion[side];
            if(!m)return (motion[side]={shown:target.slice(),to:target.slice(),end:0}).shown;
            if(target.some((x,i)=>x!==m.to[i])){
                m.from=m.shown.slice();m.to=target.slice();
                m.duration=m.from.some((x,i)=>Math.abs(x-target[i])>1)?850:450;
                m.end=now+m.duration;
            }
            const u=Math.max(0,Math.min(1,1-(m.end-now)/(m.duration||1)));
            m.shown=u===1?m.to.slice():m.from.map((x,i)=>x+(m.to[i]-x)*u*u*(3-2*u));
            return m.shown;
        }

        function transferAction(id){
            if(!transferAvailable())return;
            if(id==='transfer-open'){
                if(transferOpen||capabilitiesOpen)return;
                if(manual.isOpen())manual.close();
                liveSession.close();
                if(probe.snapshot().state==='reading')probe.clear();
                serviceOpen=false;
                transferOpen=true;
                transfer.open();
            }else if(!transferOpen)return;
            else if(id==='transfer-back'){
                closeTransfer();
                serviceOpen=true;
            }else{
                const view=transfer.view();
                if(view.busy)return;
                if(transferConfirm){
                    const confirm=transferConfirm;
                    if(id==='transfer-cancel')transferConfirm=null;
                    else if(id==='transfer-confirm-'+confirm){
                        transferConfirm=null;
                        if(confirm==='save'&&view.canSave)transfer.save();
                        if(confirm==='restore'&&view.canRestore)transfer.restore();
                    }else return;
                }else if(id==='transfer-check')transfer.check();
                else if(id==='transfer-save'&&view.canSave){
                    if(view.backup)transferConfirm='save';
                    else transfer.save();
                }else if(id==='transfer-restore'&&view.canRestore)transferConfirm='restore';
                else return;
            }
            revision++;dirty=true;
            if(loop)loop.kick();
        }

        function action(id){
            if(!/^step-/.test(id))held=null;
            focus=-1;
            if(!shown||!ui.isVisible('MAIN'))return;

            if(/^transfer-/.test(id))return transferAction(id);
            if(transferOpen){
                if(!/^(page-[0-3]|toggle)$/.test(id))return;
                closeTransfer();
            }
            if(/^cap-/.test(id)){
                if(model!==bmw||panic||(ui.hasFocus&&!ui.hasFocus('MAIN')))return;
                if(id==='cap-open'&&!capabilitiesOpen){
                    capabilitiesOpen=true;
                    capabilitiesTab=0;
                }else if(!capabilitiesOpen)return;
                else if(id==='cap-back'||id==='cap-close')closeCapabilities();
                else if(id==='cap-start'&&!capabilities.running()){
                    capabilitiesTab=0;
                    capabilities.start(manual.evidence());
                }else if(/^cap-[0-4]$/.test(id)&&capabilities.view().state==='ready'){
                    capabilitiesTab=Number(id.slice(-1));
                }else return;
                revision++;dirty=true;
                if(loop)loop.kick();
                return;
            }
            if(capabilitiesOpen){
                if(id==='read')return;
                closeCapabilities();
            }

            // Service sub-screen navigation
            if(id==='service-open'){
                if(manual.isOpen())manual.close();
                liveSession.close();
                serviceOpen=true;diagOpen=false;
                revision++;dirty=true;if(loop)loop.kick();return;
            }
            if(id==='service-back'){
                serviceOpen=false;diagOpen=false;
                page=3;revision++;
                syncPage();dirty=true;if(loop)loop.kick();return;
            }
            if(id==='diag-open'){
                if(manual.isOpen())manual.close();
                liveSession.close();
                serviceOpen=false;diagOpen=true;
                bmw.act('page-3');
                revision++;dirty=true;if(loop)loop.kick();return;
            }
            if(id==='input-test'){
                liveSession.close();
                if(manual.isOpen())manual.close();
                serviceOpen=false;diagOpen=false;
                bmw.act('page-1');
                revision++;focus=-1;manual.select('input-test');
                dirty=true;if(loop)loop.kick();return;
            }

            // Page switches (top tabs or hardware buttons)
            if(/^page-[0-3]$/.test(id)){
                if(manual.isOpen()&&manual.view().testing)manual.close();
                leaveOverlays();
                page=Number(id.slice(5));
                model.act(id);
                revision++;
                syncPage();
                dirty=true;if(loop)loop.kick();return;
            }

            // Tap on seat in Climate -> jump to Кресла for that side
            if(/^seat-[01]$/.test(id)){
                leaveOverlays();
                liveSession.close();
                page=1;
                manual.select('owner-'+id.slice(-1));
                revision++;
                syncPage();
                dirty=true;if(loop)loop.kick();return;
            }

            // Climate tab actions (front + rear)
            if(page===0&&model===bmw&&(/^(temp-[0134]|rear-[67])-[0-3]$/.test(id))){
                const ch=Number(id[5]), lvl=Number(id[7]);
                if(!liveSession.isOpen())liveSession.open(0);
                liveSession.request(ch,lvl);
                revision++;dirty=true;if(loop)loop.kick();return;
            }

            // Massage tab actions (intensity + 8 BMW programs)
            if(page===2&&model===bmw&&(/^pick-[01]-[1-8]$|^massage-[01]-[0-3]$/.test(id))){
                if(!liveSession.isOpen())liveSession.open(2);
                const parts=id.split('-'), kind=parts[0], side=Number(parts[1]), n=Number(parts[2]);
                const ch=3*side+2;
                if(kind==='pick'){
                    liveSession.select(side,n);
                    const row=monitor.snapshot().rows[ch];
                    const d=row&&row.data;
                    const curLvl=d&&d.active===true?(d.intensity||1):(d&&d.reportedStrength?d.reportedStrength:0);
                    if(curLvl>0)liveSession.request(ch,curLvl);
                }else{
                    liveSession.request(ch,n);
                }
                revision++;dirty=true;if(loop)loop.kick();return;
            }

            // Seats (Tab 1), Memory (Tab 3), and Input-Test actions
            if(id==='manual-back'){
                manual.close();
                if(page===3){bmw.act('page-3');serviceOpen=true;}
                revision++;dirty=true;if(loop)loop.kick();return;
            }
            if(/^(axis|owner|preset)-/.test(id)){
                if(model!==bmw)return;
                if(page===1||page===3||(manual.view()&&manual.view().testing)){
                    revision++;focus=-1;manual.select(id);
                    dirty=true;if(loop)loop.kick();
                }
                return;
            }

            if(id==='seat-status'){
                if(model!==bmw||page!==1||!wantManual||panic||serviceOpen||diagOpen||
                    (manual.isOpen()&&!manual.view().retry))return;
                probe.start(false);
                dirty=true;if(loop)loop.kick();return;
            }
            if(id==='probe'){
                probe.start(true);
                dirty=true;if(loop)loop.kick();return;
            }
            if(id==='read'){
                if(model===bmw){
                    monitor.restart();
                    if(page===0||page===2){liveSession.close();liveSession.open(page);}
                }else{demo.act('read');demo.act('ready');}
                dirty=true;if(loop)loop.kick();return;
            }
            if(id==='toggle'||id==='demo'){
                leaveOverlays();
                liveSession.close();
                if(manual.isOpen())manual.close();
                model=id==='demo'||model===bmw?demo:bmw;
                model.act('page-'+page);
                if(model===bmw)syncPage();
                revision++;dirty=true;if(loop)loop.kick();return;
            }
            if(diagOpen&&/^(tab-[012]|details)$/.test(id)){
                bmw.act(id);
                dirty=true;if(loop)loop.kick();return;
            }
            if(model===demo){
                demo.act(id);
                dirty=true;if(loop)loop.kick();
            }
        }

        ctx.onTab(i=>{if(i>=0&&i<cockpit.TABS.length)action('page-'+i);});
        ['BTN_SEATS','BTN_ADJUST','BTN_MASSAGE','BTN_DIAG'].forEach((key,i)=>{
            ui.onClick(key,()=>action('page-'+i));
            ctx.hideButton(key);
        });
        ui.onClick('BTN_MODE',()=>action('toggle'));
        ui.onClick('BTN_RECHECK',()=>action('read'));
        ui.onClick('BTN_CYCLE',()=>{
            if(fallback.length)focus=(focus+1)%fallback.length;
            dirty=true;
            if(loop)loop.kick();
        });
        ui.onClick('BTN_APPLY',()=>{
            const t=fallback[focus];
            if(t)t.run();
        });
        ctx.hideButton('BTN_CYCLE');
        ctx.hideButton('BTN_APPLY');

        ui.onVisible((name,on)=>{
            if(name!=='MAIN')return;
            if(shown!==!!on)opening.reset(!!on);
            shown=!!on;
            monitor.show(shown);
            if(!shown){
                leaveOverlays();liveSession.close();manual.close();probe.clear();
                flash=null;held=null;focus=-1;steps=[];fallback=[];model=bmw;page=0;wantManual=false;wantPresets=false;bmw.act('page-0');
            }else{
                syncPage();
            }
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        ctx.onLayout(()=>{closeTransfer();manual.brake();dirty=true;});

        loop=ctx.loop('MAIN',8,()=>{
            const time=Date.now(), live=model===bmw;
            if(transferOpen&&!transferAvailable())closeTransfer();
            if(held&&time>held.expires)held=null;
            if(held&&time>=held.next){demo.act(held.t.key);held.next=time+250;dirty=true;}
            const snap=live?monitor.snapshot():null;
            if(snap){
                snap.comfort=probe.snapshot();
                if(page===1&&shown&&wantManual&&!panic&&!serviceOpen&&!diagOpen&&!transferOpen&&!capabilitiesOpen&&
                    manual.refreshStatus(snap.comfort)){
                    snap.comfort=probe.snapshot();
                    dirty=true;
                }
                snap.manual=manual.view();
            }
            const inputTest=!!(snap&&snap.manual&&snap.manual.testing);
            const useCockpit=live&&!transferOpen&&!capabilitiesOpen&&!diagOpen&&!inputTest;
            const openingFrame=opening.active();
            const opacity=opening.next(shown&&useCockpit&&!panic&&!serviceOpen&&page===0&&
                (!ui.hasFocus||ui.hasFocus('MAIN')));
            const animating=useCockpit&&!serviceOpen&&cockpit.hasActiveAnimation(page,snap);
            const moving=!live&&page===1&&motion.some(m=>m.end>=last);
            if(flash&&(flash.revision!==revision||parking.time()>=flash.until)){flash=null;dirty=true;}
            const delay=animating&&ctx.display.active('MAIN')?48:
                animating||liveSession.isOpen()||manual.isOpen()||held||moving||(!live&&(page===0||page===2))?120:600;
            if(!openingFrame&&!dirty&&time>=last&&time-last<delay)return;
            last=time;dirty=false;

            const r=ctx.canvas(1600,520);
            const screen=revision, owner=model, current=page, controlPage=manual.isOpen();
            const state=(live&&(page===0||page===2))?liveSession.view(snap):null;

            if(useCockpit){
                cockpitRender.prepare(ctx.display);
                r.clear('#02040a');
                const phase=(time%2400)/2400;
                // Upload the seats under the opaque first visible frame. Nothing
                // under the opening graphic is a climate control until it clears.
                const waiting=opacity===1&&!(r.place&&ctx.display.gpu.onScreen);
                const result=waiting?null:cockpit.render(r,page,snap,state,{phase:phase,serviceOpen:serviceOpen});
                const hits=opacity?[]:result.hits;
                for(let i=0;i<hits.length;i++){
                    const h=hits[i];
                    r.target(h.x,h.y,h.w,h.h,()=>{
                        if(screen!==revision||model!==owner||current!==page||controlPage!==manual.isOpen())return;
                        if(/^(hold|locked|check)-(plus|minus)$/.test(h.id))return manual.hint(h.id);
                        if(/^hold-/.test(h.id))return;
                        action(h.id);
                    },h.id);
                }
                if(r.chrome)r.chrome.tabs={tabs:cockpit.TABS,sel:page,badges:[{text:'BMW G32',color:'#76dfde'}]};
            }else{
                r.clear('#080f19');
                const cv=surface(r,time);
                const result=transferOpen?transferScreen.draw(cv,transfer.view(),transferConfirm):
                    capabilitiesOpen?require('./capability-screen').draw(cv,capabilities.view(),capabilitiesTab):
                    model.render(cv,snap,(s,p)=>animate(s,p,time),state);
                for(let i=0;i<result.hits.length;i++){
                    const h=result.hits[i];
                    cv.target(h,()=>{
                        if(screen!==revision||model!==owner||current!==page||controlPage!==manual.isOpen())return;
                        if(/^(hold|locked|check)-(plus|minus)$/.test(h.id))return manual.hint(h.id);
                        if(/^hold-/.test(h.id))return;
                        action(h.id);
                    });
                }
                frame(r,ctx.theme(),cockpit.TABS,page,[{text:transferOpen?'Копия настроек':inputTest?'Тест касаний':diagOpen?'Сигналы BMW':live?'BMW G32':'Демо',color:live?'#76dfde':'#ffc680'}]);
            }

            manual.bind(r.targets);
            if(flash){
                const t=r.targets.find(b=>b.key===flash.key);
                if(t)r.strokeRoundRect(t.x+1,t.y+1,t.w-2,t.h-2,6,2,'#9bdeff');
            }
            steps=r.targets.filter(t=>/^step-/.test(t.key));
            fallback=r.own?[]:r.targets.filter(t=>!/^picture-|^toggle$|^read$|^hold-/.test(t.key));
            const chosen=fallback[focus];
            if(chosen)r.strokeRoundRect(chosen.x,chosen.y,chosen.w,chosen.h,8,3,'#60d7ff');
            return opacity?opening.present(r,opacity):ui.image('MAIN_GFX',r);
        });

        if(shown)syncPage();
    }
});
