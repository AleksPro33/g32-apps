'use strict';
/**
 * ready.js - Warm-Up's Ready? tab (from Ready Check, #252): is the car ready for harder driving, and may I switch off
 * after it? Its judgement is kept apart from the drawing so it can be tested.
 *
 *   checks(s, set) -> [{ key, label, value, unit, text, state: 'ok' | 'cold' | 'check' | 'hot' | 'none', scale, zones }]
 *       s   = { oil, coolant, gearbox, soc12, range, fuel, tyres: { lowest, which } } (deg C, %, km, l, share of target)
 *       set = { warmOil, warmCoolant, warmGearbox }
 *   verdict(list) -> { word: 'Ready' | 'Not yet' | 'Too hot' | 'No data', state, why, notes: [text] }
 *   draw(cv, t, s) the page: the verdict with its reason, "ready in about", what else to check, the turbo cool-down
 *       (Warm-Up's own estimate, the same countdown as on the Warm-up tab) with the last 3 minutes of rpm and power,
 *       and a card for each thing checked: its value, a bar with its bands (cold, ready, hot) and a marker
 *       s = { list, verdict, eta, outside, cool: { left, need, done, gentle } | null, power: [[t, rpm, kw]], now, T, tU }
 *
 * Temperatures decide the verdict (cold: NOT YET, too hot: TOO HOT). The 12 V battery, fuel and tyres never block
 * it: they are things to check, listed under it.
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');

const isNum = (v) => typeof v === 'number' && isFinite(v);
const GO = '#2fd27a';
// above these the value is no longer "fine" (check) and then too hot; the Warm-up tab eases off the gearbox at 125 deg C
const HOT = { oil: [120, 135], coolant: [110, 118], gearbox: [110, 125] };
const NAMES = { oil: 'масло', coolant: 'ОЖ', gearbox: 'АКПП' };
const SHORT = { oil: 'Oil', coolant: 'Coolant', gearbox: 'ATF' };
function alert(s) {
    for (const level of [1, 0]) {
        const keys = Object.keys(HOT).filter(k => isNum(s[k]) && s[k] >= HOT[k][level]);
        if (keys.length) return {
            critical: level === 1,
            text: (level ? 'Перегрев · ' : 'Высокая t° · ') + keys.map(k => NAMES[k]).join(', '),
            ascii: (level ? 'HOT ' : 'Check ') + keys.map(k => SHORT[k]).join('/'),
        };
    }
    return null;
}
const PILL = { ok: 'OK', cold: 'Прогрев', check: 'Проверить', hot: 'Перегрев', none: 'Нет данных' };
const HARD_RPM = 3800, HARD_KW = 90, GENTLE_RPM = 2800;   // as the cool-down in main.js

function temp(key, label, v, warm) {
    const [check, hot] = HOT[key];
    const zones = [{ from: -40, to: warm, color: 'cold' }, { from: warm, to: check, color: 'go' }, { from: check, to: hot, color: 'warn' }, { from: hot, to: 160, color: 'crit' }];
    const base = { key, label, value: v, unit: 'C', scale: [0, 150], zones, temp: true, warm };
    if (!isNum(v)) return Object.assign(base, { state: 'none', text: 'Нет свежих данных' });
    if (v < warm) return Object.assign(base, { state: 'cold', text: 'Прогрев' });
    if (v >= hot) return Object.assign(base, { state: 'hot', text: 'Выше верхнего порога' });
    if (v >= check) return Object.assign(base, { state: 'check', text: 'Температура повышена' });
    return Object.assign(base, { state: 'ok', text: 'В диапазоне' });
}

function checks(s, set) {
    const out = [
        temp('oil', 'Engine oil', s.oil, set.warmOil),
        temp('coolant', 'ОЖ двигателя', s.coolant, set.warmCoolant),
        temp('gearbox', 'Gearbox oil', s.gearbox, set.warmGearbox),
    ];
    const b = s.soc12;
    out.push({ key: 'battery', label: '12 V battery', value: b, unit: '%', scale: [0, 100],
        zones: [{ from: 0, to: 50, color: 'crit' }, { from: 50, to: 70, color: 'warn' }, { from: 70, to: 100, color: 'go' }],
        state: !isNum(b) ? 'none' : b < 70 ? 'check' : 'ok',
        text: !isNum(b) ? 'Нет свежих данных' : b < 50 ? 'Низкий заряд' : b < 70 ? 'Заряд ниже 70%' : 'Заряд в норме' });
    const r = s.range;
    out.push({ key: 'fuel', label: 'Fuel', value: r, unit: 'км', scale: [0, 800],
        zones: [{ from: 0, to: 80, color: 'crit' }, { from: 80, to: 150, color: 'warn' }, { from: 150, to: 800, color: 'go' }],
        state: !isNum(r) ? 'none' : r < 150 ? 'check' : 'ok',
        text: !isNum(r) ? 'Нет свежих данных' : (r < 80 ? 'Мало топлива' : r < 150 ? 'Осталось менее 150 км' : 'Запас хода') + (isNum(s.fuel) ? ', ' + Math.round(s.fuel) + ' л в баке' : '') });
    const ty = s.tyres || {}, lo = ty.lowest;
    const partial = ty.count !== 4;
    const tyreText = !isNum(lo) ? 'Нет свежих данных' :
        (partial && lo >= 0.95 ? 'Данные ' + (ty.count || 0) + '/4' :
            (ty.which || '') + (partial ? ' · ' + (ty.count || 0) + '/4' : '')) +
        (isNum(ty.age) ? ' · ' + ty.age + ' с' : '');
    out.push({ key: 'tyres', label: 'Tyre pressure', value: isNum(lo) && (!partial || lo < 0.95) ? Math.round(lo * 100) : null, unit: '%', scale: [70, 110],
        zones: [{ from: 70, to: 90, color: 'crit' }, { from: 90, to: 95, color: 'warn' }, { from: 95, to: 110, color: 'go' }],
        state: !isNum(lo) ? 'none' : partial || lo < 0.95 ? 'check' : 'ok',
        text: tyreText });
    return out;
}

function verdict(list) {
    const temps = list.filter((c) => c.temp), seen = temps.filter((c) => c.state !== 'none');
    const notes = list.filter((c) => !c.temp && c.state === 'check').map(c =>
        c.key === 'tyres' ? 'Шины · ' + c.text : c.key === 'battery' ? 'Заряд АКБ ' + c.value + '%' : 'Запас хода ' + c.value + ' км');
    const hot = temps.filter((c) => c.state === 'hot'), cold = temps.filter((c) => c.state === 'cold');
    const names = l => l.map(c => ({oil:'масло двигателя',coolant:'ОЖ',gearbox:'масло АКПП'})[c.key]).join(', ');
    if (!seen.length) return { word: 'Нет данных', state: 'none', why: 'Нет свежих температур масла, ОЖ и АКПП.', notes };
    if (hot.length) return { word: 'Перегрев', state: 'hot', why: 'Высокая температура (' + names(hot) + ').', notes };
    const elevated = temps.filter(c => c.state === 'check');
    if (elevated.length) return { word: 'Внимание', state: 'check', why: 'Повышенная температура (' + names(elevated) + ').', notes };
    if (cold.length) return { word: 'Прогрев', state: 'cold', why: 'Ниже порога прогрева (' + names(cold) + ').', notes };
    if (seen.length !== 3) return { word: 'Нет данных', state: 'none', why: 'Нужны свежие температуры масла, ОЖ и АКПП.', notes };
    return { word: 'В норме', state: 'ok', why: 'Три температуры в заданных пределах. Расчёт без поправки на Stage 1.', notes };
}

/* ---------------- drawing ---------------- */
const zoneCol = (t, c) => (c === 'go' ? GO : c === 'cold' ? t.cold || '#4aa8ff' : c === 'warn' ? t.warn : t.crit);
const stateCol = (t, st) => (st === 'ok' ? GO : st === 'cold' ? t.cold || '#4aa8ff' : st === 'check' ? t.warn : st === 'hot' ? t.crit : t.dim);

