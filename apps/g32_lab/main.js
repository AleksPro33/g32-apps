'use strict';
const mgu=require('./kit/mgu');
const {frame}=require('./kit/gauges');
const {Experiment,now}=require('./experiment');
const journal=require('./journal'), catalog=require('./catalog'), receiver=require('./receiver');
const view=require('./screen');
const recorder=require('./recorder');
mgu.run({
    localStatusOnly: true,
    localSdkNotices: true,
    waitForActive: true,
    background(bg){
        const trips=recorder.create(bg);
        // Keep a single recorder even if the transfer service cannot start.
        try{trips.sync=require('./sync').create(bg);}
        catch(e){if(bg.log)bg.log.warn('G32 Lab: выгрузка недоступна');}
        return trips;
    },
    async start(ctx) {
        const ui=ctx.ui, history=journal.open(ctx.dataDir);
        const trips=ctx.background||recorder.create(ctx);
        const s={page:3, pair:'front', session:null, history, selected:0, step:-1, detail:null,
            trips,transfer:require('./sync-screen').create(trips.sync),sub:0,map:0,eventPage:0,duration:48,
            cat:null, group:0, offset:0, result:null, panic:false, check:false};
        let shown=ui.isVisible('MAIN'),dirty=true,revision=0,loop,last=-1000,poll=0,saveAt=0;
        let focus=-1,targets=[],catJob=0;
        function redraw(){dirty=true;if(loop&&shown)loop.kick();}
        function refresh(){revision++;focus=-1;targets=[];redraw();}
        s.suite=require('./suite').create(redraw);
        trips.ready.then(refresh);
        s.manualClosing=false;
        const usable=()=>shown&&ui.isVisible('MAIN')&&(!ui.hasFocus||ui.hasFocus('MAIN'))&&!s.panic;
        s.condition=require('./health-screen').create(ctx,trips,()=>s.page===5&&usable(),refresh);
        s.lights=require('./button-light').create(ctx.signals,()=>s.page===6&&usable(),refresh,redraw);
        const connection=receiver.create(ctx.signals,(i,v,kind)=>{
            if(s.session&&usable())s.session.accept(i,v,kind,now());
        },(i,code)=>{
            if(s.session&&usable())s.session.status(i,code,now());
        });
        s.info=connection.info;
        function checkpoint(){
            const e=s.session;
            if(!e.rec.trace.length)return;
            history.save(e.snapshot('interrupted'));
            saveAt=e.time;
        }
        function finish(reason) {
            if(!s.session)return;
            const e=s.session;
            e.advance(now());
            e.close(reason);
            s.session=null;
            s.manualClosing=true;
            connection.stop().then(()=>{s.manualClosing=false;refresh();});
            if(e.rec.trace.length)history.save(e.rec);
            s.selected=0;s.step=-1;s.result=e.rec;s.check=false;
            refresh();
        }
        function loadCatalog(){
            if(s.loading)return;
            const ticket=++catJob;
            s.loading=true;s.detail=null;
            catalog.load(ctx.signals,cat=>{
                if(ticket!==catJob)return;
                s.loading=false;s.cat=cat;s.group=0;s.offset=0;
                s.groups=view.groups.map(g=>cat.rows.filter(r=>r.group===g));
                const first=s.groups.findIndex(rows=>rows.length>0);
                if(first>=0)s.group=first;
                refresh();
            });
        }
        function page(index){
            if(index<0||index>=view.menu.length||!usable())return;
            s.transfer.close();
            if(index!==0 && s.session)finish('stopped');
            s.condition.cancel();
            if(index===4)s.suite.start();else s.suite.stop();
            if(s.page===6&&index!==6)s.lights.stop();
            s.page=index;s.detail=null;s.step=-1;
            if(index===6)s.lights.start();
            if(index===1&&!s.cat)loadCatalog();
            refresh();
        }
        function act(key){
            if(!usable())return;
            const e=s.session,t=now();
            if(e){e.advance(t);if(e.closed)return finish();}
            if(s.page===0){
                if(key==='trips'){s.sub=0;return page(3);}
                if((key==='start'||key==='again')&&!e&&!trips.busy()&&!s.manualClosing){
                    s.result=null;s.check=false;s.channel=null;s.readAfter=0;
                    s.session=new Experiment(s.pair,t);
                    s.session.rec.id=history.next();
                    poll=t;saveAt=0;
                    const current=s.session;
                    trips.settled().then(()=>{if(current===s.session&&usable())connection.start();});
                } else if(e&&/^channel[0-3]$/.test(key))s.channel=Number(key.slice(-1));
                else if(e&&key==='back')s.channel=null;
                else if(e&&(key==='read'||key==='reconnect')&&e.time>=s.readAfter){
                    s.readAfter=e.time+3000;poll=t;
                    if(key==='reconnect'&&!e.current){
                        e.rows.forEach((v,i)=>e.invalidate(i,'waiting'));
                        connection.stop().then(()=>{if(s.session===e&&usable())connection.start();});
                    }else connection.read();
                }
                else if(key==='stop')return finish('stopped');
                else if(key==='reset'&&!e)s.result=null;
                else if(key==='summary'&&!e)return page(2);
                else if(!e&&(key==='front'||key==='rear'))s.pair=key;
                else if(e&&key==='mark'&&e.mark()){
                    s.check=false;connection.read();
                } else if(e&&key==='retry'){
                    e.restart();s.check=false;
                } else if(e&&key==='review'&&e.canConfirm()){
                    s.check=true;s.checkAt=e.time;poll=t;connection.read();
                } else if(e&&s.check&&e.time-s.checkAt>=3000&&/^choose[0-3x]$/.test(key)){
                    if(e.confirm(key==='choosex'?null:Number(key.slice(-1)),s.checkAt)){
                        s.check=false;
                        if(e.closed)return finish();
                        checkpoint();
                    }
                }
            }else if(s.page===1){
                if(key==='refresh')loadCatalog();
                else if(key==='observe'&&s.detail&&s.detail.allowed){
                    const i=recorder.channels.findIndex(q=>q.iface===s.detail.iface&&q.field===s.detail.name);
                    if(i>=0){s.map=i;s.sub=2;return page(3);}
                }
                else if(key==='back')s.detail=null;
                else if(/^group[0-5]$/.test(key)){s.group=Number(key.slice(-1));s.offset=0;s.detail=null;}
                else if(s.groups){
                    const rows=s.groups[s.group];
                    if(/^row[0-4]$/.test(key))s.detail=rows[s.offset+Number(key.slice(-1))]||null;
                    if(/^move-?\d+$/.test(key))s.offset=Math.max(0,Math.min(5*Math.floor(Math.max(0,rows.length-1)/5),s.offset+Number(key.slice(4))));
                }
            }else if(s.page===6){
                s.lights.act(key);
            }else if(s.page===5){
                if(key==='record'){s.sub=0;return page(3);}
                s.condition.act(key);
            }else if(s.page===4){
                if(key==='health')return page(5);
                if(key==='trips'){s.sub=0;return page(3);}
                s.suite.act(key);
            }else if(s.page===3){
                if(s.transfer.active()){
                    s.transfer.act(key);
                    return refresh();
                }
                if(s.sub===0&&key==='sync')s.transfer.open();
                if(key==='rejoin')trips.retry();
                if(key==='speed'){s.map=0;s.sub=2;}
                if(key==='knob'){s.map=recorder.channels.findIndex(q=>q.key==='knob');s.sub=2;}
                if(key==='record')s.sub=0;
                if(key==='map')s.sub=2;
                if(key==='openCatalog'){loadCatalog();return page(1);}
                if(key==='heat'&&!trips.busy()){
                    s.pair=/RR$|PSR$/.test(recorder.channels[s.map].key)?'rear':'front';
                    s.result=null;
                    return page(0);
                }
                if(/^sub[0-3]$/.test(key)){s.sub=Number(key.slice(-1));s.eventPage=0;}
                if(['mode24','mode48','mode-1'].includes(key))s.duration=Number(key.slice(4));
                if(key==='enable'&&!s.manualClosing&&!s.session)trips.enable(s.duration);
                if(s.sub===0&&(key==='automatic'||key==='external')){
                    s.condition.cancel();
                    trips.configure(key);
                }
                if(key==='disable')trips.off();
                if(key==='before'||key==='after')s.map=Math.max(0,Math.min(recorder.channels.length-1,s.map+(key==='before'?-1:1)));
                if(key==='recent'||key==='past')s.eventPage=Math.max(0,s.eventPage+(key==='recent'?-1:1));
            }else{
                const items=history.list(), item=items[s.selected];
                if(/^item\d+$/.test(key)&&items[Number(key.slice(4))]){s.selected=Number(key.slice(4));s.step=-1;}
                if(key==='older'||key==='newer'){
                    s.selected=Math.max(0,Math.min(items.length-1,(Math.floor(s.selected/4)+(key==='older'?1:-1))*4));
                    s.step=-1;
                }
                if(key==='trace')s.step=-2;
                if(key==='details'&&item&&item.steps.length)s.step=0;
                if(key==='totals')s.step=-1;
                if(key==='prev'||key==='next')s.step=Math.max(0,Math.min(item.steps.length-1,s.step+(key==='next'?1:-1)));
                if(key==='new'){s.result=null;return page(0);}
            }
            refresh();
        }
        function suspend(reason){
            s.transfer.close();
            s.lights.stop();
            s.condition.cancel();
            s.suite.stop();
            finish(reason);
            if(s.loading){++catJob;s.loading=false;}
            revision++;targets=[];focus=-1;dirty=true;
        }
        ctx.onTab(page);
        ['BTN_FIND','BTN_CATALOG','BTN_RECORDS','BTN_TRIPS','BTN_SUITE','BTN_HEALTH','BTN_LIGHTS'].forEach((id,i)=>{
            ui.onClick(id,()=>page(i));ctx.hideButton(id);
        });
        ui.onClick('BTN_CYCLE',()=>{if(targets.length)focus=(focus+1)%targets.length;redraw();});
        ui.onClick('BTN_APPLY',()=>{const hit=targets[focus];if(hit)hit.run();});
        ctx.hideButton('BTN_CYCLE');ctx.hideButton('BTN_APPLY');
        ui.onVisible((id,on)=>{
            if(id!=='MAIN')return;
            shown=!!on;
            if(!shown)suspend('hidden');
            else {if(s.page===4&&usable())s.suite.start();if(!s.cat&&s.page===1&&!s.panic)loadCatalog();refresh();}
        });
        if(ui.onFocus)ui.onFocus((id,on)=>{
            if(id!=='MAIN')return;
            if(!on)suspend('hidden');
            else {if(s.page===4&&usable())s.suite.start();if(!s.cat&&s.page===1&&!s.panic)loadCatalog();refresh();}
        });
        if(ctx.onPanic)ctx.onPanic(on=>{s.panic=!!on;if(on)suspend('panic');else if(s.page===4&&usable())s.suite.start();refresh();});
        ctx.onLayout(refresh);
        loop=ctx.loop('MAIN',5,()=>{
            if(!shown)return;
            if(s.page===5)s.condition.tick();
            if(s.page===6&&usable())s.lights.start();
            const t=now();
            if(s.session){
                const e=s.session;
                e.advance(t);
                if(!usable())finish('hidden');
                else if(e.closed)finish();
                else{
                    if(t-poll>=3000){poll=t;connection.read();}
                    if(e.time-saveAt>=15000&&e.rec.trace.length)checkpoint();
                }
            }
            if(!dirty&&t-last<(s.session?240:s.page===3||s.page===5?750:2500))return;
            dirty=false;last=t;
            if(s.page===4&&usable())s.suite.poll();
            const cv=ctx.canvas(1600,520);
            const epoch=revision;
            view.draw(cv,s,key=>{if(epoch===revision)act(key);});
            targets=cv.own?[]:cv.targets;
            if(focus>=targets.length)focus=-1;
            if(focus>=0){const q=targets[focus];cv.strokeRoundRect(q.x,q.y,q.w,q.h,10,3,'#e1fbff');}
            frame(cv,ctx.theme(),view.menu,s.page,[{text:'G32 Lab  0.8.13',color:'#60dfd4'},
                {text:s.session?'Проверка':trips.running()?'Запись включена':'Только чтение',
                    reserveText:'Запись включена',color:s.session||trips.running()?'#ff9679':'#a2bbcf'}]);
            return ui.image('MAIN_GFX',cv);
        });
    }
});
