'use strict';
const mgu = require('./kit/mgu');
const C = require('./controls');
const M = require('./profile-model');
const {Audio} = require('./audio');
const {Storage} = require('./storage');
const {ProfileStore} = require('./profile-store');
const Tabs = require('./tabs');
const view = require('./view');
const Pictures = require('./pictures');
const Observed = require('./observed-controls');
const Studio = require('./studio');
const {Diagnostic, explain} = require('./debug');
const BMW = require('./bmw');
const EQ = M.controls, ALL = Studio.keys;
const REFRESH = 5000, EXPIRE = 15000;
const mode = (v) => v === 'stereo' ? 'stereo' : 'extended';

let remote;
const startup=mgu.run({ completeConfigState:true, localStatusOnly:true, localSdkNotices:true,
    optionalSettingsButton:true, waitForActive:true,
    beforeSdkStart(base) {
        remote=require('./remote').prepare(base,process.argv);
    },
    start(ctx) {
    const {ui, settings, log} = ctx;
    if (ctx.display) {
        ctx.display.controllerReconnectInfo=true;
        ctx.display.theme=()=>view.palette(ctx.theme());
        Pictures.quietPress(ctx.display);
    }
    const legacy = new Storage(ctx.dataDir, log);
    let profiles, memory, partialMemory, toneMemory, history;
    try { history = new BMW.History(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    try { toneMemory = new Studio.Memory(ctx.dataDir, true); } catch (e) { log.warn(String(e)); }
    try { memory = new Studio.Memory(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    try { partialMemory = new Studio.Memory(ctx.dataDir,'partial'); } catch (e) { log.warn(String(e)); }
    try { profiles = new ProfileStore(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    const bindings = Object.assign({}, Observed.bindings(), legacy.state.bindings);
    const requiredCar=ALL.map(id=>bindings[id]).filter(b=>b.kind==='car').map(b=>b.entity);
    const audio = new Audio(ctx.signals, log, requiredCar);
    // A previous manual EQ mapping must never send a normalized value to the profile selector.
    const conflict = Object.keys(bindings).some(id=>bindings[id].id==='sink:1:37');
    const names = M.names.filter((n) => n !== 'Settings');
    const s = {audioType: mode(settings.get('audioType')), names, profiles: !!profiles,
        tab: 'Studio', voiced: false, page: 0, arm: null, slots: memory && memory.slots, editing: null, targets: [],
        toneSlots: toneMemory && toneMemory.slots, surroundReason: '', current: {}, ticks: {}, draft: {}, base: {}, errors: 0, age: null, writing: false,
        bmw:null, bmwLayout:false, switching:null, previous:null, history:!!history, undoUntil:0,
        reading: false, note: '', error: false, blocking: !!legacy.error || conflict};
    if (s.audioType === 'stereo') s.tab = 'Scene';
    let loop, stamp = null, last = null, serial = 0, drag = null, eventTimer, panic = false, refreshing;
    let steps = [];
    const bank = () => Studio.quickMode(s.ticks)==='tone' ? partialMemory : memory;
    let profileDetected=false;
    function showBank(storage) {
        s.slots=storage && storage.slots;
        s.slotProfiles=storage ? storage.slotProfiles : {};
        s.needsProfile=Studio.quickMode(s.ticks)==='tone' &&
            !!(profileDetected || s.bmwLayout || Object.keys(s.slotProfiles).length);
    }
    showBank(memory);
    const profileId = () => s.bmw ? s.bmw.id : null;
    const undoMatches = u => u && profileId() === u.profile &&
        Object.keys(u.after).every(id => s.current[id] === u.after[id]);
    const visible = () => !(ctx.app && ctx.app.shuttingDown) && ui.isVisible('MAIN') && (!ui.hasFocus || ui.hasFocus('MAIN')) &&
        !panic && !(ctx.display && ctx.display.sheet);
    const kick = () => { if (loop) loop.kick(); };
    const note = (text, error, confirmed) => {
        s.note = text; s.error = !!error; s.confirmed=confirmed; kick();
    };
    const age = () => stamp === null ? Infinity : Date.now() - stamp;
    const fresh = () => age() >= 0 && age() < EXPIRE;
    const editable = () => !s.diag && visible() && fresh() && !s.writing && !s.blocking;
    function discard(keepSelection) {
        s.draft = {}; s.base = {}; s.arm = null; drag = null;
        if (!keepSelection) s.editing = null;
    }
    function invalidate() {
        steps = [];
        s.bmw=null; s.previous=null;
        stamp = null; s.current = {}; s.ticks = {}; s.surroundReason = ''; discard();
    }
    const ids = ALL.filter((id) => C.validBinding(bindings[id]) && bindings[id].control === id);
    const primaryBindings=ids.length===ALL.length && ids.every(id=>bindings[id].kind==='sink' && bindings[id].entity===1);
    const observed=primaryBindings && ids.every(id=>bindings[id].source==='observed-v1');
    const directReady=()=>observed && !s.blocking && s.bmw && s.bmw.guard && Studio.quickMode(s.ticks)==='tone';
    function controls(points) {
        const current = {}, ticks = {};
        for (const id of ids) {
            const b = bindings[id], p = points[b.id];
            if (!p || ids.some((key) => key !== id && bindings[key].id === b.id)) continue;
            const n = C.normalized(b, p.value);
            if (n === null || (id === 'surround' && ![0, 1].includes(p.value))) continue;
            current[id] = p.value;
            ticks[id] = id === 'surround' ? !!p.value : Math.round(n * (id === 'surroundLevel' ? 2 : 10));
        }
        return {current,ticks};
    }
    function primaryComplete(points) {
        if (s.blocking || !primaryBindings) return false;
        const mode=Studio.quickMode(controls(points).ticks);
        if (mode==='full') return true;
        const profile=mode==='tone' && BMW.inspect(points);
        return !!(profile && profile.guard);
    }
    function accept(shot, started) {
        const points=shot.index || C.index(shot.points), {current,ticks}=controls(points);
        const b = bindings.surround;
        if ('surround' in ticks) s.surroundReason = '';
        else if (!ids.includes('surround') || ids.some(id => id !== 'surround' && bindings[id].id === b.id))
            s.surroundReason = 'Проверьте привязку переключателя';
        else {
            const scope = b.kind === 'system' ? 'system' : b.kind + ':' + b.entity;
            const point = points[b.id];
            let reason = 'Источник недоступен';
            if (point) reason = 'Некорректное значение переключателя';
            else if (shot.scopes.includes(scope)) reason = 'Переключатель недоступен';
            else if (shot.errors.some(e => e.indexOf(scope + ': ') === 0)) reason = 'Ошибка чтения настроек';
            else if (b.kind === 'sink' && shot.errors.some(e => e.indexOf('sinks: ') === 0))
                reason = 'Ошибка чтения аудиовыходов';
            s.surroundReason = reason;
        }
        if (!shot.primaryOnly) s.errors = shot.errors.length;
        if (!Object.keys(current).length)
            throw Object.assign(Error('Нет свежих данных аудиосистемы'), {surroundReason:s.surroundReason});
        if (Date.now() < started || Date.now() - started >= EXPIRE)
            throw Error('Нет свежих данных аудиосистемы');
        s.bmw=BMW.inspect(points);
        if (points['sink:1:37'] && !points['sink:1:14']) profileDetected=true;
        // Keep only the layout across a gap in reads. Never infer a live profile from it.
        if(s.bmw || points['sink:1:14'])s.bmwLayout=!!s.bmw;
        if(BMW.valid(s.confirmed) && (!s.bmw || s.bmw.id!==s.confirmed))note('');
        s.previous=s.bmw && history ? history.previous(s.bmw.id) : null;
        stamp = started; s.current = current; s.ticks = ticks;
        showBank(bank());
        if (!s.writing && s.undo && !undoMatches(s.undo)) s.undo = null;
    }
    async function read(epoch) {
        const started = Date.now();
        // A fresh transaction read already covers any earlier notifications.
        clearTimeout(eventTimer); eventTimer=null;
        const shot = directReady() ? await BMW.snapshot(audio) : await audio.snapshot(primaryComplete);
        if (epoch === serial && visible()) accept(shot, started);
    }
    function refresh(manual,signal) {
        if (s.diag || !visible() || s.reading || s.writing || drag || s.stepId) return;
        refreshing = refreshNow(manual,signal && directReady());
        return refreshing;
    }
    let firstRead=true, firstFrame=true;
    async function refreshNow(manual,direct) {
        s.reading = true;
        if (!direct) last = Date.now();
        if (manual) kick();
        const epoch = serial, active=()=>epoch===serial && !s.diag && visible();
        const measure=firstRead && typeof log.info==='function' && typeof process!=='undefined' && process.hrtime;
        const begin=measure && process.hrtime();
        try {
            await audio.connect();
            if (!active()) return;
            const waited=audio.pendingPrimary ? await audio.waitForPrimary(active) : 0;
            if (!active()) return;
            const started = Date.now();
            const readAt=measure && process.hrtime();
            const shot = direct ? await BMW.snapshot(audio) : await audio.snapshot(primaryComplete);
            if (!active()) return;
            accept(shot, started);
            if (measure) {
                const ms=t=>{const d=process.hrtime(t);return (d[0]*1000+d[1]/1e6).toFixed(2);};
                log.info('audio: first accepted, wait='+waited+' ms, read='+ms(readAt)+' ms, total='+ms(begin)+
                    ' ms, controls='+Object.keys(s.ticks).length+', profile='+!!s.bmw);
            }
            firstRead=false;
            if (Object.keys(s.base).some((k) => s.current[k] !== s.base[k])) {
                discard(); note('Настройки BMW изменились. Выбор отменён', true);
            } else if (manual || s.note === 'Нет свежих данных аудиосистемы' || s.note === 'Показания устарели') note('');
        } catch (e) {
            if (active()) {
                if (direct) last=null;
                invalidate(); s.surroundReason = e.surroundReason || '';
                note('Нет свежих данных аудиосистемы', true);
                log.warn(String(e));
            }
        } finally { s.reading = false; kick(); }
    }
    function setValue(id, value) {
        if (!editable() || !(id in s.ticks)) return;
        if (!(id in s.base)) s.base[id] = s.current[id];
        s.draft[id] = id === 'surround' ? !!value : id === 'surroundLevel' ?
            Math.max(-2, Math.min(2, Math.round(value))) : M.tick(value);
        note('');
    }
    function commit(values, recallMode, recallProfile) {
        if (!editable() || drag || !values || !Studio.available({values}, s.ticks)) return;
        discard();
        Object.keys(values).forEach(id => setValue(id, values[id]));
        return apply({recallMode,recallProfile});
    }
    function legacyProfile(name) {
        if (!profiles || !names.includes(name)) return;
        const p = profiles.get(name), values = {};
        EQ.forEach(id => { values[id] = M.value(p,id); });
        return commit(values);
    }
    async function save(key, mode, confirmation) {
        const storage = bank();
        if (s.tab!=='Memory' || drag || s.reading || !editable() || !storage || !/^[123]$/.test(key) ||
            !mode || mode!==Studio.quickMode(s.ticks)) return;
        if (s.needsProfile && !(s.bmw && s.bmw.guard))
            return note('Нет свежего профиля BMW. M'+key+' не изменена',true);
        const mix = s.ticks, original = s.current, snapshot = s.bmw, epoch=serial;
        const fingerprint=JSON.stringify([mix,profileId()]);
        if (s.slots[key] && (!s.arm || s.arm!==confirmation || s.arm.key!==key || Date.now()>s.arm.until ||
            fingerprint!==s.arm.mix)) {
            s.arm={key,until:Date.now()+5000,mix:fingerprint};
            return note('Ещё раз для замены M'+key+' · 5 с');
        }
        s.arm = null;
        s.writing=true; note('Проверяем настройки для M'+key);
        try {
            await read(epoch);
            if (epoch!==serial || !visible() || s.tab!=='Memory' || !fresh()) return;
            if (mode!==Studio.quickMode(s.ticks) || (s.needsProfile && !s.bmw) ||
                ALL.some(id=>original[id]!==s.current[id]) ||
                (snapshot || s.bmw) && !BMW.same(snapshot,s.bmw))
                return note('Настройки BMW изменились. M'+key+' не изменена',true);
            const profile=mode==='tone' && snapshot ? snapshot.id : undefined;
            storage.save(key,mix,profile);
            showBank(storage);
            note('M'+key+' сохранён в приложении'+(BMW.valid(profile)?' · '+BMW.names[profile]:''));
        } catch(e) {
            log.warn(String(e)); last=null;
            note('Ошибка сохранения M'+key,true);
        } finally {
            if (s.undo && !undoMatches(s.undo)) s.undo=null;
            s.writing=false; kick();
        }
    }
    async function apply(options) {
        const {profile,mode,restoreTone,undo,recallMode,recallProfile} = options || {};
        if (!editable() || drag) return;
        const pending = Object.keys(s.draft).length;
        const quick = !!profile || restoreTone;
        if (quick && (pending || !bank() || mode !== Studio.quickMode(s.ticks))) return;
        if (restoreTone) {
            if (!mode || s.tab !== 'Memory' || !toneMemory || !toneMemory.slots.before) return;
        } else if (profile) {
            if (!mode || (mode === 'tone' && !toneMemory) || !['Studio','Tone'].includes(s.tab) ||
                s.audioType !== 'extended' || !Studio.hk.includes(profile)) return;
        } else if (undo) {
            if (undo!==s.undo || !undoMatches(undo) || pending) return;
        } else if (!pending) return;
        s.arm = null;
        const epoch = serial, base = undo ? undo.after : quick ? s.current : s.base;
        const originalProfile = profileId();
        const targetProfile = undo ? undo.restoreProfile : recallProfile;
        const joint=BMW.valid(targetProfile);
        const switchProfile=joint && targetProfile!==originalProfile;
        const toneOnly = restoreTone || mode === 'tone';
        const edits = undo ? undo.before : restoreTone ? toneMemory.slots.before : profile ?
            (toneOnly ? Studio.toneValues(profile.values) : profile.values) : s.draft;
        const request = {};
        const permitted = () => epoch === serial && visible() && fresh();
        s.writing = true; note('Проверяем настройки');
        let success = false;
        try {
            if (s.reading) await refreshing;
            if (!permitted()) throw Error('Доступ прерван');
            await read(epoch);
            if (!permitted()) throw Error('Доступ прерван');
            if (profileId()!==originalProfile || (recallMode && recallMode!==Studio.quickMode(s.ticks)))
                throw Error('Данные BMW изменились');
            if (quick && (mode !== Studio.quickMode(s.ticks) || ALL.some(id=>s.current[id]!==base[id])))
                throw Error('Данные BMW изменились');
            for (const id of Object.keys(edits)) {
                if (s.current[id] !== base[id]) throw Error('Данные BMW изменились');
                request[id] = undo ? edits[id] : id === 'surround' ? Number(edits[id]) :
                    C.rawFromNormalized(bindings[id], edits[id] / (id === 'surroundLevel' ? 2 : 10));
            }
            if (joint && (Studio.quickMode(s.ticks)!=='tone' || !s.bmw || !s.bmw.guard ||
                !partialMemory || (switchProfile && !history))) throw Error('missing');
            if (!switchProfile && Object.keys(request).every(id=>request[id]===base[id])) {
                note('Уже установлено в BMW'); success = true; return true;
            }
            const prior = Object.assign({},s.current);
            const captureKeys = toneOnly ? EQ : Object.keys(s.ticks);
            const exact = (toneOnly || !!Studio.quickMode(s.ticks)) && captureKeys.every(id => id==='surround' ||
                C.rawFromNormalized(bindings[id], s.ticks[id] / (id==='surroundLevel'?2:10))===prior[id]);
            if ((quick || joint) && !exact) throw Error('Невозможно сохранить точный снимок');
            const storage = bank();
            if (toneOnly && !restoreTone) {
                toneMemory.save('before',Studio.toneValues(s.ticks)); s.toneSlots=toneMemory.slots;
            } else if (!undo && !toneOnly && storage && exact && (!s.needsProfile || (s.bmw && s.bmw.guard))) {
                storage.save('before',s.ticks,storage===partialMemory && s.bmw ? s.bmw.id : undefined);
                showBank(storage);
            }
            const expected = joint ? targetProfile : originalProfile;
            const confirm=async()=>{
                await read(epoch);
                if (!permitted() || !Object.keys(request).every((id) => s.current[id] === request[id]))
                    throw Error('Итоговое чтение не совпало');
                if (Object.keys(prior).some(k=>!(k in request) && prior[k]!==s.current[k]))
                    throw Error('Связанные параметры изменились');
                if (profileId()!==expected || (joint && !s.bmw.guard)) throw Error('Профиль BMW изменился');
            };
            const oldHistory=history && history.last;
            const switched=switchProfile && await BMW.change(audio,history,s.bmw,targetProfile,permitted);
            try {
                const primary=directReady() ? prior : null;
                const guard=joint || primary ? BMW.guard(audio,expected) : null;
                await audio.apply(bindings,request,base,permitted,guard,guard ? confirm : null,primary);
                if (!guard) await confirm();
            } catch (e) {
                // Audio.apply reverses only our writes. Return the profile only
                // when both it and all 12 previous values still match.
                if (switched) {
                    try {
                        await BMW.change(audio,history,switched,originalProfile,permitted);
                        history.save(oldHistory);
                    } catch (rollback) {
                        log.warn(String(rollback));
                        e.rollbackFailed=(e.rollbackFailed || []).concat('profile');
                    }
                }
                throw e;
            }
            const before={}, after={};
            for (const id of Object.keys(request)) if (request[id]!==prior[id]) {
                before[id]=prior[id]; after[id]=request[id];
            }
            s.undo = undo ? null : joint ?
                {before:prior,after:request,profile:targetProfile,restoreProfile:originalProfile} :
                {before,after,profile:originalProfile};
            success = true;
            note(undo?'BMW подтвердил возврат':joint?'BMW подтвердил 12 настроек и профиль «'+BMW.names[targetProfile]+'»':
                restoreTone?'Прежний тембр подтверждён BMW':toneOnly?'Тембр подтверждён BMW':'BMW подтвердил изменение');
            return true;
        } catch (e) {
            log.warn(String(e));
            invalidate();
            note(
                e.rollbackFailed && e.rollbackFailed.length ? 'Возврат настроек не подтверждён' :
                e.message === 'storage' ? 'Нет копии профиля. Запись отменена' :
                e.message === 'original' ? 'Смена не удалась. Исходный профиль подтверждён' :
                e.message === 'external' || e.message === 'Данные BMW изменились' ? 'Настройки BMW изменились. Запись отменена' :
                'Не подтверждено. Проверьте настройки BMW', true);
            last = null;
        } finally { discard(success); s.writing = false; kick(); }
    }
    // Keep repeated knob/touch steps in order, always based on confirmed values.
    async function step(id, by) {
        if (drag || id!==s.editing || !visible() || !fresh() || (by!==1 && by!==-1)) return;
        if (s.stepId===id) { steps.push(by); return; }
        if (!editable() || s.stepId || !(id in s.ticks)) return;
        const epoch = serial;
        s.stepId = id;
        steps.push(by);
        try {
            while (steps.length && epoch===serial && editable() && s.editing===id) {
                setValue(id,s.ticks[id]+steps.shift());
                if (!await apply()) break;
            }
        } finally { steps=[]; s.stepId=null; kick(); }
    }
    const canChoose=()=>editable() && !s.reading && !drag && history && s.bmw && s.bmw.guard &&
        (s.tab==='Studio'||s.tab==='Cabin') && s.audioType==='extended' && !Object.keys(s.draft).length;
    async function chooseProfile(target,base,undo) {
        // Only accept a tap from the current snapshot, including after an A → B → A cycle.
        if(!canChoose() || (!undo && s.tab!=='Studio') || !BMW.valid(target) || base!==s.bmw || target===base.id)return;
        if(undo && (target!==s.previous || Date.now()<s.undoUntil))return;
        const epoch=serial, start=Date.now();
        const origin=s.tab;
        const allowed=()=>epoch===serial && visible() && s.tab===origin &&
            Date.now()>=start && Date.now()-start<EXPIRE;
        s.writing=true; s.switching=target;
        note('Включаем профиль «'+BMW.names[target]+'»');
        let message, confirmed, error=false;
        try {
            confirmed=await BMW.change(audio,history,base,target,allowed);
            s.undo=null;
            message='BMW подтвердил профиль «'+BMW.names[target]+'»';
        } catch(e) {
            error=true;
            message=({
                storage:'Нет копии для возврата. Профиль не переключён',
                external:'Настройки BMW изменились. Выбор отменён',
                original:'Смена не удалась. Исходный профиль подтверждён'
            })[e.message] || 'Смена не подтверждена. Проверьте профиль в BMW';
            log.warn(String(e));
        } finally {
            // Undo changes its destination in place. Ignore a second tap on the same button.
            if(undo)s.undoUntil=Date.now()+500;
            else if(!error)s.undoUntil=0;
            const active=allowed();
            if(active && confirmed && fresh() && s.bmw===base){
                // Both readbacks verified the same 12 controls. Keep the existing snapshot
                // and its original expiry until the next complete read replaces it.
                s.bmw=confirmed;
                s.previous=history.previous(confirmed.id);
            } else invalidate();
            s.switching=null; s.writing=false; last=null;
            note(active?message:'Проверьте текущий профиль в BMW',error || !active,
                active&&!error?target:undefined);
        }
    }
    function clear() { if (!s.writing) { discard(); note(''); } }
    function closeDiag() {
        if (!s.diag) return;
        serial++; s.diag = null; last = null; invalidate(); kick();
    }
    async function capture(step, probe) {
        const d=s.diag, epoch=serial;
        if (!d || (!probe && (d.shots.length!==step || step>=3)) || s.reading || s.writing || !visible()) return;
        const active=()=>s.diag===d && epoch===serial && visible();
        s.reading=true; d.message=''; d.resetUntil=0; kick();
        const start=Date.now();
        try {
            await audio.connect();
            if (!active()) return;
            if(audio.pendingPrimary) await audio.waitForPrimary(active);
            if (!active()) return;
            const shot=await audio.snapshot();
            if (!active()) return;
            if (Date.now()<start || Date.now()-start>=EXPIRE) throw Error('Stale output');
            if (probe) { d.inspect(shot); return; }
            if (!shot.points.some(p=>p.kind==='sink' && p.entity===1)) {
                const why=shot.reasons['sink:1']||shot.reasons.sinks;
                d.message='Нет свежих данных'+(why?' · '+explain(why):' аудиосистемы');
                return;
            }
            try { d.capture(shot); }
            catch(e) { d.message='Снимок не сохранён. Проверьте память и повторите.'; }
        } catch(e) {
            if (active()) d.message='Нет свежих данных. Повторите снимок.';
        } finally { s.reading=false; kick(); }
    }
    function switchMode(value) {
        if (s.writing) return;
        closeDiag();
        s.audioType = mode(value); clear();
        if (!Tabs.entries(s.audioType).includes(s.tab)) s.tab = s.audioType==='stereo'?'Scene':'Studio';
    }
    const actions = {
        chooseProfile,
        openDiag() {
            if (!['Settings','Health'].includes(s.tab) || s.diag || !visible() || s.writing || Object.keys(s.draft).length) return;
            serial++; clearTimeout(eventTimer); invalidate();
            s.diag=new Diagnostic(ctx.dataDir); kick();
        },
        closeDiag, capture,
        checkEQ() {
            const d=s.diag;
            if (!d || s.reading) return;
            if (d.probe) { d.probe=null; d.page=0; d.resetUntil=0; kick(); return; }
            return capture(null,true);
        },
        diagPage(n) {
            if (!s.diag) return;
            s.diag.page=Math.max(0, Math.min(n,Math.ceil(s.diag.rows().length/4)-1));
            s.diag.resetUntil=0; kick();
        },
        diagDetails() {
            const d=s.diag;
            if (!d || s.reading || d.probe || !d.result.issues.length) return;
            d.details=!d.details; d.page=0; d.resetUntil=0; kick();
        },
        resetDiag() {
            const d=s.diag;
            if (!d || !visible() || s.reading || !d.shots.length) return;
            if (d.resetUntil>Date.now()) {
                try { d.save([]); }
                catch(e) { d.resetUntil=0; d.message='Серия сохранена. Не удалось начать заново.'; }
            } else d.resetUntil=Date.now()+5000;
            kick();
        },
        tab(i) { actions.open(Tabs.entries(s.audioType)[i]); },
        open(target) {
            if (!Tabs.entries(s.audioType).includes(target) &&
                !(s.audioType==='extended' && Object.prototype.hasOwnProperty.call(Tabs.parent,target))) return;
            if (target && s.tab!==target && !s.writing && s.bmw) s.bmw=Object.assign({},s.bmw);
            if (target && s.diag) closeDiag();
            if (target && s.tab !== target && !s.writing) { s.tab = target; if(!s.error) note(''); discard(); kick(); }
        },
        commit, legacyProfile, save,
        voiced(on) { if (!s.writing) { s.voiced=on; kick(); } },
        scene(i) {
            const values=Object.assign({},Studio.scenes[i].values,s.voiced?Studio.tones[i].values:{});
            return commit(values);
        },
        recall(key,mode,values) {
            if (s.tab==='Memory' && mode && mode===Studio.quickMode(s.ticks) && s.slots && s.slots[key]===values) {
                const id=s.slotProfiles[key];
                if (BMW.valid(id) && !(s.bmw && s.bmw.guard))
                    return note('Нужны свежие показания профиля BMW',true);
                return commit(values,mode,id);
            }
        },
        page(n) { s.page=n; kick(); },
        toggleSurround() { return commit({surround:!s.ticks.surround}); },
        audioType(type) { if (!s.writing) { settings.set('audioType', type); switchMode(type); } },
        select(id) { if (editable() && id in s.ticks) { s.editing = id; kick(); } },
        step, undo: snapshot => apply({undo:snapshot}),
        refresh: () => refresh(true), quick: (profile,mode) => apply({profile,mode}),
        restoreTone: mode => apply({mode,restoreTone:true})
    };
    ctx.onTab(actions.tab);
    if (ctx.onScroll) ctx.onScroll((dy) => {
        if (s.tab!=='Profiles' || drag || !dy) return false;
        const old = s.page;
        actions.page(Math.max(0,Math.min(profiles ? 4 : 1,old+(dy>0 ? 1 : -1))));
        return old!==s.page;
    });
    if (ctx.onTouch) ctx.onTouch((phase,x,y) => {
        if (phase === 1) {
            if (drag) { discard(); kick(); }
            drag = s.targets.find((t) => t.slider && x >= t.x && x < t.x+t.w && y >= t.y && y < t.y+t.h);
            if (drag && editable()) {
                s.arm=null;
                if (drag.slider==='map') s.editing=null;
                else actions.select(drag.slider);
                // Claim the whole gesture on a label, but never start a value edit there.
                if (drag.track && (y<drag.track.top || y>drag.track.bottom)) {
                    drag=null;
                    return true;
                }
            } else drag = null;
        }
        if (!drag) return false;
        if (!editable() || !Number.isFinite(x) || !Number.isFinite(y) || ![1,2,3].includes(phase)) {
            discard(); kick(); return true;
        }
        if (drag.slider==='map') {
            const pos=view.position(x,y);
            setValue('balance',pos.balance); setValue('fader',pos.fader);
        } else setValue(drag.slider, drag.slider === 'surroundLevel' ? view.levelAt(x) : view.tickAt(y,s.tab));
        if (phase===3) { drag=null; apply(); }
        return true;
    });
    function leave() {
        serial++; clearTimeout(eventTimer); eventTimer=null; invalidate(); last = null; s.undo=null;
        if (s.diag) {
            s.diag.resetUntil=0;
            s.diag.probe=null;
            if (s.reading) s.diag.message='Чтение прервано. Повторите снимок.';
        }
        if (!s.writing) note('');
    }
    function enter() { last = null; kick(); }
    ui.onVisible((screen,on) => { if (screen === 'MAIN') { if (on) enter(); else leave(); } });
    if (ui.onFocus) ui.onFocus((screen,on) => { if (screen === 'MAIN') { if (on) enter(); else leave(); } });
    if (ctx.onPanic) ctx.onPanic((on) => { panic = on; if (on) leave(); else enter(); });
    if (ctx.onLayout) ctx.onLayout(() => { if (drag) discard(); kick(); });
    if (settings.onChange) settings.onChange((key) => { if (key === 'audioType') switchMode(settings.get(key)); });
    audio.onChange = () => {
        // Bound the delay even if the native menu keeps sending notifications.
        if (eventTimer || !visible() || s.diag) return;
        eventTimer = setTimeout(() => {
            eventTimer=null;
            if (s.reading || s.writing || drag || s.stepId) {
                last=null;
                return;
            }
            refresh(false,true);
        }, directReady() ? 60 : 350);
    };
    let remoteReady;
    async function render() {
        const frameMode=remoteReady ? remoteReady() : true;
        if (!frameMode) return;
        if (stamp !== null && !fresh()) { invalidate(); note('Показания устарели', true); }
        if (last === null || Date.now() < last || Date.now() - last >= REFRESH) refresh(false);
        s.age = fresh() ? Math.floor(age()/1000) : null;
        if (s.arm && Date.now()>s.arm.until) { s.arm=null; s.note=''; }
        s.enabled = editable();
        const cv = ctx.canvas(1600,520);
        s.photos=frameMode!=='preview' && Pictures.prepare(ctx.display);
        view.draw(cv,ctx.theme(),s,actions);
        const full=firstFrame && s.bmw && s.bmw.guard && fresh() && Object.keys(s.ticks).length===12;
        await ui.image('MAIN_GFX',cv);
        if(full && firstFrame && visible()){
            firstFrame=false;
            if(log.info)log.info('audio: 13/13 frame submitted');
        }
    }
    loop = ctx.loop('MAIN', 8, render);
    if (remote) remoteReady = remote.bind(ctx);
    if (visible()) enter();
}});
if (startup && startup.then) startup.then(
    ctx=>{if(remote)remote.ready(ctx);},
    ()=>{if(remote)remote.cancel();}
);
