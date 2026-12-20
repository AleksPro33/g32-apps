'use strict';

// Status monitoring uses two optional interfaces from app.json. Never infer
// "off" from an absent field or from another member of the same structure.
const CLIMATE = 'de.bmw.infotainment.climate.Climate';
const MASSAGE = 'de.bmw.infotainment.misc.ComfortFunction2';
// Optional legacy Climate field. A missing or unfamiliar mode is never manual.
const MODE = 'statusACFunctionsAvailibility';
const FIELDS = [];
function modes(value) {
    const list = flatten(value);
    return ['DR', 'PS'].map(side => {
        const match = list.filter(x => x.key === 'statusModeAirConditioning' + side);
        if (match.length !== 1) return null;
        return match[0].v === 1 ? 'AUTO' : match[0].v === 0 ? 'manual' : null;
    });
}
for (const side of [0, 1]) {
    const seat = side ? 'PS' : 'DR', pos = side ? 'FR' : 'FL';
    FIELDS.push(
        { side, kind: 'Подогрев', iface: CLIMATE, name: 'statusSeatHeating' + seat, key: 'statusSeatHeater' + seat },
        { side, kind: 'Вентиляция', iface: CLIMATE, name: 'statusSeatClimate' + seat, key: 'statusSeatClimate' + seat },
        { side, kind: 'Массаж', iface: MASSAGE, name: 'statusSeatMassage' + pos, pos: pos + 'H' }
    );
}

// Keep only short scalar signal members in volatile memory. Bound work even
// for a malformed payload. A wrapped list must have one unambiguous reading.
function flatten(value) {
    const items = [];
    let budget = 32;
    function visit(v, key, depth) {
        if (--budget < 0 || depth > 5) return;
        if (v !== null && typeof v === 'object') {
            for (const k of Object.keys(v).slice(0, 16)) visit(v[k], k, depth + 1);
        } else if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && /^[A-Za-z0-9_+-]{1,48}$/.test(v))) {
            items.push({ key, v });
        }
    }
    visit(value, '', 0);
    return budget < 0 ? [] : items;
}

function level(v) {
    if (Number.isInteger(v) && v >= 0 && v <= 3) return v;
    if (typeof v === 'string' && /^(STUFE_)?[0-3]$/.test(v)) return Number(v.slice(-1));
    return null;
}

function decode(f, value) {
    const items = flatten(value);
    function one(names) {
        const matches = items.filter(x => names.indexOf(x.key) >= 0);
        return matches.length === 1 ? matches[0].v : undefined;
    }
    const result = { label: 'Не распознано', known: false, level: null, raw: '' };
    const details = [];
    if (!f.pos) {
        const v = one(['', f.name, f.key, 'level']);
        const n = level(v);
        if (n !== null) {
            result.level = n;
            result.label = n ? 'Ступень ' + n : 'Выкл.';
            result.known = true;
        }
        if (v !== undefined) details.push(String(v));
    } else {
        result.members = items.map(x => (x.key || f.name) + ' = ' + x.v);
        // Candidate names only. A remembered intensity or program is not
        // evidence of an active massage. Never interpret numeric flags as on.
        const p = f.pos;
        const flag = one(['', f.name, 'statusMassage' + p, 'statusMassage' + p.slice(0, 2)]);
        const strength = one(['statusIntensityPneumaticSeat' + p, 'statusPneumaticSeat' + p + 'Intensity']);
        const program = one(['statusProgramPneumaticSeat' + p, 'statusPneumaticSeat' + p + 'Program']);
        if(typeof program==='string' && /^PROGRAMM_[1-8]$/.test(program)) result.program=Number(program.slice(-1));
        else if(Number.isInteger(program)&&program>=1&&program<=8) result.program=program;
        if(flag==='SIGNAL_UNBEFUELLT'&&strength==='RESERVIERT')result.noStage=true;
        if (flag !== undefined) details.push(String(flag));
        if (strength !== undefined) details.push('Сила ' + strength);
        if (program !== undefined) {
            if (details.length) result.codeLines = [details.join('  /  '), 'Прогр. ' + program];
            details.push('Прогр. ' + program);
        }
        if (flag === 'MASSAGE_ACTIVE' || flag === 'MASSAGE_INACTIVE' || typeof flag === 'boolean') {
            const on = flag === 'MASSAGE_ACTIVE' || flag === true;
            result.active = on;
            result.intensity = on ? level(strength) : null;
            result.label = on ? 'Вкл.' : 'Выкл.';
            result.known = true;
            if (on && level(strength) !== null) result.label += ' · ' + level(strength);
        } else if (flag === 'SIGNAL_UNBEFUELLT') {
            // G32: the strength changed while the activity flag stayed unfilled.
            // Report the level independently. Do not infer motion or an off state.
            if (typeof strength === 'string' && /^STUFE_[123]$/.test(strength)) {
                result.reportedStrength = level(strength);
                result.label = 'Сила ' + result.reportedStrength;
            } else if (strength === 'RESERVIERT') {
                result.label = 'Нет ступени';
            }
        }
    }
    result.raw = details.join('  /  ') || items.slice(0, 4).map(x => x.key + '=' + x.v).join('  ') || 'Нет значения';
    return result;
}