/** Words wrapped into lines no wider than w. */
function wrap(cv, text, size, w) {
    const out = [];
    let line = '';
    String(text).split(' ').forEach((word) => {
        const next = line ? line + ' ' + word : word;
        if (line && cv.textWidth(next, size) > w) { out.push(line); line = word; } else line = next;
    });
    if (line) out.push(line);
    return out;
}

/** A bar from scale[0] to scale[1] in its bands, a marker at v, the band edges written under it. */
function band(cv, t, x, y, w, h, c, v, T) {
    const [lo, hi] = c.scale, X = (val) => x + G.clamp((val - lo) / (hi - lo), 0, 1) * w;
    cv.roundRect(x, y, w, h, h / 2, t.track);
    c.zones.forEach((z) => {
        const a = X(Math.max(z.from, lo)), b = X(Math.min(z.to, hi));
        if (b - a > 1) cv.fillRect(a, y + 2, b - a, h - 4, withAlpha(zoneCol(t, z.color), 0.45));
    });
    const edges = (c.edges || c.zones.map((z) => z.from)).filter((e) => e > lo && e < hi);
    edges.forEach((e) => cv.text(String(Math.round(T(e))), X(e), y + h + 18, 14, t.dim, { align: 'center' }));
    if (isNum(v)) {
        const mx = X(v);
        cv.fillRect(mx - 2, y - 7, 4, h + 14, t.text);
        cv.fill([[mx - 8, y - 14], [mx + 8, y - 14], [mx, y - 5]], t.text);
    }
}

