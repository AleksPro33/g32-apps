'use strict';
// Signal names and blink sources follow cauliflowermossgrape/idrive7-apps
// apps/redline/hud-signals.js (MIT). Only a direction message can start a turn:
// lock/alarm flashes alone must never light up the doors.
/* The car's turn signals (Light.StatusFunctionsIndicators activeFunctionIndicateDirection, by name or number): the
 * driver's (held or tapped), the driving assistant's, and the hazards; the lock and alarm flashes are none. */
const TURN = { DAUERBLINKEN_LINKS: 'left', TIPPBLINKEN_LINKS: 'left', DAUERBLINKEN_RECHTS: 'right', TIPPBLINKEN_RECHTS: 'right',
    WARNBLINKEN_MANUELL: 'both', CRASH_BLINKEN: 'both', AUFFAHRWARNBLINKEN: 'both', WARNBLINKEN_NACH_GEFAHRENBREMSUNG: 'both',
    FAS_WARNBLINKEN_AUSPRAEGUNG_1: 'both', FAS_WARNBLINKEN_AUSPRAEGUNG_2: 'both', FAS_WARNBLINKEN_AUSPRAEGUNG_3: 'both',
    FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_MIDPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_HIGHPRIO_LINKS: 'left',
    FAS_RICHTUNGSBLINKEN_LOWPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_MIDPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_HIGHPRIO_RECHTS: 'right' };
const TURN_NO = { 1: 'both', 6: 'both', 7: 'left', 8: 'right', 9: 'left', 10: 'right', 12: 'both', 13: 'both', 16: 'both', 18: 'left', 19: 'right',
    20: 'left', 21: 'right', 22: 'left', 23: 'right', 24: 'both', 25: 'both' };
// OEM controlIndicateDirection has its own enum. Do not borrow the numbers
// from activeFunctionIndicateDirection, even if they look like known codes.
// Independent control enum in M850i-amn/idrive7-apps @0dfa583, amn_sideview.
const CONTROL={1:'left',3:'left',2:'right',4:'right',8:'both',
    DAUER_BLINKEN_LINKS_EIN:'left',TIPP_BLINKEN_LINKS_EIN:'left',
    DAUER_BLINKEN_RECHTS_EIN:'right',TIPP_BLINKEN_RECHTS_EIN:'right',BEIDSEITIGES_BLINKEN_EIN:'both'};
const ACTIVE='activeFunctionIndicateDirection', CONTROL_KEY='controlIndicateDirection';
const OVERLAY='overlayFunctionIndicateDirection';
const manual=x=>x===6 || x==='WARNBLINKEN_MANUELL';
const neutral=x=>x==null || x===0 || x==='BLINKEN_AUS' ||
    x===255 || x==='SIGNAL_UNBEFUELLT' || x===253 || x===254 ||
    x==='RESERVIERT_FEHLER' || x==='RESERVIERT_NICHT_VERFUEGBAR';
function directionKey(v,field){
    if(!v || typeof v!=='object')return ACTIVE;
    const active=v[ACTIVE], overlay=field===2?v[OVERLAY]:null;
    // Only the explicit manual hazard in Light 2 can overlay a normal
    // turn. Never promote lock, alarm or other unknown active functions.
    const functionSide=typeof active==='number'?TURN_NO[active]:TURN[active];
    if(manual(overlay) && (neutral(active) || functionSide==='left' || functionSide==='right'))return OVERLAY;
    const control=v[CONTROL_KEY];
    if(neutral(active) && neutral(overlay) && (control===8 || control==='BEIDSEITIGES_BLINKEN_EIN'))return CONTROL_KEY;
    if(active==null && control!=null && neutral(overlay))return CONTROL_KEY;
    if(active==null && overlay!=null)return OVERLAY;
    return ACTIVE;
}
const turnOf = (v,key) => {
    const x = v && typeof v === 'object' ? v[key] : v;
    if(key===OVERLAY)return manual(x)?'both':null;
    const table = key==='controlIndicateDirection'?CONTROL:typeof x === 'number' ? TURN_NO : TURN;
    return Object.prototype.hasOwnProperty.call(table, x) ? table[x] : null;
};

