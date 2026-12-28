'use strict';
// A separate experiment. Never writes fuelK, trip totals or ECU settings.
const fs=require('fs'), path=require('path');
const BOARD=require('./board-trip'), G32=require('./g32'), {saneTime}=require('./trip-history');
const GAP=1500, KEEP=8, MINUTE=60000;
const enabled=ctx=>ctx.settings.get('trips')!==false && ctx.settings.get('injectionLog')!==false &&
    !G32.demoEnabled(ctx.settings.get('demo')) && !!(ctx.signals.hasNative && ctx.signals.hasNative());
function compare(a,b) {
    if (!a || !b || b.count<=a.count || b.km-a.km<10 || b.at-a.at<MINUTE) return null;
    // Allow half a displayed step in each direction for distance and average
    // at both ends. This does not account for filtering or sensor errors.
    const volume=(p,d)=>Math.max(0,p.avg+d)*Math.max(0,p.km+d)/100;
    const litres=volume(b,0)-volume(a,0);
    const lo=volume(b,-0.05)-volume(a,0.05), hi=volume(b,0.05)-volume(a,-0.05);
    if (!(litres>0 && lo>=0.9*litres && hi<=1.1*litres)) return null;
    const counts=b.count-a.count, scale=3600/counts;
    return {counts,litres,estimate:litres*scale,low:lo*scale,high:hi*scale};
}
class Recorder {
    constructor(saved) {
        this.data=saved || {v:1,segments:[],partial:[],current:null};
        this.reason='start';
        this.row=this.data.current;
        // Never bridge two processes, even if the BC still shows the same trip.
        if (this.row) this.cut('restart');
    }
    cut(reason) {
        const r=this.row;
        if (r && r.moving) {
            r.endReason=reason;
            const list=r.comparison ? this.data.segments : this.data.partial;
            list.push(r);
            if (list.length>KEEP) list.shift();
            this.dirty=true;
        }
        this.row=this.data.current=null;
        this.reason=reason;
    }
    feed(raw,at) {
        if (!saneTime(at) || !Number.isInteger(raw) || raw<0 || raw>=65535) return this.cut('invalid');
        let r=this.row;
        if (r) {
            const dt=at-r.at, delta=(raw-r.raw+65536)%65536;
            // Accept events batched into the same millisecond. Guard both
            // against a reset masquerading as a wrap and against missing wraps.
            if (dt<0 || dt>GAP || delta>Math.min(40000,40*Math.max(200,dt))) {
                this.cut(dt<0?'clock':dt>GAP?'gap':'jump');
                r=null;
            } else {
                if (raw<r.raw) r.wraps++;
                r.maxGap=Math.max(r.maxGap,dt);
                r.count+=delta;
                r.samples++;
                r.raw=raw;
                r.at=at;
                if (r.moving) this.dirty=true;
            }
        }
        if (!r) this.row={beginReason:this.reason,firstAt:at,firstRaw:raw,at,raw,count:0,samples:1,
            maxGap:0,wraps:0,moving:false,points:[],comparison:null};
    }
    tick(now,b,moving) {
        const r=this.row;
        if (!r) return;
        if (now<r.at || now-r.at>GAP) return this.cut(now<r.at?'clock':'gap');
        if (b && r.trip && (r.trip!==b.start || !b.activeDrive)) return this.cut('period');
        if (moving) r.moving=true;
        // The before and after points must include a fresh *precise* distance
        // and a valid average for the same BMW reset period. Never use km*avg
        // from the trip start for a recorder that joined later.
        if (b && b.activeDrive && b.precise && b.start && Number.isFinite(b.km) && b.km>=0 &&
            (b.km===0 || (Number.isFinite(b.avg) && b.avg>0)) &&
            now-r.at<=500 && now>=b.sampleAt && now-b.sampleAt<=1500 &&
            now>=b.distanceAt && now-b.distanceAt<=1500 &&
            (!r.to || (b.sampleAt>r.to.sampleAt && b.distanceAt>r.to.distanceAt))) {
            if (r.to && b.km<r.to.km) return this.cut('distance');
            r.trip=b.start;
            const point={at:r.at,raw:r.raw,count:r.count,sampleAt:b.sampleAt,distanceAt:b.distanceAt,
                km:b.km,avg:b.km===0?0:b.avg,duration:b.duration};
            if (!r.from) r.from=point;
            if (b.km>r.from.km) r.moving=true;
            r.to=point;
            r.comparison=compare(r.from,r.to);
        }
        if (!r.moving) return;
        this.data.current=r;
        const points=r.points;
        if (!points.length || r.at-points[points.length-1][0]>=MINUTE) {
            points.push([r.at,r.raw,r.count,r.samples,r.wraps]);
            if (points.length>180) points.shift();
        }
        this.dirty=true;
    }
}
function open(ctx) {
    const file=path.join(ctx.dataDir,'injection-check.json');
    let saved,blocked=false,next=0,retry=0,paused=false;
    try {
        const data=JSON.parse(fs.readFileSync(file,'utf8'));
        const valid=r=>r && r.moving===true && Number.isSafeInteger(r.count) && Array.isArray(r.points) &&
            r.points.length<=180 && saneTime(r.at) && saneTime(r.firstAt);
        if (!data || data.v!==1 || ![data.segments,data.partial].every(a=>Array.isArray(a) &&
            a.length<=KEEP && a.every(valid)) || !(data.current===null || valid(data.current)))
            throw Error('unknown injection history');
        saved=data;
    } catch (e) {
        if (e.code!=='ENOENT') { blocked=true; ctx.log.warn('injection log read only: '+e); }
    }
    const recorder=new Recorder(saved);
    const active=()=>!blocked && !paused && enabled(ctx);
    function save(force) {
        if (blocked || !recorder.dirty) return;
        const now=process.hrtime()[0];
        if (now<retry || (!force && now<next)) return;
        try {
            fs.writeFileSync(file+'.tmp',JSON.stringify(recorder.data));
            fs.renameSync(file+'.tmp',file);
            recorder.dirty=false;
            retry=0;
            next=now+30;
        } catch (e) {
            retry=now+10;
            ctx.log.warn('injection log save: '+e);
        }
    }
    function stop(why) { recorder.cut(why); save(true); }
    if (ctx.onPanic) ctx.onPanic(on=>{paused=on; if(on)stop('panic');});
    ctx.settings.onChange(k=>{
        if (['trips','demo','injectionLog'].includes(k) && !active()) stop('disabled');
    });
    process.once('exit',()=>stop('exit'));
    return {
        feed(raw,at) { if (active()) recorder.feed(raw,at); },
        tick(now,b,moving) {
            if (active()) recorder.tick(now,b,moving);
            else if (recorder.row) recorder.cut('disabled');
            save(false);
        },
        stop,save,active,
        service(state) {
            if (state==='offline' || state==='error') recorder.cut('offline');
        },
        status() {
            if (blocked) return 'Впрыск · ошибка файла';
            if (!active()) return '';
            if (retry && recorder.dirty) return 'Впрыск · ошибка записи';
            const r=recorder.data.current;
            if (!r) return 'Впрыск · ожидание поездки';
            return 'Впрыск · запись' + (!r.from ? ' · ждём БК' : r.comparison ? ' · есть сверка' : '');
        }
    };
}

