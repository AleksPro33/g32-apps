'use strict';
// Cumulative BMW readings only. No delta over a lost connection and no
// trip boundaries inferred from the head unit's wall clock or engine state.
const fs = require('fs');
const path = require('path');
const KEEP = 30;
const saneTime = t => Number.isFinite(t) && t >= Date.UTC(2000,0,1) && t < Date.UTC(2100,0,1);
const measured = n => Number.isFinite(n) && n >= 0;
function key(start) {
    const m = /^(\d\d)\.(\d\d)\.(20\d\d)  (\d\d):(\d\d):(\d\d)$/.exec(start);
    return m && m[3]+m[2]+m[1]+m[4]+m[5]+m[6];
}
function elapsed(duration) {
    const m = /^(\d{2,4}):([0-5]\d)(?::([0-5]\d))?$/.exec(duration);
    return m ? (+m[1]*60 + +m[2])*60 + +(m[3] || 0) : -1;
}
const valid = b => b && key(b.start) && elapsed(b.duration)>=0 && measured(b.km);

// BMW gives local civil dates. Count calendar days, including today, even
// across a change in UTC offset. Never parse a DD.MM.YYYY string as an ISO date.
function totals(data,now,currency,live) {
    const local=new Date(now);
    const today=Date.UTC(local.getFullYear(),local.getMonth(),local.getDate());
    const day=86400000;
    function age(row) {
        if (!saneTime(now) || !valid(row)) return Infinity;
        const k=key(row.start);
        const y=+k.slice(0,4), m=+k.slice(4,6), d=+k.slice(6,8);
        const stamp=Date.UTC(y,m-1,d);
        if (m<1 || m>12 || d<1 || new Date(stamp).getUTCDate()!==d ||
            +k.slice(8,10)>23 || +k.slice(10,12)>59 || +k.slice(12)>59 || stamp>today) return Infinity;
        return (today-stamp)/day;
    }
    // board.record already checks freshness, units and period alignment. A
    // saved row survives restarts and signal loss, but isn't a live reading.
    const saved=Number.isFinite(age(data.current)) ? data.current : null;
    const confirmed=!!(saved && valid(live) && live.hasBoard && !live.conflict &&
        live.start===saved.start && elapsed(live.duration)>=elapsed(saved.duration) &&
        (live.km>=saved.km || (live.precise!==saved.precise && Math.round(live.km)===Math.round(saved.km))));
    // The screen can update before the next recorder tick. A missing average
    // invalidates derived quantities immediately, even at the same distance.
    const row=confirmed && !measured(live.avg)
        ? Object.assign({},saved,{avg:null,litres:null,cost:null}) : saved;
    const seen=new Set(row ? [row.start] : []);
    const done=[];
    for (let i=data.trips.length-1;i>=0;i--) {
        const x=data.trips[i];
        if (!Number.isFinite(age(x)) || seen.has(x.start)) continue;
        seen.add(x.start);
        done.push(x);
    }
    const all=row ? [row].concat(done) : done;
    const recent=days=>all.filter(x=>age(x)<days);
    function sum(rows) {
        const add=field=>rows.reduce((n,x)=>n+x[field],0);
        const km=add('km');
        // An unknown reading is not zero. Never reprice a past trip or
        // combine costs from different currencies.
        const fuel=rows.length && rows.every(x=>measured(x.avg) && measured(x.litres));
        const paid=fuel && rows.every(x=>measured(x.cost) && x.currency===currency);
        const litres=fuel ? add('litres') : null;
        return {n:rows.length,km:rows.length ? km : null,litres,
            avg:fuel && km>0 ? litres*100/km : null,cost:paid ? add('cost') : null};
    }
    return {current:sum(confirmed ? [row] : []),savedOnly:!!saved && !confirmed,
        last:sum(done.slice(0,5)),today:sum(recent(1)),
        week:sum(recent(7)),month:sum(recent(30)),all:sum(all)};
}

