'use strict';
// G32: the cluster reports whole kilometres and minutes. ResetLogic2 supplies
// seconds and averages for a named period. ConsumptionHistory may report a
// finer distance for that period. None of these sources writes to trips.json.
const {fresh} = require('./g32');
const BC = require('./fuel-check');
const iface = BC.interfaces[1];
const cluster = 'de.bmw.infotainment.KombiIF ';
const startKey = cluster + 'statusBordcomputerTravelStart';
const dataKey = cluster + 'statusBordcomputerTravelData';
const valid = (x,limit) => Number.isInteger(x) && x >= 0 && x < limit;
const pad = n => (n<10?'0':'')+n;
const hm = (hour,minute) => pad(hour)+':'+pad(minute);
function stamp(y,m,d,h,i,s) {
    if (!valid(y,2100) || y<2000 || !valid(m,13) || !m || !valid(d,32) || !d ||
        d>new Date(Date.UTC(y,m,0)).getUTCDate() || !valid(h,24) || !valid(i,60)) return null;
    // Already in the cluster's local time. No host time zone conversion.
    return pad(d)+'.'+pad(m)+'.'+y+'  '+hm(h,i)+(valid(s,60)?':'+pad(s):'');
}
function departure(v) {
    return v && stamp(v.yearDepartureBC,v.monthDepartureBC,v.dayDepartureBC,v.hourDepartureBC,v.minuteDepartureBC);
}
function decode(v) {
    return decodeTrip(BC.decode(iface,v));
}
function decodeTrip(data) {
    const row=data.trip;
    if (!row) return null;
    const r=row.dateTimeReset, d=row.dateTimeTrip;
    const start=r && valid(r.year,100) && stamp(2000+r.year,r.month,r.day,r.hour,r.minute,r.second);
    if (!start || !d || !valid(d.day,65535) || !valid(d.hour,24) || !valid(d.minute,60)) return null;
    const metric=row.tachoDigital==='KILOMETERS' || row.tachoDigital===1;
    const digit=data.rows[row.row][3];
    // Tentative tenths from the G32 replay. Never divide Digit by Scale.
    return {start, minutes:(d.day*24+d.hour)*60+d.minute, seconds:d.second, metric,
        activeDrive:currentDrive(data.active),
        speed:metric && valid(row.speedAverage,3501) ? row.speedAverage/10 : null,
        avg:data.avgUnit==='CONSUMPTION_KM' && valid(digit,999) ? digit/10 : null};
}
const history = ['de.bmw.infotainment.ConsumptionHistory2','de.bmw.infotainment.ConsumptionHistory3'];
const fields = ['counterDistance','resetOption','unitDistance'];
const currentDrive = x => x===4 || x==='STARTOFDRIVING';
const unspecified = x => x==null || x===0 || x==='DEFAULT';
const labels = ['DEFAULT','INDIVIDUAL','REFUEL','CHARGE','STARTOFDRIVING','LONGTERM','AVERAGE','KM','MLS'];
const kilometres = x => x===0 || x==='KM';

// G32 ConsumptionHistory2: 1413,1415,1417,1419 with wayPassed 141,142,142,142.
// The optional period was absent. Only bridge that gap with a matched, active
// STARTOFDRIVING and a distance rounding to the same whole kilometre.
function finer(now,km,counters,activeDrive,source) {
    if (!valid(km,65535) || !counters) return null;
    let result=null;
    for (const [index,c] of counters.entries()) {
        if (!fresh(c.counterDistance,now,8000) || !fresh(c.unitDistance,now,8000) ||
            !kilometres(c.unitDistance.v) || c.otherPeriod) continue;
        const raw=c.counterDistance.v;
        if (!valid(raw,4294967295)) continue;
        const period=c.resetOption;
        let value;
        if (!period || unspecified(period.v)) {
            if (index!==0 || !activeDrive || Math.round(raw/10)!==km) continue;
            value=raw/10;
        } else {
            if (!fresh(period,now,8000) || !currentDrive(period.v) || !km) continue;
            const candidates=[10,100,1000].map(scale=>raw/scale)
                .filter(x=>Math.floor(x)===km || Math.round(x)===km);
            if (candidates.length!==1) continue;
            value=Math.round(candidates[0]*10)/10;
        }
        if (result!==null && value!==result) return null;
        result=value;
        if (source) source.distanceAt=c.counterDistance.t;
    }
    return result;
}
function snapshot(now, sample, signals, price, counters, source) {
    const b=fresh(sample,now,8000) ? sample.v : null;
    const start=signals[startKey], travel=signals[dataKey];
    // KombiIF is already polled every 10 s by the recorder.
    const k=fresh(start,now,15000) ? departure(start.v) : null;
    const v=fresh(travel,now,15000) && travel.v;
    const mins=v && valid(v.rideDurationHours,4095) && valid(v.rideDurationMinutes,60)
        ? v.rideDurationHours*60+v.rideDurationMinutes : null;
    const km=v && valid(v.wayPassed,65535) ? v.wayPassed : null;
    const matchStart=b && k && b.start.slice(0,k.length)===k;
    // The cluster may still show the preceding minute until its next poll.
    const rollover=b && mins===b.minutes-1 && valid(b.seconds,60) && travel.t<=sample.t &&
        b.seconds*1000 <= sample.t-travel.t+1000;
    const match=matchStart && (mins===b.minutes || rollover);
    const conflict=!!(b && k && (!matchStart || (mins!==null && !match)));
    const clusterOnly=!b && !!k && mins!==null;
    const refined=match && b.metric ? finer(now,km,counters,b.activeDrive,source) : null;
    const distance=refined!==null ? refined : clusterOnly || (match && b.metric) ? km : null;
    const minutes=b ? b.minutes : clusterOnly ? mins : null;
    const duration=minutes===null ? null : hm(Math.floor(minutes/60),minutes%60)+
        (b && valid(b.seconds,60)?':'+pad(b.seconds):'');
    const litres=b && b.avg!==null && distance>0 ? b.avg*distance/100 : null;
    return {start:b ? b.start : k || null,duration,km:distance,speed:b ? b.speed : null,
        avg:b ? b.avg : null,litres,cost:litres!==null && Number.isFinite(price) && price>0 ? litres*price : null,
        conflict,clusterOnly,hasBoard:!!b,precise:refined!==null};
}