const LIGHT = 'de.bmw.body.Light', CDS = 'de.bmw.infotainment.vehicle.CDS2';
const {TurnRhythm}=require('./turn-rhythm');
const {TurnMonitor}=require('./turn-monitor');
const {TurnReader}=require('./turn-reader');
const {TurnTrace}=require('./turn-trace');
const Stalk=require('./turn-stalk');
const LAMP = { BLINKER_LINKS_EIN: 1, BLINKER_RECHTS_EIN: 2, BEIDE_BLINKER_EIN: 3, BEIDE_BLINKER_AUS: 0 };
// Do not log arbitrary text or the rest of a vehicle message.
function code(x,table){
    if(x==null)return '-';
    if(Number.isInteger(x) && x>=0 && x<=255)return String(x);
    if(typeof x!=='string' || !/^[A-Z_][A-Z_0-9]*$/.test(x))return '?';
    if(Object.prototype.hasOwnProperty.call(table,x) || neutral(x))return x;
    return /^(DWA_BLINKEN|UEBERFALLALARM|ANKUENDIGUNGSBLINKEN_(OEFFNEN|SCHLIESSEN|REMOTE_MOTORSTART)|QUITTIERUNGSBLINKEN_(ENTSCHAERFEN|SCHAERFEN))$/.test(x)?x:'?';
}
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
const shiftOf = (n) => Number.isInteger(n) && Math.abs(n) <= 200 ? n : 0;
const periodOf = n => Number.isInteger(n) && n>=480 && n<=1100 ? n : 0;
const DEFAULT_MS = 660, DIRECTION_TIMEOUT = 60000;
const ECHO_MS = 150, PRIMARY_FRESH_MS = 1200;

class TurnSync {
    constructor(control, clock) {
        this.control = control;
        this.settings = control.settings;
        this.clock = clock || { now: mono, set: setTimeout, clear: clearTimeout };
        this.trace=new TurnTrace(this.clock,control.log);
        if(control.lights)control.lights.turnTrace=this.trace;
        this.learned=periodOf(this.settings.get('_turnMeasuredMs')) || undefined;
        this.hazardPeriod=periodOf(this.settings.get('_hazardMeasuredMs')) || undefined;
        this.normal = DEFAULT_MS;
        this.monitor = new TurnMonitor();
        this.reader = new TurnReader(this);
        this.eventSerial=0;
        this.eventsAt={};
        this.ignoreStalkUntil = 0;
        this.side = null;
        this.timer = null;
        this.source = null;
        this.gesture = 0;
    }

    watch(signals, log) {
        const subscribe = (iface,fields,service) => {
            const name=iface===LIGHT?'Light':'CDS2';
            const onService=state=>{
                this.trace.notice(name,'service='+state);
                if(service)service(state);
            };
            return Promise.resolve(this.monitor.watch(signals,log,iface,fields,onService)).then(()=>{
                this.reader.update();
                for(const row of this.monitor.rows.concat(this.monitor.stalks)){
                    if(!row.group || row.group.iface!==iface)continue;
                    const a=this.monitor.access(row);
                    this.trace.notice('sub.'+row.field,'service='+a.service+' event='+Number(a.notifier)+
                        ' get='+Number(a.getter)+' subscribe='+a.subscription+' received='+row.events);
                }
            });
        };
        subscribe(LIGHT, {
            StatusFunctionsIndicators: (v) => this.direction(v, 1),
            StatusFunctionsIndicators2: (v) => this.direction(v, 2),
            Indicators: (v) => this.lamp(v, 'Indicators'),
            [Stalk.fields[0]]: v=>this.stalk(v,0),
            [Stalk.fields[1]]: v=>this.stalk(v,1),
        },state=>{
            if(state==='offline'||state==='error'){
                this.stop();
                this.ignoreStalkUntil = 0;
                this.lastStalk = null;
            }
        });
        subscribe(CDS, { statusIndicate: (v) => this.lamp(v, 'CDS2') });
    }