// Headless autostart only. With RHMI the existing trip recorder owns all feeds.
// This path never loads a diagnostic transport or starts a scan.
function background(ctx) {
    if (!ctx.app || ctx.app.rhmiApplication || ctx.app.startReason==='CONFIG_STATE') return;
    const log=open(ctx), board=BOARD.create(ctx.signals,ctx.log);
    let session=null;
    const close=s=>{if(s && s.shutdown) Promise.resolve(s.shutdown()).catch(()=>{});};
    function sync() {
        if (!!session===!!log.active()) return;
        if (session) {
            const old=session;
            session=null;
            clearInterval(old.timer);
            old.subs.forEach(close);
            board.sync(false);
            return;
        }
        const run=session={subs:[]}, last={};
        const watch=(i,handlers,opts)=>{
            const h={};
            Object.keys(handlers).forEach(f=>{h[f]=v=>{if (session===run && v) handlers[f](v);};});
            Promise.resolve(ctx.signals.watch(i,'1',h,ctx.log,Object.assign({latestOnly:true},opts)))
                .then(s=>{if (session===run) run.subs.push(s); else close(s);})
                .catch(e=>ctx.log.warn('injection watch: '+e));
        };
        watch('de.bmw.infotainment.vehicle.CDS2',{
            statusInjectionVolume:v=>log.feed(v.injectionVolumeFuelEngine,Date.now())
        },{onService:state=>{if(session===run) log.service(state);}});
        watch('de.bmw.infotainment.vehicle.Vehicle2',{statusCarSpeed2:v=>{
            const n=v.speedVehicleCentreOfGravity;
            run.moving=Number.isInteger(n) && n>=64 && n<65535 ? Date.now() : null;
        }});
        const epoch=()=>last[BOARD.startKey] && BOARD.departure(last[BOARD.startKey].v);
        watch('de.bmw.infotainment.KombiIF',{
            statusBordcomputerTravelStart:v=>{
                if (epoch()!==BOARD.departure(v)) delete last[BOARD.dataKey];
                last[BOARD.startKey]={v,t:Date.now()};
            },
            statusBordcomputerTravelData:v=>{last[BOARD.dataKey]={v,t:Date.now()};}
        },{pollMs:10000,readEpoch:f=>f==='statusBordcomputerTravelData'?epoch():null});
        board.sync(true);
        run.timer=setInterval(()=>{
            const now=Date.now();
            log.tick(now,board.record(now,last,0),run.moving && now>=run.moving && now-run.moving<2000);
        },500);
    }
    ctx.settings.onChange(sync);
    if (ctx.onPanic) ctx.onPanic(sync);
    sync();
}
module.exports={open,background,Recorder,compare};