// The recorder owns these feeds, including while hidden. Hunter already watches
// the same fields when visible, so use its messages instead of a second proxy.
function create(signals,log) {
    let active=null;
    const close=s=>{if (s && s.shutdown) Promise.resolve(s.shutdown()).catch(()=>{});};
    function watch(session,name,handlers,onService) {
        if (session.shared) {
            session.shared[name]={handlers,onService};
            return;
        }
        Promise.resolve(signals.watch(name,'1',handlers,log,{pollMs:5000,onService,latestOnly:true}))
            .then(s=>{if (active===session) session.subs.push(s); else close(s);})
            .catch(e=>log.warn('BMW trip: '+e));
    }
    function sync(show) {
        if ((active ? active.mode : false)===show) return;
        const old=active;
        active=null;
        if (old) old.subs.forEach(close);
        if (!show) return;
        const session=active={mode:show,shared:show==='hunter'?{}:null,
            subs:[],counters:history.map(()=>({})),next:0,remaining:6};
        const clear=()=>{session.counters=history.map(()=>({}));};
        // A short comparison window after leaving Hunter lets the stock
        // trip screen be photographed while the normal recorder is running.
        const begin=old && old.mode==='hunter' && show===true ? Date.now() : null;
        let nextTrace=begin, remaining=450;
        const receive=v=>{
            if (session!==active) return;
            const data=BC.decode(iface,v), now=Date.now();
            const next=decodeTrip(data), prev=session.sample && session.sample.v;
            if (begin!==null && remaining && now>=nextTrace && now-begin<90000 && log.info &&
                data.trip && currentDrive(data.active)) {
                const row=data.rows[data.trip.row];
                nextTrace=now+200;
                remaining--;
                log.info('BMW current STARTOFDRIVING '+JSON.stringify({
                    unit:data.unit,digit:row[1],scale:row[2],average:row[3]
                }));
            }
            if (!next || (prev && (prev.start!==next.start || next.minutes<prev.minutes ||
                prev.activeDrive!==next.activeDrive))) clear();
            session.sample={t:now,v:next};
        };
        watch(session,iface,{bcDataAll:receive},state=>{
            if (state==='offline' || state==='error') {session.sample=null;clear();}
        });
        history.forEach((name,index)=>{
            const handlers={};
            fields.forEach(f=>{handlers[f]=value=>{
                if (active!==session) return;
                const c=session.counters[index];
                const x=value && typeof value==='object' ? (value[f]===undefined ? value.value : value[f]) : value;
                const v=valid(x,4294967295) || labels.includes(x) ? x : null;
                if (f==='resetOption' && !unspecified(x)) {
                    c.otherPeriod=!currentDrive(v);
                    if (c.otherPeriod) delete c.counterDistance;
                }
                if (f==='unitDistance' && !kilometres(v)) delete c.counterDistance;
                c[f]={v,t:Date.now()};
            };});
            watch(session,name,handlers,state=>{
                if (state==='offline' || state==='error') session.counters[index]={};
            });
        });
    }
    function shared(name) {
        return active && active.shared && active.shared[name];
    }
    function record(now,last,price) {
        const source={};
        const out=snapshot(now,active && active.sample,last,price,active && active.counters,source);
        if (!out.hasBoard || out.km===null || out.conflict) return null;
        out.activeDrive=active.sample.v.activeDrive;
        out.distanceAt=source.distanceAt;
        out.sampleAt=active.sample.t;
        out.travelAt=last[dataKey].t;
        return out;
    }
    function read(now,last,price) {
        const out=snapshot(now,active && active.sample,last,price,active && active.counters);
        if (active && active.remaining && now>=active.next && log.info) {
            active.next=now+5000; active.remaining--;
            const values=active.counters.map(c=>fields.map(f=>fresh(c[f],now,8000)?c[f].v:null));
            const travel=last[dataKey];
            log.info('BMW trip distance '+JSON.stringify({values,whole:fresh(travel,now,15000)?travel.v.wayPassed:null,
                activeDrive:!!(active.sample && active.sample.v && active.sample.v.activeDrive),
                rejected:active.counters.map(c=>!!c.otherPeriod),
                km:out.km,precise:out.precise,conflict:out.conflict}));
        }
        return out;
    }
    return {sync,read,record,shared};
}
module.exports={create,decode,snapshot,startKey,dataKey,departure,finer};
