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
const {Diagnostic} = require('./debug');
const BMW = require('./bmw');
const EQ = M.controls, ALL = Studio.keys;
const REFRESH = 5000, EXPIRE = 15000;
const mode = (v) => v === 'stereo' ? 'stereo' : 'extended';

mgu.run({ start(ctx) {
    const {ui, settings, log} = ctx;
    if (ctx.display) {
        ctx.display.theme=()=>view.palette(ctx.theme());
        Pictures.quietPress(ctx.display);
    }
    const audio = new Audio(ctx.signals, log), legacy = new Storage(ctx.dataDir, log);
    let profiles, memory, toneMemory, history;
    try { history = new BMW.History(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    try { toneMemory = new Studio.Memory(ctx.dataDir, true); } catch (e) { log.warn(String(e)); }
    try { memory = new Studio.Memory(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    try { profiles = new ProfileStore(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    const bindings = Object.assign({}, Observed.bindings(), legacy.state.bindings);
    // A previous manual EQ mapping must never send a normalized value to the profile selector.
    const conflict = Object.keys(bindings).some(id=>bindings[id].id==='sink:1:37');
    const names = M.names.filter((n) => n !== 'Settings');
    const s = {audioType: mode(settings.get('audioType')), names, profiles: !!profiles,
        tab: 'Studio', voiced: false, page: 0, arm: null, slots: memory && memory.slots, editing: null, targets: [],
        toneSlots: toneMemory && toneMemory.slots, surroundReason: '', current: {}, ticks: {}, draft: {}, base: {}, errors: 0, age: null, writing: false,
        bmw:null, bmwLayout:false, switching:null, previous:null, history:!!history, undoUntil:0,
        reading: false, note: '', error: false, blocking: !!legacy.error || conflict};
    if (s.audioType === 'stereo') s.tab = 'Scene';
    let loop, stamp = null, last = null, serial = 0, drag = null, eventTimer, panic = false;
    const visible = () => ui.isVisible('MAIN') && (!ui.hasFocus || ui.hasFocus('MAIN')) &&
        !panic && !(ctx.display && ctx.display.sheet);
    const kick = () => { if (loop) loop.kick(); };
    const note = (text, error, confirmed) => {
        s.note = text; s.error = !!error; s.confirmed=confirmed; kick();
    };
    const age = () => stamp === null ? Infinity : Date.now() - stamp;
    const fresh = () => age() >= 0 && age() < EXPIRE;
    const editable = () => !s.diag && visible() && fresh() && !s.writing && !s.blocking;
    function discard() {
        s.draft = {}; s.base = {}; s.arm = null; s.editing = null; drag = null;
    }
    function invalidate() {
        s.bmw=null; s.previous=null;
        stamp = null; s.current = {}; s.ticks = {}; s.surroundReason = ''; discard();
    }
    function accept(shot, started) {
        const points = C.index(shot.points), current = {}, ticks = {};
        const ids = ALL.filter((id) => C.validBinding(bindings[id]) && bindings[id].control === id);
        for (const id of ids) {
            const b = bindings[id], p = points[b.id];
            if (!p || ids.some((key) => key !== id && bindings[key].id === b.id)) continue;
            const n = C.normalized(b, p.value);
            if (n === null || (id === 'surround' && ![0, 1].includes(p.value))) continue;
            current[id] = p.value;
            ticks[id] = id === 'surround' ? !!p.value : Math.round(n * (id === 'surroundLevel' ? 2 : 10));
        }
        const b = bindings.surround;
        if ('surround' in ticks) s.surroundReason = '';
        else if (!ids.includes('surround') || ids.some(id => id !== 'surround' && bindings[id].id === b.id))
            s.surroundReason = 'Проверьте привязку переключателя';
        else {
            const scope = b.kind === 'system' ? 'system' : b.kind + ':' + b.entity;
            const point = points[b.id];
            let reason = 'источник недоступен';
            if (point) reason = 'значение ' + point.value + ' вне диапазона переключателя';
            else if (shot.scopes.includes(scope)) reason = 'нет в списке свойств';
            else if (shot.errors.some(e => e.indexOf(scope + ': ') === 0)) reason = 'ошибка чтения свойств';
            else if (b.kind === 'sink' && shot.errors.some(e => e.indexOf('sinks: ') === 0))
                reason = 'ошибка списка выходов';
            s.surroundReason = b.id + ' · ' + reason;
        }
        s.errors = shot.errors.length;
        if (!Object.keys(current).length)
            throw Object.assign(Error('Нет свежих данных аудиосистемы'), {surroundReason:s.surroundReason});
        if (Date.now() < started || Date.now() - started >= EXPIRE)
            throw Error('Нет свежих данных аудиосистемы');
        s.bmw=BMW.inspect(points);
        // Keep only the layout across a gap in reads. Never infer a live profile from it.
        if(s.bmw || points['sink:1:14'])s.bmwLayout=!!s.bmw;
        if(BMW.valid(s.confirmed) && (!s.bmw || s.bmw.id!==s.confirmed))note('');
        s.previous=s.bmw && history ? history.previous(s.bmw.id) : null;
        stamp = started; s.current = current; s.ticks = ticks;
    }
    async function read(epoch) {
        const started = Date.now(), shot = await audio.snapshot();
        if (epoch === serial && visible()) accept(shot, started);
    }
    async function refresh(manual) {
        if (s.diag || !visible() || s.reading || s.writing) return;
        s.reading = true; last = Date.now();
        const epoch = serial;
        try {
            await audio.connect();
            if (epoch !== serial || !visible()) return;
            const started = Date.now(), shot = await audio.snapshot();
            if (epoch !== serial || !visible()) return;
            accept(shot, started);
            if (Object.keys(s.base).some((k) => s.current[k] !== s.base[k])) {
                discard(); note('Настройки BMW изменились. Черновик отменён', true);
            } else if (manual || s.note === 'Нет свежих данных аудиосистемы' || s.note === 'Показания устарели') note('');
        } catch (e) {
            if (epoch === serial) {
                invalidate(); s.surroundReason = e.surroundReason || '';
                note('Нет свежих данных аудиосистемы', true);
            }
            log.warn(String(e));
        } finally { s.reading = false; kick(); }
    }
    function setValue(id, value) {
        if (!editable() || !(id in s.ticks)) return;
        if (!(id in s.base)) s.base[id] = s.current[id];
        s.draft[id] = id === 'surround' ? !!value : id === 'surroundLevel' ?
            Math.max(-2, Math.min(2, Math.round(value))) : M.tick(value);
        note('');
    }
    function stage(values) {
        if (!editable() || !values || !Studio.available({values}, s.ticks)) return;
        s.arm = null; s.editing = null;
        if (values.surround===false && !('surroundLevel' in values)) {
            delete s.draft.surroundLevel; delete s.base.surroundLevel;
        }
        Object.keys(values).forEach(id => setValue(id, values[id]));
    }
    function legacyProfile(name) {
        if (!profiles || !names.includes(name)) return;
        const p = profiles.get(name), values = {};
        EQ.forEach(id => { values[id] = M.value(p,id); });
        stage(values);
    }
    function save(key) {
        if (s.reading || !editable() || !memory || !/^[123]$/.test(key) || !Studio.full(s.ticks)) return;
        const mix = Object.assign({},s.ticks,s.draft);
        if (s.slots[key] && (!s.arm || s.arm.key!==key || Date.now()>s.arm.until ||
            JSON.stringify(mix)!==s.arm.mix)) {
            s.arm={key,until:Date.now()+5000,mix:JSON.stringify(mix)};
            return note('Ещё раз для замены M'+key+' · 5 с');
        }
        s.arm = null;
        try {
            memory.save(key,mix); s.slots=memory.slots;
            note('M'+key+' сохранён в приложении');
        } catch(e) { log.warn(String(e)); note('Ошибка сохранения M'+key,true); }
    }
    async function apply(profile, mode, restoreTone) {
        if (!editable() || s.reading || drag) return;
        const pending = Object.keys(s.draft).length;
        const quick = !!profile || restoreTone;
        if (quick && (pending || !memory || mode !== Studio.quickMode(s.ticks))) return;
        if (restoreTone) {
            if (!mode || s.tab !== 'Memory' || !toneMemory || !toneMemory.slots.before) return;
        } else if (profile) {
            if (!mode || (mode === 'tone' && !toneMemory) || s.tab !== 'Studio' ||
                s.audioType !== 'extended' || !Studio.hk.includes(profile)) return;
        } else if (!pending) return;
        s.arm = null;
        const epoch = serial, base = quick ? s.current : s.base;
        const toneOnly = restoreTone || mode === 'tone';
        const edits = restoreTone ? toneMemory.slots.before : profile ?
            (toneOnly ? Studio.toneValues(profile.values) : profile.values) : s.draft;
        const request = {};
        const permitted = () => epoch === serial && visible() && fresh();
        s.writing = true; note('Проверяем настройки');
        let backedUp = false;
        try {
            await read(epoch);
            if (!permitted()) throw Error('Доступ прерван');
            if (quick && (mode !== Studio.quickMode(s.ticks) || ALL.some(id=>s.current[id]!==base[id])))
                throw Error('Данные BMW изменились');
            for (const id of Object.keys(edits)) {
                if (s.current[id] !== base[id]) throw Error('Данные BMW изменились');
                request[id] = id === 'surround' ? Number(edits[id]) :
                    C.rawFromNormalized(bindings[id], edits[id] / (id === 'surroundLevel' ? 2 : 10));
            }
            if (Object.keys(request).every(id=>request[id]===base[id])) {
                note('Уже установлено в BMW'); return;
            }
            const prior = Object.assign({},s.current);
            const captureKeys = toneOnly ? EQ : ALL;
            const exact = (toneOnly || Studio.full(s.ticks)) && captureKeys.every(id => id==='surround' ||
                C.rawFromNormalized(bindings[id], s.ticks[id] / (id==='surroundLevel'?2:10))===prior[id]);
            if (quick && !exact) throw Error('Невозможно сохранить точный снимок');
            if (toneOnly && !restoreTone) {
                toneMemory.save('before',Studio.toneValues(s.ticks)); s.toneSlots=toneMemory.slots;
            } else if (!toneOnly && exact && memory) {
                memory.save('before',s.ticks); s.slots=memory.slots; backedUp=true;
            }
            await audio.apply(bindings, request, base, permitted);
            await read(epoch);
            if (!permitted() || !Object.keys(request).every((id) => s.current[id] === request[id]))
                throw Error('Итоговое чтение не совпало');
            if (Object.keys(prior).some(k=>!(k in request) && prior[k]!==s.current[k]))
                throw Error('Связанные параметры изменились');
            note(restoreTone?'Прежний тембр подтверждён BMW':toneOnly?'Тембр подтверждён · возврат в «Памяти»':backedUp?'BMW подтвердил · возврат в «Памяти»':'BMW подтвердил · без полного снимка');
        } catch (e) {
            log.warn(String(e));
            invalidate();
            note(
                e.rollbackFailed && e.rollbackFailed.length ? 'Возврат настроек не подтверждён' :
                e.message === 'Данные BMW изменились' ? 'Настройки BMW изменились. Запись отменена' :
                'Не подтверждено. Проверьте настройки BMW', true);
            last = null;
        } finally { discard(); s.writing = false; kick(); }
    }
    const canChoose=()=>editable() && !s.reading && !drag && history && s.bmw && s.bmw.guard &&
        s.tab==='Studio' && s.audioType==='extended' && !Object.keys(s.draft).length;
    async function chooseProfile(target,base,undo) {
        // Only accept a tap from the current snapshot, including after an A → B → A cycle.
        if(!canChoose() || !BMW.valid(target) || base!==s.bmw || target===base.id)return;
        if(undo && (target!==s.previous || Date.now()<s.undoUntil))return;
        const epoch=serial, start=Date.now();
        const allowed=()=>epoch===serial && visible() && s.tab==='Studio' &&
            Date.now()>=start && Date.now()-start<EXPIRE;
        s.writing=true; s.switching=target;
        note('Включаем профиль «'+BMW.names[target]+'»');
        let message, confirmed, error=false;
        try {
            confirmed=await BMW.change(audio,history,base,target,allowed);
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
    async function capture(step) {
        const d=s.diag, epoch=serial;
        if (!d || d.shots.length!==step || step>=3 || s.reading || s.writing || !visible()) return;
        const active=()=>s.diag===d && epoch===serial && visible();
        s.reading=true; d.message=''; d.resetUntil=0; kick();
        const start=Date.now();
        try {
            await audio.connect();
            if (!active()) return;
            const shot=await audio.snapshot();
            if (!active()) return;
            if (Date.now()<start || Date.now()-start>=EXPIRE || !shot.points.some(p=>p.kind==='sink' && p.entity===1))
                throw Error('Missing or stale output');
            try { d.capture(shot); }
            catch(e) { d.message='Снимок не сохранён. Проверьте память и повторите.'; }
        } catch(e) {
            if (active()) d.message='Нет свежих данных выхода 1. Повторите снимок.';
        } finally { s.reading=false; kick(); }
    }
    function switchMode(value) {
        if (s.writing) return;
        closeDiag();
        s.audioType = mode(value); clear();
        if (!Tabs.entries(s.audioType).includes(s.tab)) s.tab = 'Scene';
    }
    const actions = {
        chooseProfile,
        openDiag() {
            if (s.tab!=='Settings' || s.diag || !visible() || s.writing || Object.keys(s.draft).length) return;
            serial++; clearTimeout(eventTimer); invalidate();
            s.diag=new Diagnostic(ctx.dataDir); kick();
        },
        closeDiag, capture,
        diagPage(n) {
            if (!s.diag) return;
            s.diag.page=Math.max(0, Math.min(n,Math.ceil(s.diag.result.rows.length/4)-1));
            s.diag.resetUntil=0; kick();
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
        tab(i) {
            const target = Tabs.entries(s.audioType)[i];
            if (target && s.tab!==target && !s.writing && s.bmw) s.bmw=Object.assign({},s.bmw);
            if (target && s.diag) closeDiag();
            if (target && s.tab !== target && !s.writing) { s.tab = target; drag = null; s.editing = null; if(s.arm) note(''); s.arm=null; kick(); }
        },
        stage, legacyProfile, save,
        voiced(on) { if (!s.writing) { s.voiced=on; kick(); } },
        scene(i) {
            const values=Object.assign({},Studio.scenes[i].values,s.voiced?Studio.tones[i].values:{});
            stage(values);
        },
        recall(key) { if (memory && s.slots[key]) stage(s.slots[key]); },
        page(n) { s.page=n; kick(); },
        toggleSurround() { setValue('surround', !view.value(s, 'surround')); },
        audioType(type) { if (!s.writing) { settings.set('audioType', type); switchMode(type); } },
        select(id) { if (editable() && id in s.ticks) { s.editing = id; kick(); } },
        step(id, by) { if (id === s.editing) setValue(id, view.value(s, id) + by); },
        refresh: () => refresh(true), apply: () => apply(), quick: (p,mode) => apply(p,mode), restoreTone: mode => apply(null,mode,true), clear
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
            drag = s.targets.find((t) => t.slider && x >= t.x && x < t.x+t.w && y >= t.y && y < t.y+t.h);
            if (drag && editable()) { if (drag.slider!=='map') actions.select(drag.slider); } else drag = null;
        }
        if (!drag) return false;
        if (editable() && Number.isFinite(x) && Number.isFinite(y)) {
            if (drag.slider==='map') stage(view.position(x,y));
            else setValue(drag.slider, drag.slider === 'surroundLevel' ? view.levelAt(x) : view.tickAt(y));
        }
        if (phase !== 1 && phase !== 2) drag = null;
        return true;
    });
    function leave() {
        serial++; clearTimeout(eventTimer); invalidate(); last = null;
        if (s.diag) {
            s.diag.resetUntil=0;
            if (s.reading) s.diag.message='Чтение прервано. Повторите снимок.';
        }
        if (!s.writing) note('');
    }
    function enter() { last = null; kick(); }
    ui.onVisible((screen,on) => { if (screen === 'MAIN') { if (on) enter(); else leave(); } });
    if (ui.onFocus) ui.onFocus((screen,on) => { if (screen === 'MAIN') { if (on) enter(); else leave(); } });
    if (ctx.onPanic) ctx.onPanic((on) => { panic = on; if (on) leave(); else enter(); });
    if (ctx.onLayout) ctx.onLayout(() => { drag = null; kick(); });
    if (settings.onChange) settings.onChange((key) => { if (key === 'audioType') switchMode(settings.get(key)); });
    audio.onChange = () => {
        clearTimeout(eventTimer);
        eventTimer = setTimeout(() => refresh(false), 350);
    };
    async function render() {
        if (stamp !== null && !fresh()) { invalidate(); note('Показания устарели', true); }
        if (last === null || Date.now() < last || Date.now() - last >= REFRESH) refresh(false);
        s.age = fresh() ? Math.floor(age()/1000) : null;
        if (s.arm && Date.now()>s.arm.until) { s.arm=null; s.note=''; }
        s.enabled = editable();
        const cv = ctx.canvas(1600,520);
        s.photos=Pictures.prepare(ctx.display);
        view.draw(cv,ctx.theme(),s,actions);
        await ui.image('MAIN_GFX',cv);
    }
    loop = ctx.loop('MAIN', 8, render);
    if (visible()) enter();
}});
