'use strict';
const mgu=require('./kit/mgu');
const {frame}=require('./kit/gauges');
const {create}=require('./monitor');
const comfort=require('./comfort-probe');
const {createReview,surface,menu}=require('./interface');

mgu.run({
    async start(ctx){
        const ui=ctx.ui, monitor=create(ctx.signals,Date.now,ui.isVisible('MAIN'));
        const storage={
            getItem:()=>ctx.settings.get('localDemoM1'),
            setItem:(key,value)=>ctx.settings.set('localDemoM1',value)
        };
        // Isolated UI state. No synthetic sample can enter the signal monitor.
        const bmw=createReview(), demo=createReview(Date.now,storage);
        let model=bmw, page=0, dirty=true, last=0, loop;
        let shown=ui.isVisible('MAIN');
        const probe=comfort.create(()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });
        const manual=require('./drive-screen').create(ctx,probe,()=>{
            dirty=true;
            if(loop&&shown)loop.kick();
        });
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
        function action(id){
            if(!/^step-/.test(id))held=null;
            focus=-1;
            if(!shown||!ui.isVisible('MAIN'))return;
            if(id==='manual'||id==='manual-back'||/^(axis|owner)-/.test(id)){
                if(model!==bmw||page!==1)return;
                manual.select(id);
                dirty=true;
                if(loop)loop.kick();
                return;
            }
            if(manual.isOpen())manual.close();
            if(id==='probe'){
                if(model!==bmw||page!==1)return;
                probe.start();
            }else if(id==='drive-codes'){
                if(model!==bmw||page!==1)return;
                page=3;bmw.act('page-3');bmw.act('tab-2');
            }else if(id==='toggle'||id==='demo'){
                model=id==='demo'||model===bmw?demo:bmw;
                model.act('page-'+page);
            }else if(id==='read'){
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
            if(!shown){manual.close();probe.clear();}
            monitor.show(shown);
            if(!on){held=null;focus=-1;steps=[];fallback=[];model=bmw;page=0;bmw.act('page-0');}
            dirty=true;
        });
        ctx.onLayout(()=>{manual.brake();dirty=true;});
        loop=ctx.loop('MAIN',8,()=>{
            const time=Date.now(), live=model===bmw;
            if(held&&time>held.expires)held=null;
            if(held&&time>=held.next){demo.act(held.t.key);held.next=time+250;dirty=true;}
            const moving=!live&&page===1&&motion.some(m=>m.end>=last);
            const delay=manual.isOpen()||held||moving||(!live&&(page===0||page===2))?110:600;
            if(!dirty&&time>=last&&time-last<delay)return;
            last=time;dirty=false;
            const r=ctx.canvas(1600,520);
            r.clear('#080f19');
            const cv=surface(r,time);
            const snap=live?monitor.snapshot():null;
            if(snap){snap.comfort=probe.snapshot();snap.manual=manual.view();}
            const result=model.render(cv,snap,(s,p)=>animate(s,p,time));
            const owner=model, current=page;
            const controlPage=manual.isOpen();
            for(const h of result.hits)cv.target(h,()=>{
                if(/^hold-/.test(h.id))return; // direct touch phases only, no tap or iDrive shortcut
                if(model===owner&&current===page&&controlPage===manual.isOpen())action(h.id);
            });
            manual.bind(r.targets);
            steps=r.targets.filter(t=>/^step-/.test(t.key));
            fallback=r.own?[]:r.targets.filter(t=>!/^picture-|^toggle$|^read$|^hold-/.test(t.key));
            const chosen=fallback[focus];
            if(chosen)r.strokeRoundRect(chosen.x,chosen.y,chosen.w,chosen.h,8,3,'#60d7ff');
            frame(r,ctx.theme(),menu,page,[{text:live?(controlPage?'Проверка':'Только чтение'):'Демо',color:live?'#76dfde':'#ffc680'}]);
            return ui.image('MAIN_GFX',r);
        });
    }
});
