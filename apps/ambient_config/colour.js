'use strict';
// Tab 2: ЦВЕТ — BMW Munich Cockpit v2.0 3D Luxury Cabin Hero + 2x3 Luxury Palette + Fine Hue & Brightness.
const { withAlpha: alpha } = require('./kit/canvas');
const fonts = require('./kit/fonts');
const Studio = require('./studio');
const S = require('./scenes');

const slider = { left: 822, right: 1484, y: 423 };
const sliderAt = (x, y) => x >= slider.left - 18 && x <= slider.right + 18 && Math.abs(y - slider.y) <= 28;
const sliderValue = x => Math.min(100, Math.max(5, Math.round(5 + 95 * (x - slider.left) / (slider.right - slider.left))));
const canShowCar = rhd => !rhd && fonts.has('g32cabin');
const text = Studio.white, dim = Studio.dim, champagne = Studio.champagne, seam = Studio.seam;
const mid = { align: 'center', literal: true }, right = { align: 'right', literal: true }, label = { literal: true };
const rgbCode = c => S.hex(c.rgb).toUpperCase();

const LUXURY_PALETTE = [
    { id: 'alpina',  name: 'ALPINA Синий', sub: 'Сапфир',     rgb: [32, 120, 255] },
    { id: 'emerald', name: 'Изумруд',      sub: 'Холодный',   rgb: [0, 212, 148] },
    { id: 'champ',   name: 'Шампань',      sub: 'Luxury',     rgb: [222, 192, 138] },
    { id: 'amber',   name: 'Янтарь',       sub: 'Классика',   rgb: [255, 157, 46] },
    { id: 'ruby',    name: 'Рубин',        sub: 'Спорт',      rgb: [255, 48, 68] },
    { id: 'ice',     name: 'Лунный лёд',   sub: 'Кристалл',   rgb: [232, 244, 255] }
];

