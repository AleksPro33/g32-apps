'use strict';

// Keep only the allow-listed, decoded scalar. The car supplies the full
// structure even when only one member is needed (notably FrontCCU).
const vehicle = 'de.bmw.infotainment.vehicle.';
const climate = 'de.bmw.infotainment.climate.Climate';
const light = 'de.bmw.body.Light';
const channels = [], decoders = {};
function channel(key,label,iface,field,decode) {
    channels.push(Object.freeze({key,label,iface,field}));
    decoders[key] = decode;
}
const own = (v,k) => Object.prototype.hasOwnProperty.call(v,k);
function member(v,k) {
    return v && typeof v === 'object' && own(v,k) ? v[k] : undefined;
}
function enumeration(v,table) {
    if (typeof v !== 'string' && !Number.isInteger(v)) return null;
    return own(table,v) ? table[v] : null;
}
channel('speed','Скорость',vehicle+'Vehicle2','statusCarSpeed2',v => {
    const raw = member(v,'speedVehicleCentreOfGravity');
    return Number.isInteger(raw) && raw >= 0 && raw < 65535 ? raw / 64 : null;
});

// Same seat names and STUFE encoding as g32_comfort/monitor.js. Reject
// ambiguous lists, including a reading wrapped under a different seat.
function seat(field,value) {
    const alias = field.replace('Heating','Heater');
    let budget = 32, count = 0, answer = null;
    function visit(v,key,depth) {
        if (--budget < 0 || depth > 5) { budget = -1; return; }
        if (v !== null && typeof v === 'object') {
            const names = Object.keys(v);
            if (names.length > 16) { budget = -1; return; }
            for (const k of names) {
                if (budget < 0) break;
                if (/^statusSeat/.test(k) && k !== field && k !== alias) continue;
                visit(v[k],k,depth+1);
            }
        } else if (!depth || key === field || key === alias || key === 'level') {
            count++;
            if (Number.isInteger(v) && v >= 0 && v <= 3) answer = v;
            if (typeof v === 'string' && /^(STUFE_)?[0-3]$/.test(v)) answer = Number(v.slice(-1));
        }
    }
    visit(value,'',0);
    return count === 1 && budget >= 0 ? answer : null;
}
const seats = {DR:'водителя',PS:'пассажира',DRR:'сзади слева',PSR:'сзади справа'};
for (const kind of ['heat','vent']) {
    const heat = kind === 'heat';
    for (const side of Object.keys(seats)) {
        if (!heat && side.length > 2) continue;
        const field = (heat ? 'statusSeatHeating' : 'statusSeatClimate') + side;
        channel(kind+side,(heat ? 'Подогрев ' : 'Вентиляция ')+seats[side],climate,field,v => seat(field,v));
    }
}

// ambient_config/turn-sync.js: active function and control have different
// number spaces. 0 = off, 1 = left, 2 = right, 3 = both. Keep sources apart.
const active = {
    0:0,1:3,6:3,7:1,8:2,9:1,10:2,12:3,13:3,16:3,18:1,19:2,20:1,21:2,22:1,23:2,24:3,25:3,
    BLINKEN_AUS:0,DAUERBLINKEN_LINKS:1,TIPPBLINKEN_LINKS:1,DAUERBLINKEN_RECHTS:2,TIPPBLINKEN_RECHTS:2,
    WARNBLINKEN_MANUELL:3,CRASH_BLINKEN:3,AUFFAHRWARNBLINKEN:3,WARNBLINKEN_NACH_GEFAHRENBREMSUNG:3,
    FAS_WARNBLINKEN_AUSPRAEGUNG_1:3,FAS_WARNBLINKEN_AUSPRAEGUNG_2:3,FAS_WARNBLINKEN_AUSPRAEGUNG_3:3,
    FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS:1,FAS_RICHTUNGSBLINKEN_MIDPRIO_LINKS:1,FAS_RICHTUNGSBLINKEN_HIGHPRIO_LINKS:1,
    FAS_RICHTUNGSBLINKEN_LOWPRIO_RECHTS:2,FAS_RICHTUNGSBLINKEN_MIDPRIO_RECHTS:2,FAS_RICHTUNGSBLINKEN_HIGHPRIO_RECHTS:2
};
const control = {
    0:0,1:1,2:2,3:1,4:2,8:3,DAUER_BLINKEN_LINKS_EIN:1,TIPP_BLINKEN_LINKS_EIN:1,
    DAUER_BLINKEN_RECHTS_EIN:2,TIPP_BLINKEN_RECHTS_EIN:2,BEIDSEITIGES_BLINKEN_EIN:3
};
function direction(v) {
    const code = member(v,'activeFunctionIndicateDirection');
    return code == null ? enumeration(member(v,'controlIndicateDirection'),control) : enumeration(code,active);
}
function stalk(v) {
    const code = typeof v === 'number' ? v : member(v,'operationColumnStalks');
    return code === 0 ? 0 : code === 1 || code === 2 ? 2 : code === 4 || code === 8 ? 1 : null;
}
channel('turn','Поворотники 1',light,'StatusFunctionsIndicators',direction);
channel('turn2','Поворотники 2',light,'StatusFunctionsIndicators2',direction);
channel('stalk','Рычаг поворота 1',light,'IndicatorSteeringColumn',stalk);
channel('stalk2','Рычаг поворота 2',light,'IndicatorSteeringColumnComplete',stalk);
channel('lamps','Лампы поворота',vehicle+'CDS2','statusIndicate',v =>
    enumeration(member(v,'statusIndicateDirection'),{0:0,1:1,2:2,3:3,BEIDE_BLINKER_AUS:0,BLINKER_LINKS_EIN:1,BLINKER_RECHTS_EIN:2,BEIDE_BLINKER_EIN:3}));
