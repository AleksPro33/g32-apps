'use strict';
const mgu=require('./kit/mgu');
const {Reader,OFFROAD}=require('./reader');
const {Archive,sample,damperSample}=require('./history');
const {draw,tabs}=require('./view');
const demo=require('./demo');
const {Run,Pump,clock,WINDOW}=require('./steering');
const {report}=require('./review');
mgu.run({
    localStatusOnly: true,
    localSdkNotices: true,
    waitForActive: true,
    completeConfigState: true,
    async start(ctx) {
        const {ui,settings}=ctx;
        const reader=new Reader(ctx), archive=new Archive(ctx.dataDir);
        const dampers=new Archive(ctx.dataDir,true);
        const offroad=new Archive(ctx.dataDir,'offroad');
        const steering=new Archive(ctx.dataDir,'steering');
        const flush=()=>{ archive.flush(); dampers.flush(); offroad.flush(); steering.flush(); };
        const v={page:0,metric:0,offset:0,codes:0};
        const simulation=()=>settings.get('simulation')==='on';
        const pump=new Pump(reader,()=>ctx.log.warn('Опрос шасси прерван'));
        reader.onWheel=row=>{
            if(!simulation() && settings.get('history')===true) offroad.add(row);
        };
        reader.onAux=reader.onWheel;
        const newRun=()=>{
            v.run=new Run();
            v.origin=clock();
            v.runId=Date.now();
            v.demoEnd=null;
        };
        reader.onBreak=u=>{
            if(!u) pump.stop();
            if(v.run && !reader.hold) v.run.interrupt(u);
        };
        reader.waitingHSR=()=>v.run && v.run.pending;
        reader.onSteer=row=>{
            v.run.add(row);
            if(!simulation() && settings.get('history')===true) {
                row.run=v.runId;
                row.ms=Math.round(row.end-v.origin);
                row.readMs=Math.round(row.end-row.start);
                steering.add(row);
            }
        };
        const fast=()=>{
            if(v.page!==3) return;
            if(!reader.fast) { flush(); newRun(); }
            else steering.flush();
            reader.setFast(!reader.fast);
        };
        const pause=()=>{
            if(!reader.fast) return;
            v.frozen=clock();
            if(reader.hold) v.demoEnd=v.frozen;
            reader.setFast(true,!reader.hold);
            steering.flush();
        };
        const restart=()=>{
            if(!reader.fast) return;
            steering.flush();
            newRun();
            reader.setFast(true);
        };
        const history=()=>v.metric>=5?dampers:archive;
        const records=()=>simulation()?120:history().rows.length;
        reader.onDamper=row=>{
            if(!simulation() && settings.get('history')===true) dampers.add(row);
        };
        const page=i=>{
            if(i<0 || i>=tabs.length) return;
            v.review=null;
            if(v.page===OFFROAD && i!==OFFROAD) offroad.flush();
            if(reader.fast && i!==3) steering.flush();
            v.page=reader.page=i;
            if(i!==5) reader.todo=[];
        };
        const review=()=>{
            if(v.page!==3 || reader.fast) return;
            if(v.review) { v.review=null; return; }
            const sources=[['general',archive],['fast',steering],['wheels',offroad]];
            const now=Date.now();
            v.review=sources.map(([kind,store])=>{
                if(!simulation()) return Object.assign(report(kind,store.rows),{error:store.error});
                const step=kind==='fast'?100:kind==='general'?5000:1000;
                const data=Array.from({length:40},(_,i)=>{
                    const at=now-(39-i)*step;
                    return Object.assign(demo(at),{ms:i*step,unit:i%2?'HSR':'EPS',run:now-40*step,
                        modeCode:0,modeAt:at,DBE4At:at,lagLow:i===31?0:null,lagHigh:i===31?220:null});
                });
                return report(kind,data);
            });
            v.source=v.review[1].to>(v.review[0].to||0)?1:0;
        };
        const actions={
            review,
            fast,pause,restart,
            select:()=>{
                if(v.review) v.source=(v.source+1)%v.review.length;
                else if(v.page===3) fast();
                else if(v.page===4) {
                    v.metric=(v.metric+1)%9;
                    if(v.metric===5 || !v.metric) v.offset=0;
                } else if(v.page===5) v.codes++;
                else page((v.page+1)%tabs.length);
            },
            older:()=>{ if(records()-v.offset>60) v.offset+=60; },
            newer:()=>{ v.offset=Math.max(0,v.offset-60); },
            scan:()=>{if(reader.scan()) v.codes=0;},
            reset:()=>{ if(!simulation()) reader.recheck(); }
        };
        ctx.onTab(i=>page(i));
        ui.onClick('BTN_PAGE',()=>page((v.page+1)%tabs.length));
        ui.onClick('BTN_SELECT',actions.select);
        ui.onClick('BTN_ACTION',()=>{
            if(reader.fast) pause();
            else if(v.page===3) review();
            else if(v.page===5) actions.scan();
            else if(v.page===4) { if(records()-v.offset>60) actions.older(); else v.offset=0; }
            else actions.reset();
        });
        ctx.hideButton('BTN_SELECT');ctx.hideButton('BTN_ACTION');
        settings.onChange(k=>{
            if(k==='simulation') { flush(); reader.setFast(false); reader.reset(); v.run=v.review=null; v.offset=v.codes=0; }
            if(k==='history') {
                flush();
                if(reader.fast) {
                    if(reader.hold) {
                        v.runId=Date.now();
                        v.origin=clock();
                    }
                    else restart();
                }
            }
        });
        reader.init();
        ui.onVisible((name,on)=>{ if(name==='MAIN' && !on) flush(); });
        if(ctx.app && ctx.app.on) ctx.app.on('shutdown',()=>{pump.stop(); reader.set('visible',false);flush();});
        ctx.loop('MAIN',5,()=>{
            const now=Date.now(), sim=simulation(), t=ctx.theme();
            if(!sim && reader.pumping) {
                reader.reconnect(now);
                if(!reader.hold && !reader.reason()) pump.wake();
            } else if(!sim) reader.tick(now).catch(()=>ctx.log.warn('Опрос шасси прерван'));
            const s=sim?demo(now):reader.snapshot(now);
            v.record=settings.get('history')===true;
            v.fast=reader.fast;
            v.hold=reader.hold;
            if(v.fast) {
                v.elapsed=v.hold?v.frozen:clock();
                v.storage=sim?'Демонстрация':steering.error||(!v.record?'Без записи':'Запись');
                if(sim && !v.hold) {
                    if(v.demoEnd==null || v.demoEnd<v.elapsed-WINDOW) v.demoEnd=v.elapsed-WINDOW;
                    while(v.demoEnd+50<=v.elapsed) {
                        const end=v.demoEnd+=50, d=demo(now+end-v.elapsed);
                        const unit=Math.floor(end/50)%2?'HSR':'EPS';
                        v.run.add(Object.assign({start:end-18,end,unit},unit==='HSR'?
                            {actual:d.actual,target:d.target}:{pinion:d.pinion}));
                    }
                }
            }
            if(!sim && v.record) archive.add(s);
            if(v.page===OFFROAD) {
                if(!sim && v.record) offroad.add(s);
                v.offroadStatus=sim?'Демонстрация':offroad.error||(!v.record?'Запись выключена':
                    s.reason?'Запись на паузе':'Записей  '+offroad.rows.length);
            }
            v.archiveError=sim?'':history().error;
            v.damperStatus=sim?'Демонстрация':dampers.error||(!v.record?'Запись выключена':
                s.reason?'Запись на паузе':'Замеров в журнале  '+dampers.rows.length);
            const rows=sim && v.page===4?Array.from({length:120},(_,i)=>{
                if(v.metric>=5) return damperSample(demo(now-(119-i)*1000));
                const row=sample(demo(now-(119-i)*5000-(i<60?28800000:0)));
                if(i===59 || i===60) row.speed=0;
                return row;
            }):history().rows;
            const cv=ctx.canvas(1600,520).clear(t.bg);
            draw(cv,t,s,v,rows,actions);
            return ui.image('MAIN_GFX',cv);
        });
    }
});
