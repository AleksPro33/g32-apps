'use strict';
const mgu=require('./kit/mgu');
const {frame}=require('./kit/gauges');
const {create}=require('./monitor');
const parking=require('./parking');
const comfort=require('./comfort-probe');
const {createReview,surface,menu}=require('./interface');
const transferScreen=require('./transfer-screen');

mgu.run({
    async start(ctx){
        const ui=ctx.ui, monitor=create(ctx.signals,parking.time,ui.isVisible('MAIN'));
        const backs=require('./rear-backrest').create(ctx.signals,parking.time);
        const storage={
            getItem:()=>ctx.settings.get('localDemoM1'),
            setItem:(key,value)=>ctx.settings.set('localDemoM1',value)
        };
        // Isolated UI state. No synthetic sample can enter the signal monitor.
        const bmw=createReview(), demo=createReview(Date.now,storage);
        let model=bmw, page=0, dirty=true, last=0, loop;
        let shown=ui.isVisible('MAIN');
        let wantManual=false;
        const probe=comfort.create(()=>{
            if(model===bmw&&page===1&&wantManual&&!manual.isOpen()&&!transferOpen&&!capabilitiesOpen&&
                shown&&!panic&&ui.isVisible('MAIN')&&probe.snapshot().state==='snapshot'){
                revision++;focus=-1;manual.select('manual');
            }
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        const manual=require('./drive-screen').create(ctx,probe,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        let climate=false, overview=false, panic=!ctx.onPanic, revision=0;
        let capabilitiesOpen=false, capabilitiesTab=0;
        let transferOpen=false, transferConfirm=null;
        const transferAvailable=()=>model===bmw&&page===1&&shown&&!panic&&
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
            (p===4?page===0&&overview:page===p&&((p===0&&climate)||p===2)),()=>{dirty=true;if(loop&&shown)loop.kick();});
        function ensureManual(){
            if(model!==bmw||page!==1||!shown||panic)return;
            wantManual=true;
            if(probe.snapshot().state==='snapshot'){
                if(!manual.isOpen()){revision++;focus=-1;manual.select('manual');}
            }else probe.start(false);
        }
        function climatePage(on) {
            revision++;
            backs.close();
            overview=false;
            liveSession.close();
            monitor.resetCheck(false);
            climate=on;
            if(on&&model===bmw&&page===0)liveSession.open(0);
            dirty=true;
        }
        if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;if(on){closeTransfer();closeCapabilities();climatePage(false);}});
        if(ui.onFocus)ui.onFocus((name,on)=>{if(name==='MAIN'&&!on){closeTransfer();closeCapabilities();climatePage(false);}});
        const motion=[];
        let held=null, steps=[], fallback=[], focus=-1;
        const inside=(t,x,y)=>x>=t.x&&y>=t.y&&x<t.x+t.w&&y<t.y+t.h;
        ctx.onTouch((phase,x,y)=>{
            if(manual.isOpen())return manual.touch(phase,x,y);
            if(phase===1){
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
                if(transferOpen||manual.isOpen()||capabilitiesOpen||climate||overview||liveSession.isOpen())return;
                if(probe.snapshot().state==='reading')probe.clear();
                transferOpen=true;
                transfer.open();
            }else if(!transferOpen)return;
            else if(id==='transfer-back')closeTransfer();
            else {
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
                if(model!==bmw||page!==3||panic||(ui.hasFocus&&!ui.hasFocus('MAIN')))return;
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
            if(id==='all-seats' && model===bmw && page===0 && !climate){
                climatePage(false);
                overview=true;
                backs.start();
                liveSession.open(4);
                if(loop)loop.kick();
                return;
            }
            if(overview){
                if(id==='rear-arm'||/^rear-[67]-[0-3]$/.test(id)){
                    if(id==='rear-arm'){
                        if(liveSession.isOpen())liveSession.close();else liveSession.open(4);
                    }else liveSession.request(Number(id[5]),Number(id[7]));
                    revision++;dirty=true;if(loop)loop.kick();return;
                }
                liveSession.close();
                if(id==='all-back')id='page-0';
                if(id!=='read'){overview=false;backs.close();revision++;}
                else backs.start();
            }
            if(/^live-switch$|^pick-[01]-[1-8]$|^massage-[01]-[0-3]$/.test(id)){
                if(model!==bmw||!(page===2||climate))return;
                if(id==='live-switch'){
                    if(liveSession.isOpen())liveSession.close();
                    else liveSession.open(page);
                }else if(page===2){
                    const [kind,side,n]=id.split('-');
                    if(kind==='pick')liveSession.select(+side,+n);
                    else liveSession.request(3*Number(side)+2,+n);
                }
                revision++;dirty=true;if(loop)loop.kick();
                return;
            }
            if(/^climate(-[0134])?$/.test(id)&&page===0){
                climatePage(true);
                if(loop)loop.kick();
                return;
            }
            if(climate && (id==='compare'||/^temp-[0134]-[0-3]$/.test(id))){
                if(id==='compare'){
                    if(model===bmw&&!liveSession.isOpen()){
                        if(monitor.snapshot().checking)monitor.finishCheck();
                        else monitor.resetCheck(true);
                    }
                }else if(model===demo)demo.act(id);
                else {liveSession.request(Number(id[5]),Number(id[7]));revision++;}
                dirty=true;
                if(loop)loop.kick();
                return;
            }
            if(page===2&&liveSession.isOpen()){liveSession.close();revision++;}
            if(climate && !['toggle','demo','read'].includes(id))climatePage(false);
            if(id==='climate-back')id='page-0';
            if(id==='manual'||id==='input-test'||id==='manual-back'||/^(axis|owner|preset)-/.test(id)){
                if(model!==bmw||page!==1)return;
                if(id==='manual-back')wantManual=false;
                else if(id==='manual')wantManual=true;
                revision++;focus=-1;manual.select(id);
                dirty=true;
                if(loop)loop.kick();
                return;
            }
            if(manual.isOpen())manual.close();
            if(id==='probe'){
                if(model!==bmw||page!==1)return;
                probe.start(true);
            }else if(id==='drive-codes'){
                if(model!==bmw||page!==1)return;
                page=3;bmw.act('page-3');bmw.act('tab-2');
            }else if(id==='toggle'||id==='demo'){
                model=id==='demo'||model===bmw?demo:bmw;
                model.act('page-'+page);
                if(climate)climatePage(true);
            }else if(id==='read'){
                if(climate)climatePage(true);
                if(model===bmw)monitor.restart();
                else {demo.act('read');demo.act('ready');}
            }else{
                if(model===bmw&&!/^(page-[0-3]|tab-[012]|details|seat-[01]|picture-[01])$/.test(id))return;
                if(id.indexOf('page-')===0)page=Number(id.slice(5));
                if(/^(picture|seat)-/.test(id)){
                    page=1;
                    if(model===bmw){
                        manual.select('owner-'+id.slice(-1));
                        demo.act(id);
                    }
                }
                model.act(id);
                if(model===bmw&&page===1)ensureManual();
                else if(model===bmw&&page===2)liveSession.open(2);
            }
            if(model!==bmw||(page!==1&&probe.snapshot().state==='reading'))probe.clear();
            dirty=true;
            if(loop)loop.kick();
        }
        ctx.onTab(i=>{if(i>=0&&i<menu.length)action('page-'+i);});
        ['BTN_SEATS','BTN_ADJUST','BTN_MASSAGE','BTN_DIAG'].forEach((key,i)=>{
            ui.onClick(key,()=>action('page-'+i));
            ctx.hideButton(key);
        });
        ui.onClick('BTN_MODE',()=>action('toggle'));
        ui.onClick('BTN_RECHECK',()=>action('read'));
        // The standard RHMI view has no direct touch dispatch for canvas targets.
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
            shown=!!on;
            if(!shown){closeTransfer();closeCapabilities();climatePage(false);manual.close();probe.clear();}
            monitor.show(shown);
            if(!on){held=null;focus=-1;steps=[];fallback=[];model=bmw;page=0;wantManual=false;bmw.act('page-0');}
            dirty=true;
        });
        ctx.onLayout(()=>{closeTransfer();climatePage(false);manual.brake();dirty=true;});
        loop=ctx.loop('MAIN',8,()=>{
            const time=Date.now(), live=model===bmw;
            if(transferOpen&&!transferAvailable())closeTransfer();
            if(held&&time>held.expires)held=null;
            if(held&&time>=held.next){demo.act(held.t.key);held.next=time+250;dirty=true;}
            const moving=!live&&page===1&&motion.some(m=>m.end>=last);
            const delay=climate||liveSession.isOpen()||manual.isOpen()||held||moving||(!live&&(page===0||page===2))?110:600;
            if(!dirty&&time>=last&&time-last<delay)return;
            last=time;dirty=false;
            const r=ctx.canvas(1600,520);
            r.clear('#080f19');
            const cv=surface(r,time);
            const snap=live?monitor.snapshot():null;
            if(snap){snap.comfort=probe.snapshot();snap.manual=manual.view();snap.overview=overview;
                if(overview){snap.heating=liveSession.view(snap);snap.backs=backs.view();}}
            const screen=revision;
            const state=(climate||page===2)?(live?liveSession.view(snap):{}):null;
            const result=transferOpen?transferScreen.draw(cv,transfer.view(),transferConfirm):
                capabilitiesOpen?require('./capability-screen').draw(cv,capabilities.view(),capabilitiesTab):
                model.render(cv,snap,(s,p)=>animate(s,p,time),state);
            const owner=model, current=page;
            const controlPage=manual.isOpen();
            for(const h of result.hits)cv.target(h,()=>{
                if(screen!==revision||model!==owner||current!==page||controlPage!==manual.isOpen())return;
                // A controller click or a synthetic tap can only explain the gesture.
                if(/^(hold|locked|check)-(plus|minus)$/.test(h.id))return manual.hint(h.id);
                if(/^hold-/.test(h.id))return;
                action(h.id);
            });
            manual.bind(r.targets);
            steps=r.targets.filter(t=>/^step-/.test(t.key));
            fallback=r.own?[]:r.targets.filter(t=>!/^picture-|^toggle$|^read$|^hold-/.test(t.key));
            const chosen=fallback[focus];
            if(chosen)r.strokeRoundRect(chosen.x,chosen.y,chosen.w,chosen.h,8,3,'#60d7ff');
            const inputTest=snap&&snap.manual&&snap.manual.testing;
            frame(r,ctx.theme(),menu,page,[{text:transferOpen?'Копия настроек':inputTest?'Тест касаний':live?'BMW G32':'Демо',color:live?'#76dfde':'#ffc680'}]);
            return ui.image('MAIN_GFX',r);
        });
    }
});
