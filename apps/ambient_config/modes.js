'use strict';
// Tab 5: РЕЖИМЫ — BMW Munich Cockpit v2.0 3D Luxury Cabin Preview + 4 Driving Modes & Dynamic Triggers.
const { withAlpha: alpha } = require('./kit/canvas');
const Studio = require('./studio');

const styles = {
    sport:    ['#ff4558', [255, 27, 42],   95, [255, 87, 9],   75, 'solid',     2],
    comfort:  ['#8bd4ff', [32, 120, 255],  74, [222, 192, 138], 55, 'solid',    2],
    eco:      ['#00d494', [0, 245, 153],   70, [0, 201, 213],  52, 'breathing', 1],
    adaptive: ['#dec08a', [222, 192, 138], 84, [139, 212, 255], 68, 'fade',     2],
    hybrid:   ['#43ddcb', [0, 221, 167],   75, [50, 139, 255], 55, 'solid',     2],
    electric: ['#69bcff', [31, 151, 255],  80, [0, 221, 247],  60, 'solid',     2]
};
const accent = id => (styles[id] || styles.comfort)[0];
function preset(id) {
    const [, a, upper, b, lower, kind, speed] = styles[id] || styles.comfort;
    return { kind, speed, upper: { rgb: a.slice(), bright: upper }, lower: { rgb: b.slice(), bright: lower } };
}

const text = Studio.white, dim = Studio.dim, champagne = Studio.champagne, seam = Studio.seam;
const label = { literal: true }, right = { align: 'right', literal: true }, mid = { align: 'center', literal: true };
const effects = { solid: 'Постоянный свет', breathing: 'Дыхание', rainbow: 'Радуга', fade: 'Переливание', wave: 'Цветная волна' };

function draw(cv, t, v) {
    const id = v.selected, row = v.rows.find(r => r.id === id) || v.rows[0];
    const c = accent(id), name = row.name;
    const draft = !!v.draft, scene = draft ? v.draft.look : row.look;
    const unlit = { rgb: [0, 0, 0], bright: 0 };

    Studio.backdrop(cv, {
        accent: c,
        heroGlow: c,
        glowX: 372,
        glowY: 255,
        glowSize: 760,
        glowAlpha: 0.14,
        fiber: ['#0c40a8', c, Studio.emerald]
    });

    // LEFT HERO: Real 3D Luxury Cabin showing the selected driving mode's lighting
    Studio.cabinHero(cv, 22, 60, 700, 390, {
        night: t.cabinNight,
        upper: scene ? scene.upper : unlit,
        lower: scene ? scene.lower : unlit,
        scene, ms: v.ms, lights: v.lights,
        decorLower: v.decorLower
    });

    // Left bottom quick controls for selected mode
    if (draft) {
        Studio.rotary(cv, 'mode-cancel', 46, 444, 210, 48, 'Отмена', v.cancel, false, c);
        cv.text(v.draft.title, 460, 474, 18, c, mid);
    } else {
        Studio.rotary(cv, 'mode-preset', 46, 444, 214, 48, 'Стиль ' + name, v.preview, true, c);
        Studio.rotary(cv, id + '-orig', 274, 444, 214, 48, row.stock ? 'Цвет салона' : 'Штатный цвет', v.original, false, c);
    }

    // RIGHT WING: Driving Modes & Dynamic Scenarios
    const rx = 766, rw = 786;
    const on = v.flags.follow;
    Studio.fitLabel(cv, (v.current ? v.current + ' · ' : '') + 'Автосмена', rx + rw - 90, 84, 214, 16, on ? '#8bd4ff' : dim, right);
    Studio.togglePill(cv, rx + rw - 72, 78, on, Studio.emerald);
    if (cv.own) cv.target(rx + rw - 240, 56, 244, 44, () => v.toggle('follow'), 'tog-follow', 4);
    Studio.hairline(cv, rx, 100, rw, true);

    // Compact Architectural Mode Rows (y=112..368)
    const rowH = Math.min(62, Math.floor(264 / Math.max(1, v.rows.length)) - 4);
    v.rows.forEach((r, i) => {
        const y = 112 + i * (rowH + 4), active = id === r.id, ink = accent(r.id);
        const look = active && draft ? scene : r.look;
        if (active) {
            cv.gradientRect(rx, y, rw, rowH, [[0, alpha(ink, 0.20)], [0.75, alpha(ink, 0.05)], [1, alpha(ink, 0)]]);
        }
        cv.fillRect(rx, y, active ? 4 : 2.5, rowH, ink);
        cv.line(rx, y + rowH, rx + rw, y + rowH, 1, seam);

        cv.text(r.name.toUpperCase(), rx + 22, y + rowH * 0.58, 21, active ? text : '#d6e3f2', label);
        const source = active && draft ? 'Предпросмотр стиля' : r.stock ? 'Штатный BMW' :
            !r.custom ? 'По цвету салона' : (effects[r.look.kind] || 'Свой свет');
        cv.text(source, rx + 216, y + rowH * 0.58, 17, active ? ink : dim, label);

        if (look) {
            Studio.orb(cv, rx + 510, y + rowH / 2, 11, look.upper.rgb, active);
            cv.text(look.upper.bright + '%', rx + 532, y + rowH * 0.58, 16, text, label);
            Studio.orb(cv, rx + 596, y + rowH / 2, 11, look.lower.rgb, false);
            cv.text(look.lower.bright + '%', rx + 618, y + rowH * 0.58, 16, dim, label);
        }

        const badgeText = active ? 'ВЫБРАН' : r.custom ? 'НАСТРОЕН' : r.stock ? 'BMW' : 'САЛОН';
        cv.text(badgeText, rx + rw - 14, y + rowH * 0.58, 14, active ? Studio.emerald : '#7d96b6', right);
        if (cv.own) cv.target(rx, y, rw, rowH, () => v.select(r.id), 'mode-' + r.id, 4);
    });

    // Dynamic scenario toggles row (y=386..428)
    cv.text('СОБЫТИЯ', rx, 412, 14, '#7d96b6', label);
    [['welcome', 'Приветствие'], ['sportPulse', 'Импульс'], ['flashAlerts', 'Redline']].forEach(([key, title], i) => {
        const x = rx + 112 + i * 228, enabled = v.flags[key];
        Studio.rotary(cv, 'tog-' + key, x, 386, 216, 40, title, () => v.toggle(key), enabled, c);
    });

    // Bottom right actions
    if (draft) {
        Studio.rotary(cv, 'mode-apply', rx + rw - 260, 444, 260, 48, 'Применить', v.apply, true, c);
    } else {
        Studio.rotary(cv, id + '-any', rx + rw - 420, 444, 204, 48, 'Цвета зон', () => v.edit(0, 'all'), false, c);
        Studio.rotary(cv, id + '-anim', rx + rw - 204, 444, 204, 48, 'Эффект', () => v.edit(1, 'all'), false, c);
    }
}

module.exports = { draw, accent, preset };
