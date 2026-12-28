'use strict';
const mgu=require('./kit/mgu');
const cockpit=require('./cockpit');
const screen=require('./screen');
const live=require('./live');
const studio=require('./studio');
const maps=require('./service');

mgu.run({
    completeConfigState: true,
    localStatusOnly: true,
    localSdkNotices: true,
    async start(ctx){
        const ui=ctx.ui;
        // Match native full-screen tabs and rotary focus on this display only.
        ctx.display.theme=()=>Object.assign({},ctx.theme(),{
            sel:cockpit.blue,accent:cockpit.ice,text:cockpit.ink,dim:cockpit.muted
        });
        let detail=null, page=0, shown=ui.isVisible('MAIN'), panic=false, link=false;
        let loop, dirty=true, last=0, revision=0, drag=null, touches=[], buttons=[], focus=-1;
        function now(){const t=process.hrtime();return t[0]*1000+Math.floor(t[1]/1e6);}
        function active(){return shown && ui.isVisible('MAIN') && (!ui.hasFocus||ui.hasFocus('MAIN'));}
        function canEdit(){return active()&&link&&!panic&&page===0;}
        function redraw(){dirty=true;if(loop&&shown)loop.kick();}
        const service=maps.create(status=>{car.observe(status);redraw();});
        const edit=studio.create(ctx.settings);
        const car=live.create(service,ctx.settings,canEdit,redraw,edit.data.hud);
        function sync(){
            const wanted=active()&&page===0&&!panic;
            if(wanted===link)return;
            link=wanted;
            car.reset();
            if(!link){service.close();return;}
            service.open();
        }
        function invalidate(){
            revision++;touches=[];buttons=[];drag=null;focus=-1;
            redraw();
        }
        function action(id){
            if(!active())return;
            if(/^tab-[0-3]$/.test(id)){
                detail=null;page=+id.slice(-1);
                edit.reset();car.reset();sync();
            }else if(id==='back'){
                detail=null;
            }else if(id==='engine'&&page===0){
                detail='engine';
            }else if(id==='compare'&&page===3){
                detail='compare';
            }else if(!page){
                if(!link||panic)return;
                car.action(id);
            }else if(/^(cluster|hud)-mode-[0-2]$/.test(id)){
                edit.choose(id.split('-')[0],id.slice(-6));
            }else if(page===2||page===3){
                detail=null;
                edit.choose(page===2?'cluster':'hud',id);
            }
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
            if(!dirty&&t>=last&&t-last<1400)return;
            dirty=false;last=t;
            const r=ctx.canvas(1600,520);
            const rev=revision;
            touches=screen.draw(r,page,car,edit,id=>{if(rev===revision)action(id);},detail);
            buttons=r.own?[]:r.targets;
            const b=buttons[focus];
            if(b)r.strokeRoundRect(b.x,b.y,b.w,b.h,2,3,cockpit.ice);
            const state=service.read();
            const badges=[{
                text:page?'Предпросмотр':panic?'Стоп':state.checking?'Сверка HUD':state.ready?'Служба на связи':'Нет связи',
                color:page?cockpit.gold:!panic&&state.ready?cockpit.green:cockpit.amber
            }];
            if(!page&&state.ready&&!panic)badges.push({
                text:state.patchReady?'Канал настроек активен':'Нет канала настроек',
                color:state.patchReady?cockpit.green:cockpit.amber
            });
            cockpit.header(r,screen.menu,page,badges);
            return ui.image('MAIN_GFX',r);
        });
    }
});
