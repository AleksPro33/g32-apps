'use strict';
const mgu=require('./kit/mgu');
const {Reader}=require('./reader');
const {Archive,sample}=require('./history');
const {draw,tabs}=require('./view');
const demo=require('./demo');
mgu.run({
    async start(ctx) {
        const {ui,settings}=ctx;
        const reader=new Reader(ctx), archive=new Archive(ctx.dataDir);
        const v={page:0,metric:0,offset:0,codes:0};
        const simulation=()=>settings.get('simulation')==='on';
        const records=()=>simulation()?120:archive.rows.length;
        const page=i=>{
            if(i<0 || i>=tabs.length) return;
            v.page=reader.page=i;
            if(i!==5) reader.todo=[];
        };
        const actions={
            select:()=>{ if(v.page===4) v.metric=(v.metric+1)%5; else if(v.page===5) v.codes++; else page((v.page+1)%tabs.length); },
            older:()=>{ if(records()-v.offset>60) v.offset+=60; },
            newer:()=>{ v.offset=Math.max(0,v.offset-60); },
            scan:()=>{if(reader.scan()) v.codes=0;},
            reset:()=>{ if(!simulation()) reader.reset(); }
        };
        ctx.onTab(i=>page(i));
        ui.onClick('BTN_PAGE',()=>page((v.page+1)%tabs.length));
        ui.onClick('BTN_SELECT',actions.select);
        ui.onClick('BTN_ACTION',()=>{
            if(v.page===5) actions.scan();
            else if(v.page===4) { if(records()-v.offset>60) actions.older(); else v.offset=0; }
            else actions.reset();
        });
        ctx.hideButton('BTN_SELECT');ctx.hideButton('BTN_ACTION');
        settings.onChange(k=>{
            if(k==='simulation') { archive.flush(); reader.reset(); v.offset=v.codes=0; }
            if(k==='history') archive.flush();
        });
        reader.init();
        ui.onVisible((name,on)=>{ if(name==='MAIN' && !on) archive.flush(); });
        if(ctx.app && ctx.app.on) ctx.app.on('shutdown',()=>{reader.set('visible',false);archive.flush();});
        ctx.loop('MAIN',5,()=>{
            const now=Date.now(), sim=simulation(), t=ctx.theme();
            if(!sim) reader.tick(now).catch(()=>ctx.log.warn('Опрос шасси прерван'));
            const s=sim?demo(now):reader.snapshot(now);
            v.record=settings.get('history')===true;
            if(!sim && v.record) archive.add(s);
            v.archiveError=sim?'':archive.error;
            const rows=sim && v.page===4?Array.from({length:120},(_,i)=>{
                const row=sample(demo(now-(119-i)*5000-(i<60?28800000:0)));
                if(i===59 || i===60) row.speed=0;
                return row;
            }):archive.rows;
            const cv=ctx.canvas(1600,520).clear(t.bg);
            draw(cv,t,s,v,rows,actions);
            return ui.image('MAIN_GFX',cv);
        });
    }
});
