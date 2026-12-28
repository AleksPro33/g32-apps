'use strict';
const mgu=require('./kit/mgu');
const frame=require('./kit/gauges').frame;
const screen=require('./screen');
const live=require('./live');
const studio=require('./studio');
const maps=require('./service');

mgu.run({
    async start(ctx){
        const ui=ctx.ui;
        let page=0, shown=ui.isVisible('MAIN'), panic=false, link=false;
        let loop, dirty=true, last=0, revision=0, lastGate=false, drag=null, touches=[], buttons=[], focus=-1;
        let watch=null, speed=null, at=0, epoch=0, sample=0, nextPoll=0;
        function now(){const t=process.hrtime();return t[0]*1000+Math.floor(t[1]/1e6);}
        function active(){return shown && ui.isVisible('MAIN') && (!ui.hasFocus||ui.hasFocus('MAIN'));}
        function stopped(){
            const age=now()-at;
            return !!(active()&&!panic&&link&&watch&&watch.available&&!watch.error&&speed===0&&age>=0&&age<2500);
        }
        function redraw(){dirty=true;if(loop&&shown)loop.kick();}
        function acceptSpeed(data,started){
            const value=data&&typeof data==='object'?data.speedVehicleCentreOfGravity:null;
            const expired=speed===0&&now()-at>=2500;
            speed=Number.isInteger(value)&&value>=0&&value<65535?value:null;
            at=started;
            if(expired||!stopped())car.cancelConfirmation();
            if(expired||lastGate!==stopped())redraw();
        }
        // Timestamp a getter at issue, never at delivery. Events, later reads,
        // availability changes and leaving this page all supersede it.
        function poll(t){
            const sub=watch;
            if(!link||!sub||!sub.available||sub.error||!sub.proxy||t<nextPoll)return;
            nextPoll=t+1000;
            const id=++sample;
            try{
                sub.proxy.getValue('statusCarSpeed2',950).then(data=>{
                    if(id===sample&&watch===sub&&sub.available&&now()-t<1000)
                        acceptSpeed(data,t);
                }).catch(()=>{});
            }catch(_){ /* No fresh speed means no confirmation. */ }
        }
        const service=maps.create(status=>{car.observe(status);redraw();});
        const edit=studio.create(ctx.settings);
        const car=live.create(service,ctx.settings,stopped,redraw,edit.data.hud);
        function drop(sub){
            if(sub&&sub.shutdown)Promise.resolve().then(()=>sub.shutdown()).catch(()=>{});
        }
        function sync(){
            const wanted=active()&&page===0&&!panic;
            if(wanted===link)return;
            link=wanted;
            const token=++epoch;
            speed=null;sample++;nextPoll=0;
            drop(watch);watch=null;
            car.reset();
            if(!link){service.close();return;}
            service.open();
            ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle2','1',{
                statusCarSpeed2(data){
                    if(token!==epoch||!watch||!watch.available)return;
                    sample++;
                    acceptSpeed(data,now());
                }
            },null,{manualRead:true,fieldEvents:true,latestOnly:true,onService(state){
                if(token!==epoch||state==='online')return;
                sample++;speed=null;nextPoll=0;
                car.cancelConfirmation();redraw();
            }}).then(sub=>{
                if(epoch!==token)return drop(sub);
                watch=sub;poll(now());redraw();
            }).catch(()=>{if(epoch===token){watch=null;redraw();}});
        }
        function invalidate(){
            revision++;touches=[];buttons=[];drag=null;focus=-1;
            redraw();
        }
        function action(id){
            if(!active())return;
            if(/^tab-[0-3]$/.test(id)){
                page=+id.slice(-1);
                edit.reset();car.reset();sync();
            }else if(!page){
                if(!link||panic)return;
                car.action(id);
            }else if(/^(cluster|hud)-mode-[0-2]$/.test(id)){
                edit.choose(id.split('-')[0],id.slice(-6));
            }else if(page===2||page===3)edit.choose(page===2?'cluster':'hud',id);
            invalidate();
        }
        ctx.onTouch((phase,x,y)=>{
            if(page<2||!active()||!Number.isFinite(x)||!Number.isFinite(y))return false;
            if(phase===1){
                const hit=touches.find(t=>x>=t.box.x&&x<=t.box.x+t.box.w&&y>=t.box.y&&y<=t.box.y+t.box.h);
                if(!hit)return false;
                drag={hit,x,y};
                if(hit.layer)drag.original=edit.data[hit.device][hit.layer].slice();
            }
            if(!drag)return false;
            const h=drag.hit;
            if(h.layer){
                const a=edit.data[h.device][h.layer];
                const limit=v=>Math.min(100,Math.max(-100,Math.round(v)));
                if(h.box.dx>0)a[1]=limit(drag.original[1]+100*(x-drag.x)/h.box.dx);
                if(h.box.dy>0)a[2]=limit(drag.original[2]-100*(y-drag.y)/h.box.dy);
            }else{
                const b=h.b;
                edit.set(h.device,h.index,Math.round((b[0]+(x-h.left)*(b[1]-b[0])/h.w)/5)*5);
            }
            if(phase===3){edit.save(h.device);drag=null;}
            redraw();return true;
        });
        ctx.onTab(i=>action('tab-'+i));
        ['BTN_CAR','BTN_BOTH','BTN_CLUSTER','BTN_HUD'].forEach((key,i)=>{
            ui.onClick(key,()=>action('tab-'+i));ctx.hideButton(key);
        });
        ui.onClick('BTN_CYCLE',()=>{
            if(buttons.length)focus=(focus+1)%buttons.length;
            redraw();
        });
        ui.onClick('BTN_OK',()=>{if(buttons[focus])buttons[focus].run();});
        ctx.hideButton('BTN_CYCLE');ctx.hideButton('BTN_OK');
        ui.onVisible((name,on)=>{
            if(name==='MAIN'){shown=!!on;sync();invalidate();}
        });
        if(ui.onFocus)ui.onFocus(name=>{if(name==='MAIN'){sync();invalidate();}});
        if(ctx.onPanic)ctx.onPanic(on=>{panic=!!on;sync();invalidate();});
        ctx.onLayout(()=>{car.reset();invalidate();});
        sync();
        loop=ctx.loop('MAIN',8,()=>{
            sync();
            const t=now();
            poll(t);
            if(lastGate!==stopped()){lastGate=stopped();invalidate();}
            if(!dirty&&t>=last&&t-last<1400)return;
            dirty=false;last=t;
            const r=ctx.canvas(1600,520);
            const rev=revision;
            touches=screen.draw(r,page,car,edit,id=>{if(rev===revision)action(id);});
            buttons=r.own?[]:r.targets;
            const b=buttons[focus];
            if(b)r.strokeRoundRect(b.x,b.y,b.w,b.h,8,3,'#68e0ff');
            const state=service.read();
            const badges=[{
                text:page?'Предпросмотр':panic?'Стоп':state.checking?'Сверка HUD':state.ready?'Служба на связи':'Нет связи',
                color:page?'#ffc383':state.ready?'#71e0c3':'#ff9877'
            }];
            if(!page&&state.ready&&!panic)badges.push({
                text:state.patchReady?'Настройки на связи':'Настройки недоступны',
                color:state.patchReady?'#71e0c3':'#ff9877'
            });
            frame(r,ctx.theme(),screen.menu,page,badges);
            return ui.image('MAIN_GFX',r);
        });
    }
});