    // Persist only sustained, paired lamp transitions, after the last phase.
    // A direction repeat, a timer and a BDC response are never calibration.
    finishSeries(){
        const r=this.rhythm;
        if(!this.side || !r)return;
        r.end=this.clock.now();
        this.trace.end((r.source || 'timer')+'/'+(r.stable?r.ms:'?')+'/'+(r.lost?'lost':'stop'));
        const hazard=this.side==='both';
        if(!r.stable || r.lost || this.fast || !periodOf(r.ms) || r.intervals.length<4 || r.falls<4 ||
            (r.source!=='CDS2' && r.source!=='Indicators') || (!hazard && this.settings.get('turnSync')===false))return;
        const key=hazard?'_hazardMeasuredMs':'_turnMeasuredMs';
        if(typeof this.settings.set==='function' && Math.abs(periodOf(this.settings.get(key))-r.ms)>=10){
            try{this.settings.set(key,r.ms,'app');}catch(e){ /* session estimate remains usable */ }
        }
    }

    deadline(at){
        const lights=this.control.lights;
        if(lights && lights.turnDeadline)
            lights.turnDeadline(Number.isFinite(at)?lights.now()+(at-this.clock.now()):null);
    }

    stop(explicitOff) {
        // Only a completed directional gesture has an echo. Polling idle
        // values must not keep extending the guard or disable the fallback.
        if (this.side || this.control._away) this.eventSerial++;
        if (explicitOff && this.side && this.side !== 'both' && this.stalkIndex == null)
            this.ignoreStalkUntil = this.clock.now() + ECHO_MS;
        if (this.control._away) {
            this.ignoreStalkUntil = 0;
            this.lastStalk = null;
        }
        this.stalkIndex=null;
        this.overlayHazard=false;
        this.readField=null;
        this.owner=null;
        this.clock.clear(this.timer);
        this.timer = null;
        this.deadline(null);
        this.finishSeries();
        this.side = this.source = null;
        this.fromRead = false;
        this.reader.trackLamp();
        if (this.control._turn) this.control.turn(null);
    }

    // Both subscriptions may echo the same move. The first reporting
    // channel owns the gesture through release. Never infer hazards here.
    stalk(value,index){
        const signal=Stalk.decode(value);
        const raw=value && typeof value==='object'?value.operationColumnStalks:value;
        this.trace.notice('stalk'+index,'code='+(Number.isInteger(raw) && raw>=0 && raw<=255?raw:'?'));
        this.trace.add('stalk'+index,signal?signal.side?(signal.side+(signal.latched?'-hold':'-tap')):'off':'invalid');
        this.monitor.stalkValue(index,signal);
        if(this.control._away || this.reader.closed || this.side==='both' ||
            this.settings.get('turnGlow')!==true)return;
        const group=this.monitor.stalks[index].group;
        if(group && (group.service==='offline'||group.service==='error'))return;
        const now=this.clock.now();
        if(now < this.ignoreStalkUntil)return;
        if(this.side && this.stalkIndex==null){
            // A missing OFF can leave an event-only source selected for a minute.
            // Only a new valid gesture may replace it, never silence or a release.
            const last=Math.max(this.lastDirection,this.rise,this.fall || 0);
            if(!signal || !signal.side || now-last<PRIMARY_FRESH_MS)return;
        }
        if(this.stalkIndex!=null && this.stalkIndex!==index)return;
        if(this.stalkIndex==null && this.lastStalk && index!==this.lastStalk.index &&
            now-this.lastStalk.end<ECHO_MS)return;
        if(!signal){
            if(this.stalkIndex===index)this.stop();
            return;
        }
        if(!signal.side){
            if(this.stalkIndex!==index)return;
            if(this.latched){
                this.lastStalk={index,end:now};
                return this.stop();
            }
            this.released=true;
            return this.refresh();
        }
        if(this.stalkIndex==null || this.side!==signal.side || this.released){
            this.finishSeries();
            this.eventSerial++;
            this.stalkIndex=index;
            this.gesture++;
            this.side=signal.side;
            this.trace.begin(this.gesture,this.side,now,'stalk'+index+(signal.latched?'-hold':'-tap'));
            this.rhythm=new TurnRhythm(this.side,now);
            this.width=null;
            this.rhythm.stalk=true;
            this.owner=this.readField=this.source=this.fall=null;
            this.keys={};
            this.count=0;
            this.fast=this.toggles=this.latched=this.released=false;
            this.period=this.fallback(true,this.settings.get('turnPeriod'));
            this.rise=this.stalkStart=this.lastDirection=now;
            this.fromRead=false;
        }
        if(signal.latched)this.latched=true;
        this.refresh();
        if(signal.latched && this.side===signal.side && this.onMeasure)this.onMeasure(signal.side,this.gesture);
    }

