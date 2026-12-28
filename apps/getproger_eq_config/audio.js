'use strict';
const C = require('./controls');
const COMMAND = 'org.genivi.am.commandinterface.CommandControl';
const CAREQ = 'de.bmw.infotainment.am.carequalizing.CarSpecificEqualizingData';

function checked(reply) {
    // Native signal wrappers may expose the success enum as numeric 0 or textual E_OK.
    if (!reply || (reply.amError !== 0 && reply.amError !== 6 && reply.amError !== 'E_OK')) {
        const code = reply ? reply.amError : undefined;
        const known = C.rawValue(code) ||
            typeof code==='string' && /^(?:-?\d{1,5}|E_[A-Z0-9_]{1,28})$/.test(code);
        throw Object.assign(Error('Audio-Manager: ' + (known ? 'Fehler '+code : 'keine gültige Antwort')),
            {audioReason:known ? 'am:'+code : 'reply'});
    }
    return reply;
}
function array(reply, key) {
    checked(reply);
    if (!Array.isArray(reply[key])) throw Object.assign(Error('Audio-Antwort enthält keine Werteliste: ' + key), {audioReason:'list'});
    if (reply[key].some(p=>!p || typeof p!=='object')) throw Object.assign(Error('Ungültige Audiowerte.'), {audioReason:'invalid'});
    return reply[key];
}

function reason(e, connecting) {
    const timeout = /e?timed?[ _-]?out/i.test(String(e && e.code)+' '+String(e && e.message || e));
    if (connecting) return timeout ? 'connectTimeout' : 'connect';
    return e && e.audioReason || (timeout ? 'timeout' : 'read');
}