function update(row, b, x) {
    const seconds = elapsed(b.duration);
    const v = Object.assign({vmax:null,tank0:null,tank1:null},row);
    if (measured(x.speed) && x.speed<=350 && (v.vmax==null || x.speed>v.vmax)) v.vmax=x.speed;
    if (measured(x.tank)) {
        // A late install cannot reconstruct the level at departure.
        if (v.tank0==null && seconds<=120 && b.km<=1) v.tank0=x.tank;
        v.tank1=x.tank;
    }
    if (row && seconds<elapsed(row.duration)) return row;
    // A whole kilometre can be a transient fallback while the counter polls.
    // Keep an observed tenth until it is superseded by a new distance.
    const retain = row && row.precise && !b.precise && Math.round(row.km)===b.km;
    const km = retain ? row.km : b.km;
    if (row && km<row.km && !(b.precise && !row.precise && Math.round(km)===row.km)) return v;
    const avg = measured(b.avg) ? b.avg : null;
    const litres = km>0 && measured(avg) ? km*avg/100 : null;
    const price = x.price>0 && Number.isFinite(x.price) ? x.price : null;
    return Object.assign(v, {start:b.start, duration:b.duration, km, precise:!!(retain || b.precise),
        speed:measured(b.speed) ? b.speed : null,
        avg, litres, price, currency:x.currency, cost:litres!==null && price ? litres*price : null});
}

class History {
    constructor(saved,legacy) {
        this.legacy = saved ? saved.legacy : legacy.slice(-5);
        this.trips = saved ? saved.trips.slice(-KEEP) : [];
        this.current = saved ? saved.current : null;
        this.pending = null;
        this.dirty = !saved;
    }
    toJSON() {
        return {v:1, legacy:this.legacy, trips:this.trips, current:this.current};
    }
    feed(b,x) {
        if (!valid(b) || !b.hasBoard || b.conflict) return false;
        const old = this.current;
        if (old && old.start!==b.start) {
            if (key(b.start)<key(old.start)) return false;
            const p = this.pending;
            // Do not count repeat renders of a single packet as confirmation.
            if (!p || p.row.start!==b.start || elapsed(b.duration)<elapsed(p.row.duration)) {
                this.pending={row:update(null,b,x),sample:b.sampleAt,travel:b.travelAt};
                return false;
            }
            p.row=update(p.row,b,x);
            if (!(b.sampleAt>p.sample && b.travelAt>p.travel)) return false;
            if (old.km>0) {
                this.trips.push(old);
                if (this.trips.length>KEEP) this.trips.shift();
            }
            this.current=p.row;
        } else {
            this.current=update(old,b,x);
        }
        this.pending=null;
        if (old && JSON.stringify(old)===JSON.stringify(this.current)) return false;
        this.dirty=true;
        return !old || old.start!==b.start || (!old.precise && this.current.precise) ||
            ((old.avg==null)!==(this.current.avg==null)) || (old.km===0 && this.current.km>0) ||
            (old.tank0==null && this.current.tank0!=null);
    }
}

function open(dir, legacy, log) {
    const file=path.join(dir,'bmw-trips.json');
    let saved=null, blocked=false;
    try {
        const s=JSON.parse(fs.readFileSync(file,'utf8'));
        if (!s || s.v!==1 || !Array.isArray(s.trips) || !s.trips.every(valid) ||
            !Array.isArray(s.legacy) || !s.legacy.every(x=>x && Number.isFinite(x.start)) ||
            (s.current!==null && !valid(s.current))) throw new Error('unknown history format');
        saved=s;
    } catch (e) {
        if (e.code!=='ENOENT') { blocked=true; log.warn('BMW history kept read-only: '+e); }
    }
    const data=new History(saved,legacy);
    let next=0, retry=0;
    function save(force) {
        if (blocked || !data.dirty) return;
        const now=process.hrtime()[0];
        if (now<retry || (!force && now<next)) return;
        try {
            fs.writeFileSync(file+'.tmp',JSON.stringify(data));
            fs.renameSync(file+'.tmp',file);
            data.dirty=false;
            next=now+30;
        } catch (e) {
            retry=now+10;
            log.warn('BMW history save: '+e);
        }
    }
    return {data,save};
}
module.exports={open,History,saneTime,totals};
