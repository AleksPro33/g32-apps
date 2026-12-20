'use strict';
const mgu = require('./kit/mgu');
const C = require('./controls');
const M = require('./profile-model');
const {Audio} = require('./audio');
const {Storage} = require('./storage');
const {ProfileStore} = require('./profile-store');
const Tabs = require('./tabs');
const view = require('./view');
const Observed = require('./observed-controls');
const EQ = M.controls;
const ALL = EQ.concat(['balance', 'fader', 'surround', 'surroundLevel']);
const REFRESH = 5000, EXPIRE = 15000;
const mode = (v) => v === 'stereo' ? 'stereo' : 'extended';

mgu.run({ start(ctx) {
    const {ui, settings, log} = ctx;
    const audio = new Audio(ctx.signals, log), legacy = new Storage(ctx.dataDir, log);
    let profiles;
    try { profiles = new ProfileStore(ctx.dataDir); } catch (e) { log.warn(String(e)); }
    const bindings = Object.assign({}, Observed.bindings(), legacy.state.bindings);
    const names = M.names.filter((n) => n !== 'Settings');
    const s = {audioType: mode(settings.get('audioType')), names, profiles: !!profiles,
        tab: 'Profiles', profileScroll: 0, selected: null, active: null, editing: null, targets: [],
        current: {}, ticks: {}, draft: {}, base: {}, errors: 0, age: null, writing: false,
        reading: false, note: '', error: false, blocking: !!legacy.error};
    if (s.audioType === 'stereo') s.tab = 'Scene';
    let loop, stamp = null, last = null, serial = 0, drag = null, eventTimer, panic = false;
    const visible = () => ui.isVisible('MAIN') && (!ui.hasFocus || ui.hasFocus('MAIN')) &&
        !panic && !(ctx.display && ctx.display.sheet);
    const kick = () => { if (loop) loop.kick(); };
    const note = (text, error) => { s.note = text; s.error = !!error; kick(); };
    const age = () => stamp === null ? Infinity : Date.now() - stamp;
    const fresh = () => age() >= 0 && age() < EXPIRE;
    const editable = () => visible() && fresh() && !s.writing && !s.blocking;
    function discard() {
        s.draft = {}; s.base = {}; s.selected = null; s.editing = null; drag = null;
    }
    function invalidate() {
        stamp = null; s.current = {}; s.ticks = {}; s.active = null; discard();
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
        s.errors = shot.errors.length;
        if (!Object.keys(current).length || Date.now() < started || Date.now() - started >= EXPIRE)
            throw Error('Нет свежих данных аудиосистемы');
        stamp = started; s.current = current; s.ticks = ticks;
        // A subset or several identical presets cannot identify the active profile.
        const match = profiles && EQ.every((id) => id in ticks) ?
            names.filter((name) => {
                const p = profiles.get(name);
                return EQ.every((id) => M.value(p, id) === ticks[id]);
            }) : [];
        s.active = match.length === 1 ? match[0] : null;
    }
    async function read(epoch) {
        const started = Date.now(), shot = await audio.snapshot();
        if (epoch === serial && visible()) accept(shot, started);
    }
    async function refresh(manual) {
        if (!visible() || s.reading || s.writing) return;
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
            if (epoch === serial) { invalidate(); note('Нет свежих данных аудиосистемы', true); }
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
    function preset(name, reset) {
        if (!editable() || !profiles || !names.includes(name)) return;
        discard();
        const p = reset ? M.defaults(name) : profiles.get(name);
        EQ.forEach((id) => setValue(id, M.value(p, id)));
        if (Object.keys(s.draft).length) s.selected = name;
    }
    async function apply() {
        if (!editable() || s.reading || !Object.keys(s.draft).length || drag) return;
        const epoch = serial, base = s.base, edits = s.draft, name = s.selected, request = {};
        const permitted = () => epoch === serial && visible() && fresh();
        s.writing = true; note('Проверяем настройки');
        let verified = false;
        try {
            await read(epoch);
            if (!permitted()) throw Error('Доступ прерван');
            for (const id of Object.keys(edits)) {
                if (s.current[id] !== base[id]) throw Error('Данные BMW изменились');
                request[id] = id === 'surround' ? Number(edits[id]) :
                    C.rawFromNormalized(bindings[id], edits[id] / (id === 'surroundLevel' ? 2 : 10));
            }
            await audio.apply(bindings, request, base, permitted);
            await read(epoch);
            if (!permitted() || !Object.keys(request).every((id) => s.current[id] === request[id]))
                throw Error('Итоговое чтение не совпало');
            verified = true;
            if (name) {
                const before = profiles.get(name), after = M.fromTicks(edits, before);
                if (!M.equal(before, after)) profiles.save(name, after);
                if (EQ.every((id) => id in edits && s.ticks[id] === edits[id])) s.active = name;
            }
            note('BMW подтвердил изменения');
        } catch (e) {
            log.warn(String(e));
            invalidate();
            note(verified ? 'BMW подтвердил, профиль не сохранён' :
                e.rollbackFailed && e.rollbackFailed.length ? 'Возврат настроек не подтверждён' :
                e.message === 'Данные BMW изменились' ? 'Настройки BMW изменились. Запись отменена' :
                'Не подтверждено. Проверьте настройки BMW', true);
            last = null;
        } finally { discard(); s.writing = false; kick(); }
    }
    function clear() { discard(); note(''); }
    function switchMode(value) {
        if (s.writing) return;
        s.audioType = mode(value); clear();
        if (!Tabs.entries(s.audioType).includes(s.tab)) s.tab = 'Scene';
    }
    const actions = {
        tab(i) {
            const target = Tabs.entries(s.audioType)[i];
            if (target && s.tab !== target && !s.writing) { s.tab = target; clear(); }
        },
        profile: (name) => preset(name, false),
        resetProfile: () => preset(s.selected || s.active, true),
        resetScene() { ['balance','fader'].forEach((id) => setValue(id, 0)); },
        toggleSurround() { setValue('surround', !view.value(s, 'surround')); },
        audioType(type) { if (!s.writing) { settings.set('audioType', type); switchMode(type); } },
        select(id) { if (editable() && id in s.ticks) { s.editing = id; kick(); } },
        step(id, by) { if (id === s.editing) setValue(id, view.value(s, id) + by); },
        refresh: () => refresh(true), apply, clear
    };
    ctx.onTab(actions.tab);
    if (ctx.onScroll) ctx.onScroll((dy) => {
        if (s.tab !== 'Profiles' || drag) return false;
        const next = Math.max(0, Math.min((names.length - 6) * 50, s.profileScroll + dy));
        if (next === s.profileScroll) return false;
        s.profileScroll = next; kick(); return true;
    });
    if (ctx.onTouch) ctx.onTouch((phase,x,y) => {
        if (phase === 1) {
            drag = s.targets.find((t) => t.slider && x >= t.x && x < t.x+t.w && y >= t.y && y < t.y+t.h);
            if (drag && editable()) actions.select(drag.slider); else drag = null;
        }
        if (!drag) return false;
        if (editable() && Number.isFinite(x) && Number.isFinite(y))
            setValue(drag.slider, drag.slider === 'surroundLevel' ? view.levelAt(x) : view.tickAt(y));
        if (phase !== 1 && phase !== 2) drag = null;
        return true;
    });
    function leave() {
        serial++; clearTimeout(eventTimer); invalidate(); last = null;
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
        s.enabled = editable();
        const cv = ctx.canvas(1600,520);
        view.draw(cv,ctx.theme(),s,actions);
        await ui.image('MAIN_GFX',cv);
    }
    loop = ctx.loop('MAIN', 8, render);
    if (visible()) enter();
}});