class Audio {
    constructor(signals, log, requiredCar) {
        this.signals = signals; this.log = log; this.command = null; this.car = {};
        this.requiredCar = requiredCar || [];
        this.errors = []; this.last = null; this.onChange = null; this.writing = false; this.reading = null;
        this.ready = false; this.connecting = null;
    }
    note(e) { const s = String(e && e.message || e); this.errors.push(s); this.errors = this.errors.slice(-12); this.log.warn(s); }
    async call(p, name, args) { return checked(await this.signals.call(p, name, args || {}, 2000)); }
    async connect() {
        if (this.connecting) return this.connecting;
        this.connecting = this._connect().then(() => { this.connecting = null; }, (e) => { this.connecting = null; throw e; });
        return this.connecting;
    }
    async _connect() {
        if (!this.command) {
            try {
                this.command = await this.signals.proxy(COMMAND, '1');
                this.pendingPrimary = typeof this.command.isAvailable === 'function';
                for (const name of ['mainSinkSoundPropertyChanged', 'systemPropertyChanged']) {
                    if (this.signals.on) await this.signals.on(this.command, name,
                        event => this.changed(name==='mainSinkSoundPropertyChanged' ? event : null),
                        this.log).catch((e) => this.note(e));
                }
            } catch (e) { this.commandError=e; this.note(e); }
        }
        this.ready = true;
    }
    // Proxy construction can finish before the service is announced. Only gate
    // the initial read, never the writes or their confirmation/rollback paths.
    async waitForPrimary(active) {
        if (!this.pendingPrimary || !active()) return 0;
        const start=process.hrtime();
        let elapsed=0;
        while (!this.command.isAvailable()) {
            if (elapsed>=300) {
                this.log.warn('audio: primary service unavailable after 300 ms');
                // Preserve the full snapshot path for separately bound controls.
                return elapsed;
            }
            await new Promise(resolve=>setTimeout(resolve,5));
            if (!active()) return elapsed;
            const d=process.hrtime(start);
            elapsed=Math.round(d[0]*1000+d[1]/1e6);
        }
        this.pendingPrimary=false;
        return elapsed;
    }
    changed(event) {
        const active=this.feedback, point=event && event.soundProperty;
        if (active && point && event.sinkID===1 && point.type===active.type && point.value===active.value) {
            active.seen=true;
            if (active.wake) active.wake();
        }
        if (this.onChange) this.onChange();
    }
    // Install the listener before sending. A broadcast can prompt a fresh read,
    // never confirm a write. Keep the original slow-provider retries intact.
    async writeConfirmed(type,value,write,confirmed) {
        if (this.feedback) throw Error('busy');
        const pending=this.feedback={type,value,seen:false,wake:null};
        try {
            await write();
            if (await confirmed()) return;
            if (!pending.seen) await new Promise(resolve=>{
                const done=()=>{
                    clearTimeout(timer);
                    pending.wake=null;
                    resolve();
                };
                const timer=setTimeout(done,8);
                pending.wake=done;
            });
            if (await confirmed()) return;
            for (const delay of [30,60,90,180]) {
                await new Promise(resolve=>setTimeout(resolve,delay));
                if (await confirmed()) return;
            }
            throw Error('unconfirmed');
        } finally { this.feedback=null; }
    }
    async snapshot(primaryComplete) {
        // A diagnostic capture always needs its own full read after a normal poll.
        if (this.reading) {
            if (this.policy===primaryComplete) return this.reading;
            await this.reading.catch(()=>{});
            return this.snapshot(primaryComplete);
        }
        this.policy=primaryComplete;
        this.reading = this._snapshot(primaryComplete).then((s) => { this.last = s; this.reading = null; return s; }, (e) => { this.reading = null; throw e; });
        return this.reading;
    }
    async _snapshot(primaryComplete) {
        const points = [], errors = [], scopes = [], reasons = {};
        const failed = (scope,e,connecting) => {
            reasons[scope]=reason(e,connecting);
            errors.push(scope+': '+reasons[scope]);
        };
        const attempt = async (scope, fn) => {
            try { const p = await fn(); C.index(p); points.push.apply(points, p); scopes.push(scope); }
            catch (e) { failed(scope,e); }
        };
        if (this.command) {
            await attempt('system', async () => array(await this.call(this.command, 'getListSystemProperties'), 'listSystemProperties')
                .map((p) => ({ kind: 'system', entity: 0, key: p.type, value: p.value })));
            try {
                const sinks = array(await this.call(this.command, 'getListMainSinks'), 'listMainSinks');
                if (sinks.length > 100) throw new Error('Zu viele Audioausgänge.');
                for (const sink of sinks) {
                    if (!Number.isInteger(sink.sinkID) || sink.sinkID < 1 || sink.sinkID > 65535) continue;
                    await attempt('sink:' + sink.sinkID, async () => array(await this.call(this.command, 'getListMainSinkSoundProperties', { sinkID: sink.sinkID }), 'listSoundProperties')
                        .map((p) => ({ kind: 'sink', entity: sink.sinkID, key: p.type, value: p.value, name: String(sink.name || '').slice(0, 80) })));
                }
            } catch (e) { failed('sinks',e); }
        } else failed('sinks',this.commandError,true);
        const index=C.index(points);
        if (!primaryComplete || this.requiredCar.length || !primaryComplete(index)) {
            for (const entity of [1,2]) {
                const scope='car:'+entity;
                if (!this.car[entity]) {
                    try {
                        this.car[entity]=await this.signals.proxy(CAREQ,String(entity));
                    } catch (e) {
                        // Missing optional instances are only relevant to explicit
                        // diagnostics or to a control actually bound to that instance.
                        if (!primaryComplete || this.requiredCar.includes(entity)) failed(scope,e,true);
                        continue;
                    }
                    if (this.requiredCar.includes(entity) && this.signals.on) {
                        try { await this.signals.on(this.car[entity],'eqDataChanged',()=>this.changed(),this.log); }
                        catch (e) { this.note(e); }
                    }
                }
                await attempt(scope, async () => array(await this.call(this.car[entity], 'getAllEQData'), 'eqDataSetArray')
                    .map(p=>({kind:'car',entity,key:p.key,value:p.data})));
            }
        }
        return { at: Date.now(), points, scopes, errors, reasons };
    }
    async writePoint(b, value) {
        if (!C.validBinding(b) || !C.rawValue(value) || value < b.low || value > b.high) throw new Error('Wert außerhalb des gelernten Bereichs.');
        if (b.kind === 'car') {
            if (!this.car[b.entity]) throw new Error('Audio-Schnittstelle nicht verbunden.');
            return this.call(this.car[b.entity], 'setEQData', { eqData: value, eqKey: b.key });
        }
        if (!this.command) throw new Error('Audio-Manager nicht verbunden.');
        return b.kind === 'system' ? this.call(this.command, 'setSystemProperty', { property: { type: b.key, value } })
            : this.call(this.command, 'setMainSinkSoundProperty', { sinkID: b.entity, soundProperty: { type: b.key, value } });
    }
    async readBinding(b, guard) {
        if (b.kind === 'car') {
            const r = await this.call(this.car[b.entity], 'getEQData', { eqKey: b.key });
            if (!C.rawValue(r.eqData)) throw new Error('Ungültiger Rücklesewert.');
            if (guard) await guard();
            return r.eqData;
        }
        const r = b.kind === 'system' ? await this.call(this.command, 'getListSystemProperties')
            : await this.call(this.command, 'getListMainSinkSoundProperties', { sinkID: b.entity });
        const rows = array(r, b.kind === 'system' ? 'listSystemProperties' : 'listSoundProperties');
        if (guard) await guard(b.kind==='sink' && b.entity===1 ? rows : null);
        const found = rows.filter((p) => p.type === b.key);
        if (found.length !== 1 || !C.rawValue(found[0].value)) throw new Error('Regler nicht mehr vorhanden.');
        return found[0].value;
    }
    async verify(b, expected, guard) {
        let last;
        for (let i = 0; i < 3; i++) {
            if (i) await new Promise((resolve) => setTimeout(resolve, 180));
            last = await this.readBinding(b,guard);
            if (last === expected) return;
        }
        throw new Error('Rücklesen weicht ab: erwartet ' + expected + ', erhalten ' + last);
    }
    // On the observed BMW output one reply covers every control and the profile.
    // Each verified reply is the preflight for the next serial write.
    async applyPrimary(bindings, draft, base, allowed, guard, prior, originals, attempted) {
        const want=Object.assign({},prior), fields=Object.keys(want);
        const ids=Object.keys(draft);
        for (const id of ids) {
            if (prior[id]!==base[id]) throw Error('external');
            originals[id]=prior[id];
        }
        const check=async changed=>{
            if (!allowed()) throw Error('interrupted');
            const index=await guard();
            if (!allowed()) throw Error('interrupted');
            let pending=false;
            for (const id of fields) {
                const raw=index[bindings[id].id].value;
                if (raw===want[id]) continue;
                if (id!==changed || raw!==originals[id]) throw Error('external');
                pending=true;
            }
            return !pending;
        };
        await check();
        for (const id of ids) {
            if (want[id]===draft[id]) continue;
            if (!allowed()) throw Error('interrupted');
            attempted.push(id);
            want[id]=draft[id];
            await this.writeConfirmed(bindings[id].key,draft[id],
                ()=>this.writePoint(bindings[id],draft[id]),()=>check(id));
        }
    }
    async apply(bindings, draft, base, allowed, guard, confirm, primary) {
        if (this.writing) throw new Error('Übernahme läuft bereits.');
        const ids = Object.keys(draft), seen = {};
        if (!ids.length) return { count: 0 };
        for (const id of ids) {
            const b = bindings[id], value = draft[id];
            if (!C.validBinding(b) || b.control !== id || seen[b.id] || !C.rawValue(value) || value < b.low || value > b.high || !C.rawValue(base[id])) throw new Error('Ungültige Reglerzuordnung oder Werte.');
            seen[b.id] = true;
        }
        this.writing = true;
        const originals = {}, attempted = [];
        try {
            if (primary) {
                await this.applyPrimary(bindings,draft,base,allowed,guard,primary,originals,attempted);
                await confirm();
                return {count:attempted.length};
            }
            // Validate every target and check external edits before the first mutation.
            for (const id of ids) {
                const b = bindings[id], raw = await this.readBinding(b,guard);
                if (raw < b.low || raw > b.high || raw !== base[id]) throw new Error('Klang wurde außerhalb der App verändert. Neu lesen und erneut einstellen.');
                originals[id] = raw;
            }
            for (const id of ids) {
                const live = await this.readBinding(bindings[id],guard);
                if (live === draft[id]) continue;
                if (live !== originals[id]) throw Error('Данные BMW изменились');
                if (allowed && !allowed()) throw new Error('Экран закрыт или данные устарели');
                attempted.push(id); // A timed-out write might still have reached the provider.
                await this.writePoint(bindings[id], draft[id]);
                await this.verify(bindings[id], draft[id],guard);
            }
            // Recheck the entire set: a later write can modify an earlier coupled property.
            for (const id of ids) await this.verify(bindings[id], draft[id],guard);
            if (confirm) await confirm();
            return { count: attempted.length };
        } catch (e) {
            const failed = [];
            for (const id of attempted.slice().reverse()) {
                try {
                    const live = await this.readBinding(bindings[id],guard);
                    if (live === originals[id]) continue;
                    if (live !== draft[id] || (allowed && !allowed())) throw Error('Возврат прерван');
                    await this.writePoint(bindings[id], originals[id]);
                    await this.verify(bindings[id], originals[id],guard);
                }
                catch (restoreError) { failed.push(id); this.note(restoreError); }
            }
            for (const id of attempted.length ? ids : []) {
                try { await this.verify(bindings[id], originals[id],guard); }
                catch (restoreError) { if (failed.indexOf(id) < 0) failed.push(id); this.note(restoreError); }
            }
            const error = new Error(String(e.message || e) + (attempted.length ? failed.length ? ' Wiederherstellung unbestätigt: ' + failed.join(', ') : ' Vorherige Werte wiederhergestellt.' : ''));
            error.rollbackFailed = failed; this.note(error); throw error;
        } finally { this.writing = false; }
    }
}
module.exports = { Audio, COMMAND, CAREQ, checked };