    // Observe the input before any early return. A diagnostic failure cannot
    // prevent the original controller from receiving the message.
    observe(v,i,read) {
        try {
            const dir=i<2;
            const key=dir?directionKey(v,i+1):'statusIndicateDirection';
            const raw=v && typeof v==='object'?v[key]:v;
            const n=typeof raw==='number'?raw:LAMP[raw];
            const side=dir?turnOf(v,key):n===1?'left':n===2?'right':n===3?'both':null;
            const reason=raw==null?'empty':(!dir && n===0 || dir && (raw===0||raw==='BLINKEN_AUS'))?'off':
                !side?'unknown':this.control._away?'away':!dir && !this.side?'lampOnly':'ok';
            const at=this.clock.now();
            const obj=v && typeof v==='object'?v:null;
            const codes=dir?'active='+code(obj?obj[ACTIVE]:v,TURN)+' control='+code(obj && obj[CONTROL_KEY],CONTROL)+
                ' overlay='+code(obj && obj[OVERLAY],TURN):'lamp='+code(raw,LAMP);
            this.trace.notice((read?'sample':'event')+i,codes+' result='+(side || reason)+
                ' held='+Number(!!(this.control.lights && this.control.lights.held))+' away='+Number(!!this.control._away));
            this.trace.add((read?'read':'event')+i,side || reason);
            this.monitor.record(i,v,key,raw,side,reason,at,read);
        }catch(e){ /* keep signal handling independent of the display */ }
    }