function colorDist(a, b) {
    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

function draw(cv, t, v) {
    const { upper, lower } = v.look;
    const c = v.part === 'lower' ? lower : upper;
    const upHex = S.hex(upper.rgb), loHex = S.hex(lower.rgb);
    const activeHex = S.hex(c.rgb);
    Studio.backdrop(cv, {
        accent: activeHex,
        heroGlow: activeHex,
        glowX: 372,
        glowY: 255,
        glowSize: 760,
        glowAlpha: 0.14,
        fiber: ['#0c40a8', upHex, loHex]
    });

    if (v.fallback) {
        cv.text('ПАЛИТРА КОНТУРОВ САЛОНА  ·  ШТАТНЫЕ СЛОТЫ BMW', 48, 84, 15, champagne, label);
        Studio.hairline(cv, 48, 102, 1504, false);
        cv.text('Нет ответа от блока кузова', 48, 154, 34, text, label);
        cv.text('Выберите штатный слот BMW или повторите поиск модулей:', 48, 192, 20, t.warn, label);
        for (let i = 0; i < v.slots; i++) {
            const n = i + 1;
            const bx = 48 + (i % 6) * 252, by = 230 + Math.floor(i / 6) * 86;
            Studio.rotary(cv, 'slot-' + n, bx, by, 232, 66, 'Слот ' + n, v.available ? () => v.slot(n) : null, n === v.current, t.sel);
        }
        Studio.rotary(cv, 'again', 48, 444, 360, 48, 'Повторить поиск', v.again, true, t.sel);
        Studio.rotary(cv, 'light-diag', 1312, 444, 240, 48, 'Диагностика', v.diagnostics, false, t.sel);
        return;
    }

    // LEFT HERO: Live 3D Luxury Cabin Render (or rotatable 3D scheme)
    if (v.model) {
        v.drawModel();
        Studio.rotary(cv, 'reset', 508, 326, 186, 44, 'Сбросить ракурс', v.reset, false, t.sel);
    } else {
        Studio.cabinHero(cv, 22, 62, 700, 390, {
            night: t.cabinNight,
            upper,
            lower,
            lights: v.lights, decorLower: v.decorLower
        });
        // Interactive cabin touch areas
        if (cv.own) {
            cv.target(220, 110, 420, 110, () => v.pick('upper'), 'map-upper', 4);
            cv.target(180, 230, 420, 140, () => v.pick('lower'), 'map-lower', 4);
        }
    }
    if (canShowCar(v.rhd)) Studio.rotary(cv, 'view-toggle', 508, 386, 186, 42, v.model ? 'Вид G32' : '3D-схема', v.toggle, v.model, t.sel);
    if (v.profile) {
        Studio.blade(cv, 46, 446, 44, t.sel, 4);
        cv.text('ПРОФИЛЬ ' + String(v.profile).toUpperCase(), 66, 476, 20, t.sel, label);
    } else {
        Studio.rotary(cv, 'car', 46, 444, 204, 48, 'Штатный цвет', v.stock, !v.on, t.sel);
        Studio.rotary(cv, 'save', 264, 444, 204, 48, 'В избранное', v.save, false, champagne);
        Studio.rotary(cv, 'light-diag', 482, 444, 204, 48, 'Диагностика', v.diagnostics, !!v.error, t.sel);
    }

    // RIGHT WING: Zone Selector + 2x3 Luxury Palette + Fine Hue + Sculptural Brightness
    const rx = 766, rw = 786;
    if (v.notice) Studio.fitLabel(cv, v.notice, rx + rw, 84, 342, 15, v.warn ? t.warn : dim, right);
    Studio.hairline(cv, rx, 100, rw, true);

    // Zone selector row (y=112..156)
    const parts = [['all', 'Весь салон'], ['upper', 'Верхний контур'], ['lower', 'Нижний контур']];
    parts.forEach(([part, name], i) => {
        const x = rx + i * 266;
        Studio.rotary(cv, 'part-' + part, x, 112, 254, 44, name, () => v.pick(part), v.part === part, activeHex);
    });

    // 2x3 Luxury Palette Tiles (y=170..312)
    const gapX = 16, gapY = 12;
    const tileW = Math.floor((rw - gapX * 2) / 3);
    const tileH = 66;
    LUXURY_PALETTE.forEach((p, i) => {
        const col = i % 3, row = Math.floor(i / 3);
        const x = rx + col * (tileW + gapX), y = 170 + row * (tileH + gapY);
        const pHex = S.hex(p.rgb);
        const active = colorDist(c.rgb, p.rgb) < 45;
        if (active) {
            cv.card(x, y, tileW, tileH, 3, [[0, alpha(pHex, 0.24)], [1, alpha(pHex, 0.06)]]);
            cv.line(x, y + tileH - 2, x + tileW, y + tileH - 2, 2.5, pHex);
        } else {
            cv.card(x, y, tileW, tileH, 3, [[0, '#0a1220'], [1, '#050a12']]);
            cv.line(x, y + tileH - 1, x + tileW, y + tileH - 1, 1, alpha('#8bd4ff', 0.14));
        }
        Studio.orb(cv, x + 32, y + tileH / 2, 15, p.rgb, active);
        cv.text(p.name, x + 62, y + 32, 18, active ? text : '#d6e3f2', label);
        cv.text(p.sub, x + 62, y + 52, 13, active ? '#8bd4ff' : dim, label);
        if (cv.own) {
            const run = v.paint ? () => v.paint(p.rgb) : (p.id === 'ice' ? v.white : () => v.hue(15));
            cv.target(x, y, tileW, tileH, run, 'pal-' + p.id, 4);
        }
    });

    // Fine Hue + White row (y=328..372)
    cv.text('ТОНКИЙ ОТТЕНОК', rx, 355, 14, '#7d96b6', label);
    Studio.rotary(cv, 'h-', rx + 168, 330, 56, 40, '<', () => v.hue(-15), false, activeHex);
    Studio.orb(cv, rx + 258, 350, 12, c.rgb, true);
    cv.text(rgbCode(c), rx + 282, 357, 18, text, label);
    Studio.rotary(cv, 'h+', rx + 392, 330, 56, 40, '>', () => v.hue(15), false, activeHex);
    Studio.rotary(cv, 'white', rx + 464, 330, 152, 40, 'Белый', v.white, rgbCode(c) === '#FFFFFF', '#e8f4ff');
    cv.text('В ' + upper.bright + '% · Н ' + lower.bright + '%', rx + rw, 356, 15, '#8bd4ff', right);

    // Brightness Slider (y=390..434)
    const dual = v.part === 'all' && upper.bright !== lower.bright;
    cv.text(v.part === 'all' ? 'ОБЩАЯ ЯРКОСТЬ' : v.part === 'upper' ? 'ЯРКОСТЬ ВЕРХНЕЙ ЗОНЫ' : 'ЯРКОСТЬ НИЖНЕЙ ЗОНЫ', rx, 392, 13, '#7d96b6', label);
    cv.text(dual ? upper.bright + '% / ' + lower.bright + '%' : c.bright + '%', slider.right, 392, 18, text, right);

    Studio.rotary(cv, 'b-', rx, 402, 46, 42, '-', () => v.adjust(-10), false, activeHex);
    const point = spec => slider.left + (slider.right - slider.left) * (spec.bright - 5) / 95;
    const knob = point(c);
    const sy = 423;
    cv.roundRect(slider.left, sy - 2.5, slider.right - slider.left, 5, 2.5, '#19273b');
    if (knob > slider.left) {
        cv.roundRect(slider.left, sy - 5.5, knob - slider.left, 11, 5, alpha(activeHex, 0.24));
        cv.roundRect(slider.left, sy - 2.5, knob - slider.left, 5, 2.5, activeHex);
    }
    cv.circle(knob, sy, 15, alpha(activeHex, 0.30));
    cv.circle(knob, sy, 8, text);
    Studio.rotary(cv, 'b+', rx + rw - 46, 402, 46, 42, '+', () => v.adjust(10), false, activeHex);

    // Bottom right Done button when editing driving-mode profile
    if (v.profile) {
        Studio.rotary(cv, 'done', rx + rw - 260, 452, 260, 44, 'Готово', v.done, true, t.sel);
    }
}

function diagnostics(cv, t, lights, others, back) {
    others = others || {};
    const comfort = typeof others === 'boolean' ? others : others.comfort;
    const reason = others.status ? require('./others').description(others.status) : 'Светом управляет Comfort';
    const report = lights.status, last = report.last, accent = '#4ea8ff';
    Studio.backdrop(cv, { accent, heroGlow: '#0c40a8', fiber: ['#0c40a8', accent, Studio.emerald] });
    Studio.blade(cv, 48, 72, 34, accent, 4);
    cv.text('ДИАГНОСТИКА ПОДСВЕТКИ · BDC / LIN', 68, 98, 26, text, label);
    const status = comfort ? reason : lights.notice ||
        (lights.state === 'none' ? 'Нет связи с подсветкой' : lights.state === 'finding' ? 'Поиск модулей' : 'Нет текущих ошибок');
    cv.text(status, 1552, 96, 20, lights.error || lights.state === 'none' || comfort ? t.warn : Studio.emerald, right);
    Studio.hairline(cv, 48, 116, 1504, false);
    const row = (x, y, w, name, value, colour) => {
        cv.card(x, y, w, 82, 4, [[0, '#0a1220'], [1, '#050912']]);
        cv.line(x, y + 81, x + w, y + 81, 1, seam);
        cv.text(String(name).toUpperCase(), x + 22, y + 30, 14, dim, label);
        cv.text(String(value), x + 22, y + 62, 23, colour || text, label);
    };
    const when = ms => {
        const d = new Date(ms);
        return [d.getHours(), d.getMinutes(), d.getSeconds()].map(v => ('0' + v).slice(-2)).join(':');
    };
    const op = { read: 'Чтение модулей', write: 'Изменение света', release: 'Возврат штатного света' };
    row(48, 132, 486, 'Модулей в списке', lights.lights.length);
    row(48, 226, 486, 'Команд подтверждено BDC', lights.writes);
    row(48, 320, 486, 'Ошибок за сеанс', report.count + '  ·  Канал занят: ' + report.busyCount);
    row(552, 132, 1000, 'Последняя ошибка', last ? when(last.at) + ' · ' + op[last.op] + ' · Шина ' + (last.bus + 1) : 'Нет записей');
    row(552, 226, 1000, 'Код ответа', last ? last.code : '—', last ? t.warn : dim);
    row(552, 320, 1000, 'Управление', comfort ? 'Пауза (Comfort)' : lights.held ? 'Приостановлено' : lights.state === 'finding' ? 'Поиск модулей' :
        lights.state === 'none' ? 'Нет модулей' : lights.scene ? 'G32 Light' : 'Штатный свет BMW',
        comfort || lights.state === 'none' ? t.warn : Studio.emerald);
    Studio.rotary(cv, 'light-diag-back', 48, 444, 300, 48, 'Вернуться к цвету', back, true, accent);
    cv.text(others.status ? 'Проверка Comfort: ' + (others.checkedAt ? when(others.checkedAt) : '—') + ' · ' + reason :
        'Последняя ошибка сохраняется до перезапуска приложения', 1552, 474, 17, dim, right);
}

module.exports = { draw, diagnostics, sliderAt, sliderValue, canShowCar };
