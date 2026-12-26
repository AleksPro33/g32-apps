'use strict';
// Tab 4: ЭФФЕКТЫ — BMW Munich Cockpit v2.0 with 3D Luxury Cabin Hero & 2-Column Borderless Blade Grid.
const S = require('./scenes');
const Studio = require('./studio');
const Colour = require('./colour');
const { withAlpha: alpha } = require('./kit/canvas');

const text = Studio.white, dim = Studio.dim, champagne = Studio.champagne, seam = Studio.seam, red = [255, 22, 28];
const mid = { align: 'center', literal: true }, right = { align: 'right', literal: true }, label = { literal: true };
const names = {
    solid: ['Постоянный свет', 'Ровная яркость обеих зон'],
    breathing: ['Дыхание', 'Плавная смена яркости'],
    rainbow: ['Радуга', 'Все оттенки по кругу'],
    fade: ['Переливание', 'Переход между цветами зон'],
    wave: ['Цветная волна', 'Смена цвета по салону']
};
const lamps = Studio.lamps;

function icon(cv, kind, x, y, l) {
    const a = l.upper.rgb, b = l.lower.rgb;
    if (kind === 'solid') {
        cv.roundRect(x, y - 8, 56, 5, 2.5, a);
        cv.roundRect(x, y + 3, 56, 5, 2.5, b);
    } else if (kind === 'breathing') {
        for (let i = 0; i < 9; i++) {
            const h = 6 + 20 * Math.pow(Math.sin(Math.PI * i / 8), 2);
            cv.roundRect(x + 6 * i, y - h / 2, 3.5, h, 2, alpha(a, h / 28 + .08));
        }
    } else if (kind === 'wave') {
        const points = [];
        for (let i = 0; i <= 18; i++) points.push([x + i * 3, y + 8 * Math.sin(i * Math.PI / 9)]);
        cv.polyline(points, 7, alpha(a, .2));
        cv.polyline(points.slice(0, 10), 3.5, a);
        cv.polyline(points.slice(9), 3.5, b);
    } else {
        const ramp = kind === 'fade' ? [S.hex(a), S.hex(b)] : ['#ff4353', '#ffad25', '#e8fa51', '#16ea83', '#22ceff', '#575bff', '#db4cff'];
        cv.rampRect(x, y - 6, 56, 12, 6, ramp);
    }
}