    direction(v, field, read) {
        this.observe(v,field===2?1:0,read);
        const selected=directionKey(v,field);
        if (this.control._away || this.reader.closed || v == null || (typeof v === 'object' && v[selected] == null)) return;
        const side = turnOf(v,selected), now = this.clock.now();
        // Light 1 has no overlay field. Its idle echo cannot clear a
        // manual hazard confirmed by Light 2.
        if(this.overlayHazard && field!==2)return;
        if(read && (!this.reader.active() || (this.side && this.stalkIndex==null && this.owner!==field) ||
            (this.eventsAt[field]!=null && now-this.eventsAt[field]<600)))return;
        if(this.stalkIndex!=null && !side)return; // idle or unrelated field
        this.overlayHazard=selected===OVERLAY && side==='both';
        if(side && this.stalkIndex!=null){
            this.stalkIndex=null;
            this.rhythm.stalk=false;
            // Preserve both phases when the primary confirms this same turn.
            // A different side is initialised normally below.
            this.changed=now;
        }
        if(read){
            if(!side)return this.stop(true);
            this.owner=this.readField=field;
            if(side===this.side){
                this.lastDirection=now;
                return this.refresh();
            }
        }else{
            this.eventsAt[field]=now;
            if(!side && field!==this.owner && !(this.side && this.keys[field]!==undefined))return;
            this.eventSerial++;
            this.owner=field;
            this.readField=null;
        }
        if (!side) return this.stop(true);
        const key = JSON.stringify([v.controlIndicateDirection, typeof v==='object'?v.activeFunctionIndicateDirection:v,
            this.overlayHazard?6:null]);
        if (side !== this.side) {
            this.finishSeries();
            this.gesture++;
            this.side = side;
            this.trace.begin(this.gesture,side,now,(read?'read':'event')+(field-1));
            this.rhythm=new TurnRhythm(side,now);
            this.width=null;
            this.source = null;
            this.fromRead = false;
            this.period = this.fallback(false,this.settings.get('turnPeriod'));
            this.rise = now;
            this.toggles = false;
            this.fall = null;
            this.fast = false;
            this.count = 0;
            this.keys = {};
            this.changed = now;
        } else if (this.keys[field] !== undefined && this.keys[field] !== key) {
            this.changed = now; // tap became a held turn; its echo isn't another flash
        }
        if(!read){
            const r=this.rhythm, prev=r.repeat(field,key,now);
            if(prev!==null && now-this.changed>180){
                const same=this.source==='repeat' && r.field===field;
                // The fallback channel must have a fresh, independent interval.
                const unpaired=this.source!=='repeat' && !r.marker && this.count===1 && !this.toggles;
                const missing=this.source && now-this.rise>(unpaired ? 0.8:1.4)*this.period;
                if(!this.source || same || missing){
                    if(!same || prev!==this.rise){
                        this.source=null;
                        r.field=field;
                        this.fromRead=false;
                        this.edge('repeat',prev,false);
                    }
                    this.edge('repeat',now,false);
                }
            }
        }
        this.keys[field] = key;
        this.lastDirection = now;
        this.refresh();
        if(!read && this.side===side && this.onMeasure &&
            (side==='both' ? manual(v[selected]) || (selected===CONTROL_KEY && (v[selected]===8 || v[selected]==='BEIDSEITIGES_BLINKEN_EIN')) :
                [7,8,'DAUERBLINKEN_LINKS','DAUERBLINKEN_RECHTS'].includes(v[ACTIVE])))
            this.onMeasure(side,this.gesture);
    }

    lamp(v, source, read) {
        this.observe(v,source==='CDS2'?3:2,read);
        if (!this.side || v == null || this.control._away || this.reader.closed) return;
        const raw = typeof v === 'object' ? v.statusIndicateDirection : v;
        const n = typeof raw === 'number' ? raw : LAMP[raw];
        if (![0, 1, 2, 3].includes(n)) return;
        // A delayed sample from the previous side cannot re-time this turn.
        const expected = this.side==='left' ? 1 : this.side==='right' ? 2 : 3;
        if (n && n!==expected) {
            if(read)delete this.rhythm.levels[source+'/read'];
            else this.ignoredSource=source;
            return;
        }
        const now = this.clock.now();
        if (!read && this.ignoredSource===source) {
            this.ignoredSource=null;
            if (!n && !this.source) return;
        }
        const flag=v.statusIndicateDirectionStop;
        const marker=flag===1 || flag===2 || flag==='SYNCHRONISATION' || flag==='NEUEN_BLINKTAKT_STARTEN';
        const r=this.rhythm, channel=source+(read?'/read':'/event');
        const prev=r.levels[channel];
        if(!read)delete r.levels[source+'/read'];
        const sameLevel=prev && prev.n===n;
        r.levels[channel]={n,marker,at:sameLevel?prev.at:now,received:now,
            partial:sameLevel?prev.partial:!prev && read && now-r.start>80};
        // Direction may stay constant through a complete cycle. A marker
        // returning to idle ends the marker, not necessarily the light.
        const pulse=!!(n && marker && prev && prev.n===n && !prev.marker);
        if(prev && prev.n===n && !pulse){
            if(!read && now-prev.received<=150)r.echoes++;
            return;
        }
        if(read){
            // Passive reads of a constant value cannot establish a rise.
            if(!this.source || this.source==='repeat'){
                if(n && !pulse)return;
                if(!n){
                    if(!prev || !prev.n || now-prev.at<100 || now-prev.at>.75*this.period)return;
                    this.edge(source,prev.at,false);
                    // The getter may have joined halfway through ON. Honour
                    // the observed OFF, but do not time the truncated cycle.
                    r.partial=prev.partial;
                    this.fromRead=true;
                }
            }
            if(!n && this.source!==source)return;
        }
        // Accept a matching backup rise around the next expected cycle,
        // never a delayed copy of the previous rise or a foreign OFF.
        if (this.source && this.source!=='repeat' && this.source!==source &&
            (!n || now-this.rise < .75*this.period)) return;
        if (n === 0) {
            // The first rise can arrive just before the direction. Use its
            // falling edge only if a plausible lit interval has elapsed.
            if (!this.source && now - this.rise >= 100 && now - this.rise <= 0.75 * this.period) {
                this.edge(source, this.rise, false);
            }
            if (this.source !== source || this.fall !== null) return;
            const duration=now-this.rise;
            if(duration<Math.min(100,.3*this.period)){
                r.echoes++;
                return;
            }
            this.rhythm.falls++;
            if (duration>=.2*this.period && duration<=.75*this.period) this.width=duration;
            this.fall = now;
            this.toggles = true;
        } else {
            const fast = v.frequencyIndicateDirection === 2 || v.frequencyIndicateDirection === 'DEFEKT_MINUS_BLINKTAKT';
            if(r.partial && source===this.source && this.fall!==null){
                if(now-this.fall<100)return;
                this.source=null;
            }
            if (source === this.source && fast === this.fast) {
                const gap = now - this.rise;
                if(gap<(fast?230:480)){
                    r.rejected++;
                    return;
                }
            }
            // A stream that exposes a periodic marker can be timed even
            // when its side field never changes between flashes.
            this.edge(source, now, fast);
            if(marker)this.rhythm.marker=true;
            this.fromRead=!!read;
        }
        r.read=this.fromRead;
        // A polled edge can be the only OFF between two identical ON
        // notifications (or vice versa). Allow a resumed event to win.
        if(read && r.levels[source+'/event'] && r.levels[source+'/event'].n!==n)
            delete r.levels[source+'/event'];
        if(!read)this.lastLampEvent=now;
        this.trace.add('lamp',n?'on':'off');
        this.refresh();
    }