/** The cool-down: seconds left as a big number, a bar, and rpm and power over the last 3 minutes. */
function cooldown(cv, t, x, y, w, s) {
    const c = s.cool, left = Math.max(0, Math.ceil(c.left));
    cv.text('Охлаждение · расчёт', x, y, 15, t.warn, { font: 'bold', spacing: 0.3 });
    const lw = cv.text(String(left), x, y + 46, 40, left ? t.text : GO, { font: 'num' }) || 40;
    cv.text(left ? 'с по расчёту' : 'с · таймер истёк', x + 8 + lw, y + 46, 16, t.dim);
    const f = c.need ? G.clamp(c.done / c.need, 0, 1) : 1;
    cv.roundRect(x, y + 58, w, 8, 4, t.track);
    if (f > 0) cv.roundRect(x, y + 58, Math.max(8, w * f), 8, 4, GO);
    const pts = s.power || [], top = Math.max(7000, ...pts.map((p) => p[1] || 0));
    G.chart(cv, t, x - 36, y + 74, w + 36, 78, { padLeft: 36, padBottom: 18, xMin: -3, xMax: 0, xStep: 1, yMin: 0, yMax: top, yStep: top / 2,
        yFmt: (v) => (v ? Math.round(v / 1000) + 'k' : '0'), xFmt: (v) => (v === 0 ? 'сейчас' : v + ' мин'),
        marks: [{ y: HARD_RPM, color: t.crit }, { y: GENTLE_RPM, color: GO }],
        series: [{ pts: pts.map((p) => [(p[0] - s.now) / 60000, p[1]]), color: t.accent, width: 2 },
            { pts: pts.map((p) => [(p[0] - s.now) / 60000, (p[2] || 0) / HARD_KW * HARD_RPM]), color: t.warn, width: 1.5 }] });
    cv.text('Обороты и мощность за 3 мин', x + w, y + 74, 13, t.dim, { align: 'right' });
}

function draw(cv, t, s) {
    const vd = s.verdict, col = stateCol(t, vd.state);
    G.panel(cv, t, 24, 44, 440, 468, null);
    cv.roundRect(44, 60, 400, 84, 14, withAlpha(col, 0.16));
    cv.text(vd.word, 244, 120, vd.word.length > 7 ? 46 : 54, col, { align: 'center', font: 'bold', spacing: 0.3 });
    let y = 172;
    wrap(cv, vd.why, 18, 392).forEach((l) => { cv.text(l, 48, y, 18, t.text); y += 24; });
    if (isNum(s.eta) && vd.state === 'cold') {
        cv.text('Прогноз до порога ~' + Math.max(1, Math.round(s.eta)) + ' мин', 48, y + 8, 16, t.text, { font: 'bold', spacing: 0.3 });
        y += 30;
    }
    if (vd.notes.length) {
        y += 10;
        cv.text('Проверьте', 48, y, 14, t.warn, { font: 'bold', spacing: 0.3 });
        vd.notes.forEach(n => { y += 20; cv.text(n, 48, y, 16, t.text); });
    }
    if (s.cool) cooldown(cv, t, 48, Math.max(y + 20, 328), 392, s);
    else if (isNum(s.outside)) {
        const o = Math.round(s.T(s.outside)) + s.tU();
        cv.text('На улице ' + o, 48, 494, 15, t.dim);
    }
    const W0 = 480, cw = 354, gap = 17, ch = 226;
    s.list.forEach((c, i) => {
        const x = W0 + (i % 3) * (cw + gap), yy = 44 + Math.floor(i / 3) * (ch + 16), sc = stateCol(t, c.state);
        G.panel(cv, t, x, yy, cw, ch, c.label);
        const word = c.temp && c.state === 'ok' ? 'В норме' : c.temp && c.state === 'check' ? 'Повышена' : PILL[c.state];
        G.pill(cv, t, x + cw - 120, yy + 14, 104, 28, word, { color: sc, size: 15, spacing: 0.3 });
        const val = c.temp ? s.T(c.value) : c.value, unit = c.temp ? s.tU() : c.unit;
        const vw = cv.text(isNum(val) ? String(Math.round(val)) : '--', x + 20, yy + 104, 52, isNum(val) ? t.text : t.dim, { font: 'num' }) || 60;
        cv.text(unit + (c.key === 'tyres' && isNum(val) ? ' от цели' : ''), x + 28 + vw, yy + 104, 20, t.dim);
        cv.text(c.text + (c.temp && c.state === 'cold' ? ' до ' + Math.round(s.T(c.warm)) + s.tU() : ''), x + 20, yy + 134, 16, c.state === 'none' ? t.dim : t.text);
        const scale = c.temp ? { scale: [0, 150], zones: c.zones, edges: [c.warm, c.zones[3].from] } : c;
        band(cv, t, x + 20, yy + 166, cw - 40, 14, scale, c.value, c.temp ? s.T : (v) => v);
    });
}

module.exports = { checks, verdict, draw, HOT, alert };