function draw(cv, t, v) {
    const l = v.look;
    const alert = v.test;
    const upHex = S.hex(l.upper.rgb), loHex = S.hex(l.lower.rgb);
    Studio.backdrop(cv, { accent: t.sel, heroGlow: upHex, glowX: 380, glowY: 255, glowSize: 740, glowAlpha: 0.14, fiber: ['#0c40a8', upHex, loHex] });

    // Left Hero: Real 3D Luxury Cabin render (or rotatable 3D scheme if user toggled)
    const illustration = Colour.canShowCar(v.rhd);
    const hazard = alert === 'hazardRed';
    const door = alert === 'doorRed';
    const side = door ? (v.rhd ? 1 : -1) : -1;
    const scene = l;
    const flashing = door || alert === 'turnGlow' || hazard;
    const frontOnly = door || (!hazard && v.front);
    const flashSide = hazard ? 'both' : side;
    if (v.model && !v.alerts || !illustration) {
        v.drawModel(light => {
            const normal = S.lightAt(scene, light, v.ms);
            if (!flashing || !/ door (line|top)$/i.test(light.name || '')) return normal;
            const doorSide = /^driver /i.test(light.name) !== !!v.rhd ? -1 : 1;
            if ((flashSide !== 'both' && flashSide !== doorSide) || (frontOnly && light.y >= .5)) return normal;
            return { rgb: door || hazard ? red : v.turnRgb, bright: v.lit ? 100 : 0 };
        });
        if (!v.alerts) Studio.rotary(cv, 'fx-reset', 508, 386, 186, 42, 'Сбросить ракурс', v.reset, false, t.sel);
    } else {
        Studio.cabinHero(cv, 22, 60, 700, 390, {
            night: t.cabinNight,
            upper: scene.upper, lower: scene.lower, scene, ms: v.ms, lights: v.lights, decorLower: v.decorLower,
            flashSide: flashing && v.lit ? flashSide : 0,
            darkSide: flashing && !v.lit ? flashSide : 0,
            flashRgb: door || hazard ? red : v.turnRgb,
            warningBoth: door && v.blinkBoth, frontOnly
        });
    }
    Studio.rotary(cv, 'fx-colour', 46, 444, 200, 48, 'Цвета зон', v.colour, false, upHex);
    if (!v.profile) Studio.rotary(cv, 'car2', 260, 444, 210, 48, 'Штатный цвет', v.stock, !v.on && !v.draft, t.sel);
    if (illustration && !v.alerts) {
        Studio.rotary(cv, 'fx-view', 506, 444, 180, 48, v.model ? 'Вид G32' : '3D-схема', v.toggleView, v.model, t.sel);
    }

    // Right Wing Header (status integrated cleanly without overlapping 3D cabin)
    const rx = 766, rw = 786;
    const activeTitle = (names[l.kind] || names.solid)[0];
    const rightStatus = v.alerts ? (alert ? 'Тест на экране' : 'Предупреждения') : v.notice || activeTitle;
    Studio.fitLabel(cv, rightStatus, rx + rw, 86, 342, 15, v.warn && !v.alerts ? t.warn : dim, right);
    Studio.hairline(cv, rx, 102, rw, true);

    if (v.alerts) {
        const modes = [
            ['turnGlow', 'Поворотники', v.front ? 'Передняя дверь со стороны поворота' : 'Обе двери со стороны поворота'],
            ['doorRed', 'Открытая дверь', 'Красная вспышка на открытой двери'],
            ['hazardRed', 'Красная аварийка', 'Верхние полосы всех четырёх дверей']
        ];
        modes.forEach(([key, name, detail], i) => {
            const y = 122 + i * 98, on = v.flags[key], act = alert === key;
            const c = i ? '#ff4558' : '#ff9d2e';
            cv.fillRect(rx, y + 6, 3, 72, on ? c : alpha('#8bd4ff', 0.2));
            cv.line(rx, y + 86, rx + rw, y + 86, 1, seam);
            Studio.orb(cv, rx + 34, y + 42, 14, i ? red : v.turnRgb, on);
            cv.text(name, rx + 68, y + 38, 24, text, label);
            cv.text(detail, rx + 68, y + 66, 17, dim, label);
            Studio.rotary(cv, 'test-' + key, rx + 496, y + 20, 156, 44, act ? 'Стоп' : 'Проверка', () => v.tryAlert(key), act, c);
            Studio.togglePill(cv, rx + 690, y + 42, on, c);
            if (cv.own) cv.target(rx + 670, y + 8, 114, 70, () => v.toggle(key), 'tog-' + key, 4);
        });
        Studio.rotary(cv, 'turn-colour', rx, 444, 370, 48, 'Цвет и двери поворотника', v.turns, false, '#ff9d2e');
        Studio.rotary(cv, 'fx-back', rx + 390, 444, 396, 48, 'К эффектам', v.back, true, t.sel);
        return;
    }

    // 2-Column Borderless Blade Grid (matches 06-light-04-fx.png)
    const items = S.KINDS.map((k, idx) => ({
        key: 'k-' + k,
        num: '0' + (idx + 1),
        title: names[k][0],
        sub: names[k][1],
        active: k === l.kind && (v.on || v.draft),
        fn: () => v.choose(k),
        kind: k
    }));
    items.push({
        key: 'fx-alerts',
        num: '06',
        title: 'Предупреждения',
        sub: 'Двери · Поворотники · Аварийка',
        active: false,
        fn: v.open,
        kind: null
    });

    const colW = 380, rowH = 82, gapX = 26, gapY = 12;
    items.forEach((it, i) => {
        const col = i % 2, row = Math.floor(i / 2);
        const x = rx + col * (colW + gapX), y = 120 + row * (rowH + gapY);
        if (it.active) {
            cv.gradientRect(x, y, colW, rowH, [[0, alpha(t.sel, 0.22)], [1, alpha(t.sel, 0.02)]]);
            cv.fillRect(x, y, 3.5, rowH, t.sel);
        } else {
            cv.fillRect(x, y, 2, rowH, alpha('#8bd4ff', 0.20));
        }
        cv.line(x, y + rowH, x + colW, y + rowH, 1, alpha('#8bd4ff', 0.09));
        cv.text(it.num + ' · ' + it.title, x + 18, y + 36, 21, it.active ? text : '#d6e3f2', label);
        cv.text(it.sub, x + 18, y + 63, 15, it.active ? '#8bd4ff' : dim, label);
        if (it.kind) icon(cv, it.kind, x + colW - 72, y + 40, l);
        if (cv.own && it.fn) cv.target(x, y, colW, rowH, it.fn, it.key, 4);
    });

    // Speed selector + Apply/Cancel rotary bar
    cv.text('СКОРОСТЬ', rx, 418, 15, '#7d96b6', label);
    ['Медленно', 'Обычно', 'Быстро'].forEach((name, i) => {
        const sx = rx + 114 + i * 150;
        Studio.rotary(cv, 'sp-' + (i + 1), sx, 396, 138, 36, name, () => v.speed(i + 1), (l.speed || 2) === i + 1, t.sel);
    });
    Studio.rotary(cv, 'fx-cancel', rx + 382, 444, 188, 48, 'Отмена', v.draft ? v.cancel : null, false, t.sel);
    Studio.rotary(cv, v.profile ? 'done' : 'fx-apply', rx + 584, 444, 202, 48, v.profile ? 'Готово' : 'Применить', v.draft || v.profile ? v.apply : null, !!v.draft, t.sel);
}

module.exports = { draw, lamps, icon, names };