    edge(source, now, fast) {
        const dt = now - this.rise;
        const reset=this.source!==source || this.fast!==fast;
        const valid=dt>=(fast?230:480) && dt<=(fast?550:1100);
        const r=this.rhythm;
        r.rise(reset,dt,valid);
        // Getter sampling quantises rising edges. Average the elapsed
        // time across complete, consistent cycles instead of rounding
        // the saved period to a multiple of the polling interval.
        if(r.stable && this.fromRead && r.intervals.length>=4){
            const series=r.intervals.slice(-8);
            if(series.every(t=>Math.abs(t-r.ms)<=Math.max(55,r.ms*.09)))
                r.ms=Math.round(series.reduce((a,b)=>a+b,0)/series.length);
        }
        r.source=source;
        if(reset) {
            r.partial=false;
            r.marker=false;
            r.read=false;
            this.count = 0;
            this.toggles = false;
            this.periodKnown=false;
            this.width = null;
            this.period = this.fallback(this.stalkIndex!=null,this.settings.get('turnPeriod')) / (fast ? 2 : 1);
            this.control.log.info('turn: timing from ' + source + (fast ? ' (fast)' : ''));
        }else if(valid){
            this.periodKnown=true;
            if(r.stable || this.count===1)this.period=r.ms;
            if(!fast && r.stable && this.side==='both' && source!=='repeat')this.hazardPeriod=this.period;
            if(!fast && r.stable && this.side!=='both'){
                this.normal=this.period;
                if(source!=='repeat')this.learned=Math.round(this.period);
            }
        }else{
            this.periodKnown=false;
            this.count=0;
        }
        this.count++;
        this.trace.add(source,r.stable?r.ms:'?');
        this.source = source;
        this.fast = fast;
        this.rise = now;
        this.fall = null;
    }