function create(signals, clock, visible) {
    const now = clock || Date.now;
    let observer = null;
    let active = null, groups = [], rows = [], history = [], start = 0;
    let mode = null, serial = 0, checking = false, summary = false, epoch = 0;
    function resetCheck(on) {
        checking = on;
        summary = false;
        for (const row of rows) row.seen = 0;
    }
    function close(sub) {
        if (sub && sub.shutdown) Promise.resolve().then(() => sub.shutdown()).catch(() => {});
    }
    function clear(group, message) {
        if (group.iface === CLIMATE) { mode = null; epoch++; resetCheck(false); }
        for (const row of group.rows) {
            row.data = null;
            row.reason = row.missing ? 'Нет поля' : message;
        }
    }
    function sync(group) {
        const sub = group.sub;
        if (!sub || sub.error) return;
        if (sub.available === true) {
            if (group.offline) clear(group, 'Ожидание');
            group.connected = true;
            group.offline = false;
        } else if (group.connected && !group.offline) {
            group.offline = true;
            clear(group, 'Нет связи');
        }
    }
    function receive(group, row, value) {
        if (!group.alive || row.missing) return;
        sync(group);
        if (group.offline || (group.sub && group.sub.error)) return;
        const data = decode(row.field, value), t = now();
        if (row.data && (row.data.raw !== data.raw || row.data.label !== data.label)) {
            history.unshift({ field: row.field, from: row.data, to: data, sec: Math.floor((t - start) / 1000) });
            if (history.length > 6) history.pop();
        }
        // Only a new transition counts. Initial values and repeated polls do not.
        if (checking && !row.field.pos && row.data && row.data.known && data.known &&
            row.data.level !== data.level && t >= row.time && t - row.time < 15000) {
            row.seen |= 1 << data.level;
        }
        row.seq = ++serial;
        if (observer && (data.known || (data.members || flatten(value)).length))
            observer(row.field.name, data);
        row.data = data;
        row.time = t;
    }
    async function listen(group) {
        try {
            const handlers = {};
            const cfg = signals.loadConfig && signals.loadConfig(group.iface);
            for (const row of group.rows) {
                const name = row.field.name;
                if (cfg && cfg.fields && !cfg.fields[name]) {
                    row.missing = true;
                    row.reason = 'Нет поля';
                } else handlers[name] = value => receive(group, row, value);
            }
            if (group.iface === CLIMATE && cfg && cfg.fields && cfg.fields[MODE]) {
                handlers[MODE] = value => {
                    if (!group.alive) return;
                    sync(group);
                    if (!group.offline && !(group.sub && group.sub.error)) mode = { at: now(), values: modes(value) };
                };
            }
            if (!Object.keys(handlers).length) return;
            const sub = await signals.watch(group.iface, '1', handlers, null, { pollMs: 3000 });
            if (!group.alive) return close(sub);
            group.sub = sub;
            if (!sub || sub.error) clear(group, 'Недоступно');
            else sync(group);
        } catch (e) {
            if (group.alive) clear(group, 'Недоступно');
        }
    }
    function show(on) {
        if (active === on) return;
        active = on;
        for (const g of groups) { g.alive = false; close(g.sub); }
        groups = [];
        history = [];
        mode = null; epoch++; checking = false; summary = false;
        start = now();
        rows = FIELDS.map(field => ({ field, data: null, reason: 'Ожидание' }));
        if (!on) return;
        groups = [CLIMATE, MASSAGE].map(iface => ({
            iface, rows: rows.filter(r => r.field.iface === iface), alive: true
        }));
        groups.forEach(listen);
    }
    function snapshot() {
        groups.forEach(sync);
        const t = now();
        const climate = groups.find(g => g.iface === CLIMATE);
        const sub = climate && climate.sub;
        const online = !!(sub && !sub.error && sub.available === true);
        return {
            history, checking, summary, epoch, online,
            modes: online && mode && t >= mode.at && t-mode.at < 6000 ? mode.values : [null,null],
            rows: rows.map(r => {
                const age = r.data ? Math.max(0, Math.floor((t - r.time) / 1000)) : null;
                // Notification-only providers may stay quiet indefinitely.
                // Keep the last reading on the detail page with its age.
                const stale = age !== null && (t < r.time || age >= 15);
                const reason = r.reason === 'Ожидание' && t - start >= 8000 ? 'Нет данных' : r.reason;
                return { field: r.field, age, seq: r.seq, seen: r.seen || 0, data: r.data, stale,
                    label: stale ? 'Нет обновлений' : r.data ? r.data.label : reason };
            })
        };
    }
    show(visible !== false);
    return { show, snapshot, resetCheck,
        observe(fn) { observer = fn; },
        finishCheck() { if (checking) { checking = false; summary = true; } },
        massageProxy() {
            const g=groups.find(group=>group.iface===MASSAGE);
            return g && g.sub && !g.sub.error && g.sub.available===true ? g.sub.proxy : null;
        },
        climateProxy() {
            const g = groups.find(group => group.iface === CLIMATE);
            return g && g.sub && !g.sub.error && g.sub.available === true ? g.sub.proxy : null;
        },
        restart() { if (active) { show(false); show(true); } } };
}

module.exports = { create, decode, FIELDS, MODE, modes };