channel('msa','Старт-стоп',vehicle+'CDS2','statusPushButtonMSA2',v =>
    enumeration(member(v,'statusFunctionMSA'),{0:0,1:1,MSA_AKTIVIERT:1,MSA_DEAKTIVIERT:0}));
channel('brake','Стояночный тормоз',vehicle+'CDS','statusHandBrake',v =>
    enumeration(member(v,'statusContactHandBrake'),{1:0,2:1,HANDBREMSE_GELOEST:0,HANDBREMSE_ANGEZOGEN:1}));
channel('knob','Кнопка iDrive','de.bmw.infotainment.controlelements.FrontCCU','statusRotaryEncoderState',v =>
    enumeration(member(v,'frontRotaryEncoderPushButton'),{0:0,1:1,2:2,KEINE_BETAETIGUNG:0,DREHGEBER_KURZ_GEDRUECKT:1,DREHGEBER_LANG_GEDRUECKT:2}));
Object.freeze(channels);

function create(signals,onValue,onState,extra,onUnknownStalk) {
    let current = null, released = Promise.resolve();
    const close = sub => Promise.resolve().then(() => sub.shutdown()).catch(() => {});
    async function watch(s,iface) {
        if (current !== s) return;
        const rows = {}, handlers = {};
        const cbs=iface==='de.bmw.infotainment.KombiInterface_2';
        let fields, blocked = null,revision=0;
        try { fields = signals.loadConfig(iface).fields; } catch (_) { fields = null; }
        function state(row,code) {
            if (current !== s || row.status === code) return;
            row.status = code;
            onState(row.key,code);
        }
        for (const c of s.channels) {
            if (c.iface !== iface) continue;
            const row = {key:c.key, subscription:'waiting'};
            const def = fields && fields[c.field];
            if (!def || (!cbs&&def.getter && !def.notifier)) {
                state(row,'missing');
                continue;
            }
            (rows[c.field] || (rows[c.field]=[])).push(row);
            state(row,'waiting');
            const previous=handlers[c.field];
            handlers[c.field] = value => {
                revision++;
                if(previous)previous(value);
                if (current !== s || blocked) return;
                let n;
                try { n = (c.decode||decoders[c.key])(value); } catch (_) { n = null; }
                if (!Number.isFinite(n) || (c.decode ? n<c.min||n>c.max : n<0||n>65535)) {
                    if (onUnknownStalk && (c.key==='stalk'||c.key==='stalk2')) {
                        let code;
                        try { code=typeof value==='number'?value:member(value,'operationColumnStalks'); }
                        catch (_) { code=null; }
                        if (Number.isInteger(code)) onUnknownStalk(c.key,code);
                    }
                    row.last = undefined;
                    return state(row,'invalid');
                }
                state(row,'listening');
                if (current !== s || (c.key === 'knob' && row.last === n)) return;
                row.last = n;
                onValue(c.key,n);
            };
        }
        if (current !== s || !Object.keys(rows).length) return;
        function onService(code) {
            if (current !== s || code === 'unknown') return;
            const next = code === 'error' || code === 'offline' ? code : null;
            if (next === blocked) return;
            blocked = next;
            revision++;
            for (const field of Object.keys(rows)) for(const row of rows[field]) {
                row.last = undefined;
                state(row,blocked || row.subscription);
            }
        }
        function onSubscription(field,code) {
            if (current !== s || !own(rows,field)) return;
            for(const row of rows[field]){
                row.subscription = code === 'ok' ? 'listening' : code === 'skipped' ? 'missing' :
                    code === 'failed' ? 'error' : 'waiting';
                if (!blocked && row.status !== 'invalid') state(row,row.subscription);
            }
        }
        try {
            const sub = await signals.watch(iface,'1',handlers,null,{manualRead:true,onService,onSubscription});
            if (!sub || sub.error) onService('error');
            if (sub && sub.shutdown) {
                if (current !== s) return close(sub);
                s.subs.push(sub);
                const field='cbsDataServiceList';
                if(cbs&&handlers[field]&&fields[field].getter&&sub.proxy){
                    // The list may not change all trip. Read once on entering
                    // Brakes or after wake. Never replace a newer notification.
                    s.refresh=async visible=>{
                        if(blocked||!visible()||current!==s||sub.available===false)return false;
                        const token=++revision;
                        try{
                            const value=await sub.proxy.getValue(field,3000);
                            if(token===revision&&current===s&&visible())handlers[field](value);
                        }catch(_){
                            if(token===revision&&current===s&&visible())for(const row of rows[field])state(row,'error');
                        }
                        return true;
                    };
                }
            }
        } catch (_) { onService('error'); }
    }
    function start() {
        if (current) return current.ready;
        const s = current = {subs:[],channels:extra?channels.concat(extra()):channels};
        const ifaces = Array.from(new Set(s.channels.map(c => c.iface)));
        s.ready = released.then(() => Promise.all(ifaces.map(iface => watch(s,iface))));
        return s.ready;
    }
    function stop() {
        const s = current;
        if (!s) return released;
        current = null;
        // Already active interfaces can be closed while a slower watch is
        // still starting. A late proxy closes itself before the next start.
        released = Promise.all([s.ready].concat(s.subs.map(close)));
        return released;
    }
    function refreshBrakes(visible){
        const s=current;
        if(s)return s.ready.then(()=>{if(current===s&&s.refresh)return s.refresh(visible);});
    }
    return {start,stop,refreshBrakes};
}
module.exports = {create,channels};