    // The preview and the writer share one timeline. Once the lamp sends
    // transitions, a missing rise cannot start another estimated flash.
    phaseAt(now, adjustment, period) {
        const p = period || this.period, limit = Math.floor(p/3);
        const shift = Math.min(limit, Math.max(-limit, shiftOf(adjustment)));
        const start = this.rise + shift, half = p/2;
        if (now < start) return { lit:false, next:start };
        if (!this.source) {
            const step = Math.floor((now-start)/half);
            return { lit:step%2===0, next:start+(step+1)*half };
        }
        // A live OFF takes precedence. Give the first normal ON time to
        // supply it. Rise-only streams use half a cycle thereafter.
        const paired = this.toggles || (this.count===1 && !this.fast && !this.rhythm.marker && this.source!=='repeat');
        const width = paired ? (shift<0 ? this.width || half : .75*p) : half;
        const end = Math.min(start+width, this.fall===null ? Infinity : this.fall+shift);
        if (now < end) return {lit:true,next:end};
        if (shift<0 && (this.count>=2 || this.toggles)) {
            const early=start+p, guard=this.rise+p+Math.min(120,p/4);
            if (now<guard) return {lit:now>=early,next:now>=early?guard:early};
        }
        return {lit:false,next:Infinity};
    }

    fallback(stalk, period) {
        if(this.side==='both')return this.hazardPeriod || this.learned || DEFAULT_MS;
        return periodOf(period) || this.learned || (stalk ? Stalk.cycle : this.normal);
    }

    // One deadline, recomputed from the latest edge. Late callbacks skip obsolete phases.
    refresh() {
        this.clock.clear(this.timer);
        this.timer = null;
        if (!this.side) return;
        const s = this.settings, now = this.clock.now();
        if (!this.source) {
            this.period=this.fallback(this.stalkIndex!=null,s.get('turnPeriod'));
            this.rhythm.estimate=this.period;
            this.rhythm.saved=this.side==='both'?!!(this.hazardPeriod||this.learned):
                !periodOf(s.get('turnPeriod')) && !!this.learned;
        }
        const p = this.period;
        const enabled = s.get('turnGlow') === true || (this.side === 'both' && s.get('hazardRed') === true);
        const hazard=this.side==='both';
        const sync = hazard || s.get('turnSync') !== false;
        let expires = sync && this.source ? this.rise + p * 1.7 : Math.max(this.lastDirection, this.rise) + DIRECTION_TIMEOUT;
        if(this.stalkIndex!=null){
            if(!enabled || this.reader.closed)return this.stop();
            // A negative phase adjustment must not start a fourth flash.
            const advance=sync?Math.min(0,shiftOf(s.get('turnShift'))):0;
            expires=Math.min(expires,this.stalkStart+(this.latched?DIRECTION_TIMEOUT:3*(sync?p:DEFAULT_MS)+advance));
        }
        if(this.readField)expires=Math.min(expires,this.lastDirection+PRIMARY_FRESH_MS);
        if (now >= expires || this.control._away){
            if(this.source && now>=this.rise+p*1.7)this.rhythm.lost=true;
            return this.stop();
        }
        const state = sync && enabled ? this.phaseAt(now,hazard?0:s.get('turnShift')) : null;
        const phase = state ? state.lit : undefined;
        const next = state ? state.next : expires;
        // The writer uses wall time, BMW arrivals use a monotonic clock.
        // Reserve capacity for a plausible next edge without generating it.
        let due=next;
        if(state && this.source){
            const predicted=this.rise+(phase?(this.width || p/2):p);
            if(predicted>now)due=Math.min(due,predicted);
        }
        this.deadline(state?Math.min(due,expires):null);
        if (this.control._turn !== this.side || this.control._turnPhase !== phase) {
            this.trace.add('phase',phase===undefined?'free':+phase);
            this.control.turn(this.side, phase);
        }
        this.timer = this.clock.set(() => this.refresh(), Math.max(1, Math.ceil(Math.min(next, expires) - this.clock.now())));
        this.reader.trackLamp();
    }
}

module.exports = { TurnSync, shiftOf, periodOf };
