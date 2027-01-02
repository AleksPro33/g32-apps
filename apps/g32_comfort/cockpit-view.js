'use strict';
// BMW Munich Cockpit Concept v2.0 — production 1600x520 renderer for G32 Comfort.
// Strictly ES2017 (Node 8.7.0 compatible). Uses OP.IMAGE GPU assets from cockpit-assets.js.
const { withAlpha: alpha } = require('./kit/canvas');
const assets = require('./cockpit-assets');

const C = {
    bg: '#02040a',
    ice: '#4ea8ff',
    champagne: '#dec08a',
    emerald: '#00d494',
    amber: '#ff8b4d',
    amethyst: '#b896ff',
    white: '#f5f9ff',
    dim: '#8ea3bd',
    muted: '#5e738c'
};

const M = { align: 'center', literal: true };
const R = { align: 'right', literal: true };
const L = { literal: true };
const B = { font: 'bold', literal: true };
const BM = { font: 'bold', align: 'center', literal: true };

const TABS = ['Климат', 'Кресла', 'Массаж', 'Память'];

const BMW_PROGRAMS = [
    { name: 'Массаж спины', bands: [0, 1, 2] },
    { name: 'Массаж плеч', bands: [0] },
    { name: 'Массаж поясницы', bands: [2] },
    { name: 'Активация таза', bands: [3] },
    { name: 'Верх тела · актив', bands: [0, 1] },
    { name: 'Всё тело · актив', bands: [0, 1, 2, 3] },
    { name: 'Верх тела · трен.', bands: [0, 1, 2] },
    { name: 'Всё тело · трен.', bands: [0, 1, 2, 3] }
];

// Ergonomic top-to-bottom 2x4 tile grid mapped to drive-control.js AXES indices
// AXES = ['SLV','SHV','LNV','LKV','SNV','KHV','STV','LBV']
const SEAT_TILES = [
    { idx: 5, code: 'KHV', title: 'Подголовник', sub: 'ВЫСОТА ПОДГОЛОВНИКА · KHV', icon: 'headrest', minus: 'НИЖЕ', plus: 'ВЫШЕ', dir: 'v' },
    { idx: 3, code: 'LKV', title: 'Верх спинки', sub: 'ЛОМАЮЩАЯСЯ СПИНКА · LKV', icon: 'shoulder', minus: 'НАЗАД', plus: 'ВПЕРЁД', dir: 'h' },
    { idx: 2, code: 'LNV', title: 'Спинка', sub: 'НАКЛОН СПИНКИ ЦЕЛИКОМ · LNV', icon: 'backrest', minus: 'НАЗАД', plus: 'ВПЕРЁД', dir: 'h' },
    { idx: 7, code: 'LBV', title: 'Боковины', sub: 'БОКОВАЯ ПОДДЕРЖКА · LBV', icon: 'bolsters', minus: 'УЖЕ', plus: 'ШИРЕ', dir: 'h' },
    { idx: 0, code: 'SLV', title: 'Вперёд / назад', sub: 'ПРОДОЛЬНОЕ ПОЛОЖЕНИЕ · SLV', icon: 'position', minus: 'НАЗАД', plus: 'ВПЕРЁД', dir: 'h' },
    { idx: 1, code: 'SHV', title: 'Высота', sub: 'ВЫСОТА СИДЕНЬЯ · SHV', icon: 'height', minus: 'НИЖЕ', plus: 'ВЫШЕ', dir: 'v' },
    { idx: 4, code: 'SNV', title: 'Наклон подушки', sub: 'УГОЛ ПОДУШКИ · SNV', icon: 'tilt', minus: 'НИЖЕ', plus: 'ВЫШЕ', dir: 'v' },
    { idx: 6, code: 'STV', title: 'Длина подушки', sub: 'ОПОРА ДЛЯ БЁДЕР · STV', icon: 'length', minus: 'КОРОЧЕ', plus: 'ДЛИННЕЕ', dir: 'h' }
];

function hit(hits, id, x, y, w, h) {
    if (id) hits.push({ id: id, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
}

function blade(cv, x, y, h, color, w) {
    const c = color || C.ice, bw = w || 4, dx = Math.round(h * 0.20);
    cv.quad([[x + dx - 3, y], [x + dx + bw + 3, y], [x + bw + 3, y + h], [x - 3, y + h]], alpha(c, 0.22));
    cv.quad([[x + dx, y], [x + dx + bw, y], [x + bw, y + h], [x, y + h]], c);
    cv.line(x + dx, y, x, y + h, 1, alpha('#ffffff', 0.45));
}

function hairline(cv, x, y, w, toRight) {
    cv.gradientRect(x, y, w, 1, toRight
        ? [[0, alpha('#8bd4ff', 0)], [1, alpha('#8bd4ff', 0.24)]]
        : [[0, alpha('#8bd4ff', 0.24)], [1, alpha('#8bd4ff', 0)]]);
}

function vline(cv, x, y, h) {
    cv.gradientRect(x, y, 1, h, [
        [0, alpha('#8bd4ff', 0)],
        [0.18, alpha('#8bd4ff', 0.22)],
        [0.82, alpha('#8bd4ff', 0.16)],
        [1, alpha('#8bd4ff', 0)]
    ]);
}

function togglePill(cv, x, y, on, accent) {
    const c = accent || C.emerald;
    cv.roundRect(x, y - 16, 72, 32, 16, on ? alpha(c, 0.26) : '#0b1220');
    cv.strokeRoundRect(x, y - 16, 72, 32, 16, 1.5, on ? c : '#273a54');
    if (on) cv.circle(x + 54, y, 16, alpha(c, 0.24));
    cv.circle(x + (on ? 54 : 18), y, 11.5, on ? C.white : '#7d93ad');
}

function cockpitBtn(cv, hits, id, x, y, w, h, label, active, accent, opts) {
    const o = opts || {};
    const c = accent || C.ice;
    if (active) {
        cv.card(x, y, w, h, 4, [[0, alpha(c, 0.26)], [1, alpha(c, 0.08)]]);
        cv.roundRect(x + 6, y + h - 4, w - 12, 5, 2, alpha(c, 0.35));
        cv.line(x, y + h - 2, x + w, y + h - 2, 2.5, c);
    } else {
        cv.card(x, y, w, h, 4, [[0, '#0b1322'], [1, '#060b14']]);
        cv.line(x, y + h - 1, x + w, y + h - 1, 1, alpha('#8bd4ff', o.disabled ? 0.08 : 0.18));
    }
    const sz = o.size || Math.max(17, Math.min(24, Math.round(h * 0.40)));
    const col = o.disabled ? C.muted : (active ? C.white : '#c8d8ec');
    cv.text(label, x + w / 2, y + h / 2 + sz * 0.35, sz, col, active ? BM : M);
    if (!o.disabled && id) hit(hits, id, x, y, w, h);
}

function shell(cv, hits, tabIndex, accent, fiber) {
    const acc = accent || C.ice;
    // Pure obsidian #02040a matches OP.IMAGE seat background pixel-for-pixel (zero box on GPU)
    cv.fillRect(0, 0, 1600, 520, C.bg);
    if (!cv.chrome) {
        // Standard / software layout: draw full Cockpit v2.0 top tab bar inside 1600x520
        cv.line(0, 47, 1600, 47, 1, alpha('#8bd4ff', 0.10));
        let x = 36;
        for (let i = 0; i < TABS.length; i++) {
            const up = TABS[i].toUpperCase();
            const tw = Math.max(106, Math.round(cv.textWidth(up, 18, L)) + 40);
            const on = i === tabIndex;
            if (on) {
                cv.gradientRect(x + 4, 8, tw - 8, 36, [[0, alpha(acc, 0)], [1, alpha(acc, 0.18)]]);
                cv.roundRect(x + 12, 41, tw - 24, 5, 2, alpha(acc, 0.35));
                cv.rampRect(x + 14, 42, tw - 28, 2.5, 1, [acc, C.emerald]);
            }
            cv.text(up, x + tw / 2, 30, 18, on ? C.white : '#6c8099', M);
            hit(hits, 'page-' + i, x, 0, tw, 48);
            x += tw + 8;
        }
        cv.text('G32 COMFORT', 1488, 30, 16, C.champagne, R);
        cv.text('1.0.16', 1560, 30, 16, '#6c8099', R);
    }
    cv.gradientRect(0, 504, 1600, 13, [[0, alpha(acc, 0)], [1, alpha(acc, 0.18)]]);
    cv.rampRect(0, 517, 1600, 3, 0, fiber || ['#0c40a8', acc, C.emerald]);
}

function bmwPressure(program, row, column, phase) {
    function pulse(delay, width) {
        const d = Math.abs(phase - delay - Math.round(phase - delay));
        if (d >= width) return 0;
        const w = 1 - (d * d) / (width * width);
        return w * w;
    }
    switch (program) {
        case 0: return pulse((2 - row) / 3, 0.34);
        case 1: return pulse(column * 0.5, 0.42);
        case 2: return Math.max(pulse(0, 0.28), 0.72 * pulse(0.38, 0.2));
        case 3: return pulse(0.25 * column, 0.34);
        case 4: return pulse((column ^ row) * 0.5, 0.4);
        case 5: return pulse((3 - row) * 0.25, 0.28);
        case 6: return pulse(column * 0.5 + row * 0.085, 0.28);
        case 7: return pulse((row * 2 + (column ^ (row % 2))) / 8, 0.24);
        default: return 0;
    }
}

function drawClimateOverlay(cv, dx, dy, sw, sh, heat, vent, phase) {
    if (!heat && !vent) return;
    const twoPi = Math.PI * 2;
    const pulse = 0.82 + 0.18 * Math.sin(twoPi * phase);

    function drawZoneGlow(color, level, xMin, xMax) {
        const strength = (0.14 + level * 0.09) * pulse;
        const bx = Math.round(dx + sw * xMin), bw = Math.round(sw * (xMax - xMin));
        const by = Math.round(dy + sh * 0.37), bh = Math.round(sh * 0.26);
        cv.card(bx, by, bw, bh, 12, [[0, alpha(color, strength * 0.5)], [0.5, alpha(color, strength * 1.15)], [1, alpha(color, strength * 0.45)]]);
        const cy = Math.round(dy + sh * 0.69), ch = Math.round(sh * 0.12);
        cv.card(bx - 4, cy, bw + 8, ch, 10, [[0, alpha(color, strength * 0.45)], [0.5, alpha(color, strength * 1.05)], [1, alpha(color, strength * 0.4)]]);
    }

    if (heat && vent) {
        drawZoneGlow('#ff5514', heat, 0.28, 0.50);
        drawZoneGlow('#24b4ff', vent, 0.50, 0.72);
    } else if (heat) {
        drawZoneGlow('#ff5514', heat, 0.28, 0.72);
    } else if (vent) {
        drawZoneGlow('#24b4ff', vent, 0.28, 0.72);
    }

    if (heat) {
        const cols = heat && vent ? [0.35, 0.44] : [0.37, 0.50, 0.63];
        for (let ci = 0; ci < cols.length; ci++) {
            const bx = dx + sw * cols[ci];
            const by0 = dy + sh * 0.61;
            const len = sh * (0.16 + heat * 0.032);
            const pts = [];
            for (let i = 0; i <= 12; i++) {
                const u = i / 12;
                const shift = Math.sin(twoPi * (u * 1.3 - phase + ci * 0.28)) * (4.2 + heat * 0.6);
                pts.push([bx + shift, by0 - u * len]);
            }
            cv.polyline(pts, 5.5, alpha('#ff601a', 0.28));
            cv.polyline(pts, 2.6, alpha('#ff9b52', 0.90));
            const crestU = (phase + ci * 0.33) % 1;
            const cx = bx + Math.sin(twoPi * (crestU * 1.3 - phase + ci * 0.28)) * (4.2 + heat * 0.6);
            const cy = by0 - crestU * len;
            cv.circle(cx, cy, 4.2, alpha('#ff8438', 0.55));
            cv.circle(cx, cy, 2.2, '#fff0dc');
        }
        const cPts = [];
        for (let i = 0; i <= 10; i++) {
            const u = i / 10;
            cPts.push([dx + sw * (0.35 + u * 0.30), dy + sh * 0.75 + Math.sin(twoPi * (u * 1.6 - phase)) * 3.5]);
        }
        cv.polyline(cPts, 4.5, alpha('#ff601a', 0.26));
        cv.polyline(cPts, 2.2, alpha('#ffad66', 0.88));
    }

    if (vent) {
        const cols = heat && vent ? [0.56, 0.65] : [0.37, 0.50, 0.63];
        for (let ci = 0; ci < cols.length; ci++) {
            const bx = dx + sw * cols[ci];
            const by0 = dy + sh * 0.39;
            const len = sh * (0.16 + vent * 0.032);
            const pts = [];
            for (let i = 0; i <= 12; i++) {
                const u = i / 12;
                const shift = Math.sin(twoPi * (u * 1.1 + phase + ci * 0.3)) * 3.2;
                pts.push([bx + shift, by0 + u * len]);
            }
            cv.polyline(pts, 5.5, alpha('#0098ff', 0.28));
            cv.polyline(pts, 2.5, alpha('#6cd4ff', 0.92));
            const flowU = (phase + ci * 0.33) % 1;
            const fx = bx + Math.sin(twoPi * (flowU * 1.1 + phase + ci * 0.3)) * 3.2;
            const fy = by0 + flowU * len;
            cv.circle(fx, fy, 4.4, alpha('#3ec4ff', 0.55));
            cv.circle(fx, fy, 2.2, '#e8fbff');
        }
        const cPts = [];
        for (let i = 0; i <= 10; i++) {
            const u = i / 10;
            cPts.push([dx + sw * (0.35 + u * 0.30), dy + sh * 0.75 + Math.sin(twoPi * (u * 1.5 + phase)) * 3.2]);
        }
        cv.polyline(cPts, 4.5, alpha('#0098ff', 0.26));
        cv.polyline(cPts, 2.2, alpha('#7de0ff', 0.90));
    }
}

function drawMassageNodes(cv, dx, dy, sw, sh, side, level, phase, progIdx) {
    if (!level) return;
    function pt(nx, ny) {
        return [dx + (side === 1 ? (1 - nx) : nx) * sw, dy + ny * sh];
    }
    const grid = [
        [pt(0.36, 0.28), pt(0.64, 0.28)],
        [pt(0.37, 0.42), pt(0.63, 0.42)],
        [pt(0.38, 0.56), pt(0.62, 0.56)],
        [pt(0.38, 0.73), pt(0.62, 0.73)]
    ];
    const pIdx = progIdx >= 0 && progIdx < BMW_PROGRAMS.length ? progIdx : 0;
    const bands = BMW_PROGRAMS[pIdx].bands;

    function drawArrowLine(p0, p1, arrowUp) {
        cv.line(p0[0], p0[1], p1[0], p1[1], 4.5, alpha('#6c38e8', 0.32));
        cv.line(p0[0], p0[1], p1[0], p1[1], 2.0, alpha('#c7a8ff', 0.85));
        const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
        const dir = arrowUp ? -1 : 1;
        cv.polyline([[mx - 6, my - 5 * dir], [mx, my + 4 * dir], [mx + 6, my - 5 * dir]], 2.2, '#ede0ff');
    }

    if (pIdx === 0 || pIdx === 5) {
        const botR = pIdx === 5 ? 3 : 2;
        for (let col = 0; col < 2; col++) {
            for (let r = botR; r > 0; r--) drawArrowLine(grid[r][col], grid[r - 1][col], true);
        }
    } else if (pIdx === 1) {
        cv.line(grid[0][0][0], grid[0][0][1], grid[0][1][0], grid[0][1][1], 2.5, alpha('#c7a8ff', 0.8));
    } else if (pIdx === 2) {
        cv.line(grid[2][0][0], grid[2][0][1], grid[2][1][0], grid[2][1][1], 2.5, alpha('#c7a8ff', 0.8));
    } else if (pIdx === 3) {
        cv.line(grid[3][0][0], grid[3][0][1], grid[3][1][0], grid[3][1][1], 2.5, alpha('#c7a8ff', 0.8));
    } else if (pIdx === 4) {
        cv.line(grid[0][0][0], grid[0][0][1], grid[1][1][0], grid[1][1][1], 2.2, alpha('#c7a8ff', 0.8));
        cv.line(grid[0][1][0], grid[0][1][1], grid[1][0][0], grid[1][0][1], 2.2, alpha('#c7a8ff', 0.8));
    } else if (pIdx === 6 || pIdx === 7) {
        const botR = pIdx === 7 ? 3 : 2;
        for (let col = 0; col < 2; col++) {
            for (let r = 0; r < botR; r++) drawArrowLine(grid[r][col], grid[r + 1][col], false);
        }
    }

    for (let r = 0; r < 4; r++) {
        const isFocus = bands.indexOf(r) >= 0;
        for (let col = 0; col < 2; col++) {
            const cx = grid[r][col][0], cy = grid[r][col][1];
            if (!isFocus) {
                cv.arc(cx, cy, 4.0, 5.4, 0, 360, alpha('#5a32b8', 0.34));
                continue;
            }
            const active = bmwPressure(pIdx, r, col, phase);
            const baseR = 6.0 + level * 1.1;
            if (active > 0.08) {
                const ringR = baseR + (1 - active) * (14 + level * 3) + active * 8;
                cv.arc(cx, cy, ringR - 1.8, ringR + 1.8, 0, 360, alpha('#6c38e8', active * 0.90));
                cv.circle(cx, cy, baseR * (1.45 + active * 0.8), alpha('#6c38e8', 0.20 + active * 0.32));
            }
            cv.circle(cx, cy, baseR * (0.82 + active * 0.35), alpha('#5e2ad6', 0.55 + active * 0.45));
            cv.arc(cx, cy, baseR * 0.82 - 1, baseR * 0.82 + 1, 0, 360, alpha('#e2d0ff', 0.88));
            cv.circle(cx, cy, 3.2 + active * 1.2, '#ffffff');
        }
    }
}

function rowLevel(row) {
    if (!row || !row.data || !row.data.known || !Number.isInteger(row.data.level)) return null;
    return row.data.level;
}

// =====================================================================
// TAB 0: КЛИМАТ (All 4 seats in 1 tap)
// =====================================================================
function renderClimate(cv, snap, state, phase, hits) {
    shell(cv, hits, 0, C.ice, ['#0c40a8', C.amber, C.ice]);
    const rows = (snap && snap.rows) || [];
    const rearRows = (snap && snap.rear) || [];
    const allowed = (state && state.allowed) || [];
    const busy = !!(state && state.busy);

    const dHeat = rowLevel(rows[0]), dVent = rowLevel(rows[1]);
    const pHeat = rowLevel(rows[3]), pVent = rowLevel(rows[4]);
    const rlHeat = rowLevel(rearRows[0]), rrHeat = rowLevel(rearRows[1]);

    // Symmetrical frontal LZFF seats (larger hero scale: 185x305)
    assets.drawSeatFront(cv, 0, 546, 56, 185, 305);
    drawClimateOverlay(cv, 546, 56, 185, 305, dHeat || 0, dVent || 0, phase);
    hit(hits, 'seat-0', 540, 56, 198, 310);

    assets.drawSeatFront(cv, 1, 869, 56, 185, 305);
    drawClimateOverlay(cv, 869, 56, 185, 305, pHeat || 0, pVent || 0, phase);
    hit(hits, 'seat-1', 862, 56, 198, 310);

    const modes = (snap && snap.modes) || [];
    const sides = [
        { name: 'ВОДИТЕЛЬ', mode: modes[0], heat: dHeat, vent: dVent, hCh: 0, vCh: 1, x: 42 },
        { name: 'ПАССАЖИР', mode: modes[1], heat: pHeat, vent: pVent, hCh: 3, vCh: 4, x: 1138 }
    ];

    for (let si = 0; si < sides.length; si++) {
        const s = sides[si], x = s.x, w = 420;
        const accent = s.heat ? C.amber : (s.vent ? C.ice : (si ? C.ice : C.amber));
        blade(cv, x, 72, 24, accent, 4);
        cv.text(s.name, x + 18, 93, 24, C.white, B);
        const modeTxt = s.mode === 'AUTO' ? 'AUTO' : s.mode === 'manual' ? 'РУЧНОЙ' : '';
        if (modeTxt) cv.text(modeTxt, x + w, 91, 17, C.dim, R);
        hairline(cv, x, 108, w, si === 1);

        // Подогрев
        const hOk = !busy && allowed.indexOf(s.hCh) >= 0;
        cv.text('ПОДОГРЕВ', x, 140, 17, C.amber, L);
        cv.text(s.heat === null ? 'НЕТ ДАННЫХ' : (s.heat ? 'СТУПЕНЬ ' + s.heat : 'ВЫКЛ.'), x + w, 140, 17, s.heat ? C.white : C.muted, R);
        for (let n = 0; n < 4; n++) {
            const bw = n === 0 ? 114 : 94;
            const bx = x + (n === 0 ? 0 : 122 + (n - 1) * 102);
            cockpitBtn(cv, hits, 'temp-' + s.hCh + '-' + n, bx, 152, bw, 62, n ? String(n) : 'ВЫКЛ',
                s.heat === n, n ? C.amber : C.dim, { size: n ? 24 : 17, disabled: !hOk });
        }

        // Вентиляция
        const vOk = !busy && allowed.indexOf(s.vCh) >= 0;
        cv.text('ВЕНТИЛЯЦИЯ', x, 250, 17, C.ice, L);
        cv.text(s.vent === null ? 'НЕТ ДАННЫХ' : (s.vent ? 'СТУПЕНЬ ' + s.vent : 'ВЫКЛ.'), x + w, 250, 17, s.vent ? C.white : C.muted, R);
        for (let n = 0; n < 4; n++) {
            const bw = n === 0 ? 114 : 94;
            const bx = x + (n === 0 ? 0 : 122 + (n - 1) * 102);
            cockpitBtn(cv, hits, 'temp-' + s.vCh + '-' + n, bx, 262, bw, 62, n ? String(n) : 'ВЫКЛ',
                s.vent === n, n ? C.ice : C.dim, { size: n ? 24 : 17, disabled: !vOk });
        }

        const rc = state && typeof state.resultChannel === 'number' ? state.resultChannel : null;
        const sideMatch = rc === null ? false : (si === 0 ? (rc === 0 || rc === 1) : (rc === 3 || rc === 4));
        const hintTxt = (sideMatch && state && state.result) || (state && state.hints && state.hints[si]) || '';
        cv.text(hintTxt || 'Нажмите на кресло для регулировок', x + w / 2, 358, 15, hintTxt ? C.champagne : C.muted, M);
    }

    // Bottom glass strip: REAR ROW
    hairline(cv, 42, 396, 610, true);
    hairline(cv, 948, 396, 610, false);
    const rearRc = state && typeof state.resultChannel === 'number' ? state.resultChannel : null;
    const rearTxt = (rearRc === 6 || rearRc === 7) && state && state.result;
    cv.text(rearTxt ? rearTxt.toUpperCase() : 'ЗАДНИЙ РЯД · ПОДОГРЕВ', 800, 402, 15, C.champagne, M);

    const rear = [
        { name: 'СЗАДИ СЛЕВА', level: rlHeat, ch: 6, x: 42 },
        { name: 'СЗАДИ СПРАВА', level: rrHeat, ch: 7, x: 838 }
    ];
    for (let ri = 0; ri < rear.length; ri++) {
        const item = rear[ri];
        const rOk = !busy && allowed.indexOf(item.ch) >= 0;
        cv.text(item.name, item.x, 454, 19, C.white, B);
        for (let n = 0; n < 4; n++) {
            const bw = n === 0 ? 104 : 96;
            const bx = item.x + 216 + (n === 0 ? 0 : 114 + (n - 1) * 106);
            cockpitBtn(cv, hits, 'rear-' + item.ch + '-' + n, bx, 418, bw, 58, n ? String(n) : 'ВЫКЛ',
                item.level === n, n ? C.amber : C.dim, { size: n ? 22 : 16, disabled: !rOk });
        }
    }
    vline(cv, 800, 412, 70);
}

// =====================================================================
// TAB 1: КРЕСЛА (8 axes of 456 Comfort Seats)
// =====================================================================
// Coordinates relative to the 315 x 434 seat. Paths run from minus to
// plus, so a held control lights its own end even on the mirrored seat.
const GUIDES = {
    headrest: [[182, 88, 182, 54, 182, 20]],
    shoulder: [[188, 94, 227, 96, 252, 127]],
    backrest: [[174, 66, 268, 106, 283, 208]],
    bolsters: [[6, 230, -16, 230, -38, 230], [234, 230, 256, 230, 278, 230]],
    position: [[52, 420, 158, 420, 264, 420]],
    height: [[268, 268, 268, 191, 268, 114]],
    tilt: [[328, 358, 349, 318, 337, 274]],
    length: [[218, 407, 270, 390, 322, 373]]
};
function drawGuide(cv, zone, side, direction, x, y, enabled) {
    const point = (a,b) => [x + (side ? 315-a : a), y+b];
    const colour = enabled ? '#99dbff' : '#56738e';
    for (const path of GUIDES[zone]) {
        const points = [];
        const steps = path[0]+path[4] === 2*path[2] && path[1]+path[5] === 2*path[3] ? 1 : 12;
        for (let i=0; i<=steps; i++) {
            const t=i/steps, u=1-t;
            points.push(point(u*u*path[0]+2*u*t*path[2]+t*t*path[4],
                              u*u*path[1]+2*u*t*path[3]+t*t*path[5]));
        }
        cv.polyline(points, 6, alpha(C.ice, enabled ? 0.13 : 0.04));
        cv.polyline(points, 1.8, colour);
        for (const sign of [-1,1]) {
            const end = points[sign < 0 ? 0 : steps], prev = points[sign < 0 ? 1 : steps-1];
            const angle = Math.atan2(end[1]-prev[1], end[0]-prev[0]);
            const active = enabled && direction === sign;
            const size = active ? 13 : 10;
            const dx = size*Math.cos(angle), dy = size*Math.sin(angle);
            const arrow = [[end[0]-dx-dy, end[1]-dy+dx], end,
                           [end[0]-dx+dy, end[1]-dy-dx]];
            cv.polyline(arrow, active ? 10 : 6, alpha(C.ice, active ? 0.4 : 0.15));
            cv.polyline(arrow, active ? 4 : 2.6, active ? C.white : colour);
        }
    }
}

function renderSeats(cv, snap, hits) {
    shell(cv, hits, 1, C.ice);
    const m = snap && snap.manual;
    const probe = snap && snap.comfort;
    const side = m ? m.index : 0;
    const zoneIdx = m ? m.zone : 3; // default LKV if not open yet

    let activeTile = SEAT_TILES[1];
    for (let i = 0; i < SEAT_TILES.length; i++) {
        if (SEAT_TILES[i].idx === zoneIdx) { activeTile = SEAT_TILES[i]; break; }
    }

    // Left: 2x4 touch-friendly Cockpit v2.0 tiles with designer BMW icons
    for (let i = 0; i < SEAT_TILES.length; i++) {
        const it = SEAT_TILES[i];
        const col = i % 2, row = Math.floor(i / 2);
        const x = 34 + col * 234, y = 72 + row * 106, w = 222, h = 94;
        const on = it.idx === activeTile.idx;
        if (on) {
            cv.card(x, y, w, h, 5, [[0, alpha(C.ice, 0.28)], [1, alpha(C.ice, 0.08)]]);
            cv.roundRect(x + 8, y + h - 4, w - 16, 5, 2, alpha(C.ice, 0.35));
            cv.line(x, y + h - 2, x + w, y + h - 2, 2.5, C.ice);
        } else {
            cv.card(x, y, w, h, 5, [[0, '#0b1322'], [1, '#060b14']]);
            cv.line(x, y + h - 1, x + w, y + h - 1, 1, alpha('#8bd4ff', 0.18));
        }
        assets.drawIcon(cv, it.icon, on, x + w / 2, y + 34);
        cv.text(it.title, x + w / 2, y + 80, 17, on ? C.white : '#c2d3e6', on ? BM : M);
        hit(hits, 'axis-' + it.idx, x, y, w, h);
    }
    vline(cv, 512, 68, 416);

    // Center: 3/4 LZFF Comfort Seat with crisp highlighted zone (larger hero scale: 315x434)
    const seatX = 572, seatY = 58;
    assets.drawSeat34(cv, side, activeTile.icon, seatX, seatY, 315, 434);
    if (m) drawGuide(cv, activeTile.icon, side, m.direction, seatX, seatY, m.enabled);

    // Right: Driver/Passenger switch + large hold buttons
    vline(cv, 948, 68, 412);
    const sx = 986;
    cockpitBtn(cv, hits, 'owner-0', sx, 72, 274, 52, 'ВОДИТЕЛЬ', side === 0, C.ice, { size: 19 });
    cockpitBtn(cv, hits, 'owner-1', sx + 292, 72, 274, 52, 'ПАССАЖИР', side === 1, C.ice, { size: 19 });

    blade(cv, sx, 154, 26, C.ice, 4);
    cv.text(activeTile.title.toUpperCase(), sx + 20, 177, 28, C.white, B);
    cv.text(activeTile.sub, sx + 20, 203, 15, C.champagne, L);

    if (m) {
        const btns = [
            { label: activeTile.minus, x: sx, dir: -1, pressed: m.direction === -1, enabled: m.enabled && !m.minusLocked },
            { label: activeTile.plus, x: sx + 292, dir: 1, pressed: m.direction === 1, enabled: m.enabled && !m.plusLocked }
        ];
        for (let bi = 0; bi < btns.length; bi++) {
            const b = btns[bi], y = 236, w = 274, h = 182;
            const enabled = b.enabled;
            if (b.pressed) {
                cv.card(b.x, y, w, h, 6, [[0, alpha(C.ice, 0.34)], [1, alpha(C.ice, 0.12)]]);
                cv.line(b.x, y + h - 2, b.x + w, y + h - 2, 3, C.ice);
            } else {
                cv.card(b.x, y, w, h, 6, [[0, '#0c1628'], [1, '#060c16']]);
                cv.line(b.x, y + h - 1, b.x + w, y + h - 1, 1.5, alpha('#8bd4ff', enabled ? 0.24 : 0.10));
            }
            const cx = b.x + w / 2, cy = y + 68;
            const col = !enabled ? C.muted : (b.pressed ? C.white : C.ice);
            if (activeTile.dir === 'v') {
                const vd = b.dir === 1 ? -1 : 1;
                cv.polyline([[cx, cy - 22 * vd], [cx, cy + 22 * vd]], 3.5, col);
                cv.polyline([[cx - 15, cy + 6 * vd], [cx, cy + 22 * vd], [cx + 15, cy + 6 * vd]], 3.5, col);
            } else {
                cv.polyline([[cx - 24 * b.dir, cy], [cx + 24 * b.dir, cy]], 3.5, col);
                cv.polyline([[cx + 6 * b.dir, cy - 15], [cx + 24 * b.dir, cy], [cx + 6 * b.dir, cy + 15]], 3.5, col);
            }
            cv.text(b.label, cx, y + 136, 25, !enabled ? C.muted : (b.pressed ? C.white : '#d2e2f5'), BM);
            hit(hits, (enabled ? 'hold-' : 'locked-') + (b.dir === 1 ? 'plus' : 'minus'), b.x, y, w, h);
        }
        const statusTxt = m.detail || m.reason || 'Удерживайте пальцем · отпустите для остановки';
        cv.text(statusTxt, sx + 283, m.retry ? 441 : 464, 17, m.detail ? C.champagne : C.muted, M);
        if(m.retry)cockpitBtn(cv,hits,'seat-status',sx+123,451,320,44,'ОБНОВИТЬ СВЯЗЬ',true,C.ice,{size:17});
    } else {
        const pState = probe && probe.state;
        const msg = pState === 'reading' ? 'Подключаемся к службе Comfort…' :
            (probe && probe.message) || 'Служба Comfort не ответила';
        cv.card(sx, 236, 566, 118, 6, [[0, '#0b1322'], [1, '#060b14']]);
        cv.text(msg, sx + 283, 302, 20, C.dim, M);
        if (pState !== 'reading') {
            cockpitBtn(cv, hits, 'seat-status', sx + 123, 376, 320, 56, 'ОБНОВИТЬ СВЯЗЬ', true, C.ice, { size: 18 });
        }
    }
}

// =====================================================================
// TAB 2: МАССАЖ (1-tap intensity + 8 official BMW programs)
// =====================================================================
function massageState(row, state, side) {
    const d = row && row.data;
    let level = 0;
    if (d) {
        if (d.active === true) level = d.intensity || 1;
        else if (d.active === false) level = 0;
        else if (d.reportedStrength) level = d.reportedStrength;
    }
    const selProg = (state && state.programs && state.programs[side]) || (d && d.program) || 1;
    const opts = (state && state.options && state.options[side]) || [1, 2, 3, 4, 5, 6, 7, 8];
    return { level: level, prog: selProg, opts: opts };
}

function renderMassage(cv, snap, state, phase, hits) {
    shell(cv, hits, 2, C.amethyst, ['#0c40a8', C.amethyst, C.ice]);
    const rows = (snap && snap.rows) || [];
    const allowed = (state && state.allowed) || [];
    const busy = !!(state && state.busy);

    const dM = massageState(rows[2], state, 0);
    const pM = massageState(rows[5], state, 1);

    // Symmetrical frontal LZFF seats (larger hero scale: 236x389)
    assets.drawSeatFront(cv, 0, 532, 74, 236, 389);
    drawMassageNodes(cv, 532, 74, 236, 389, 0, dM.level, phase, dM.prog - 1);

    assets.drawSeatFront(cv, 1, 832, 74, 236, 389);
    drawMassageNodes(cv, 832, 74, 236, 389, 1, pM.level, phase, pM.prog - 1);

    const sides = [
        { name: 'ВОДИТЕЛЬ', info: dM, ch: 2, x: 40 },
        { name: 'ПАССАЖИР', info: pM, ch: 5, x: 1120 }
    ];

    for (let si = 0; si < sides.length; si++) {
        const s = sides[si], x = s.x, w = 440;
        const ok = !busy && allowed.indexOf(s.ch) >= 0;
        blade(cv, x, 72, 24, s.info.level ? C.amethyst : C.dim, 4);
        cv.text(s.name, x + 18, 93, 24, C.white, B);
        cv.text(s.info.level ? 'АКТИВЕН · СИЛА ' + s.info.level : 'ВЫКЛЮЧЕН', x + w, 91, 16,
            s.info.level ? C.amethyst : C.muted, R);
        hairline(cv, x, 108, w, si === 1);

        cv.text('ИНТЕНСИВНОСТЬ', x, 138, 16, C.dim, L);
        for (let n = 0; n < 4; n++) {
            const bw = n === 0 ? 116 : 98;
            const bx = x + (n === 0 ? 0 : 126 + (n - 1) * 106);
            cockpitBtn(cv, hits, 'massage-' + si + '-' + n, bx, 150, bw, 58, n ? String(n) : 'ВЫКЛ',
                s.info.level === n, n ? C.amethyst : C.dim, { size: n ? 24 : 17, disabled: !ok });
        }

        cv.text('ПРОГРАММА BMW', x, 242, 16, C.dim, L);
        for (let pi = 0; pi < BMW_PROGRAMS.length; pi++) {
            const progNum = pi + 1;
            const col = pi % 2, row = Math.floor(pi / 2);
            const px = x + col * 226, py = 256 + row * 56;
            const on = s.info.prog === progNum;
            const canPick = ok && s.info.opts.indexOf(progNum) >= 0;
            cockpitBtn(cv, hits, 'pick-' + si + '-' + progNum, px, py, 214, 48,
                BMW_PROGRAMS[pi].name.toUpperCase(), on, C.amethyst, { size: 15, disabled: !canPick });
        }

        const rc = state && typeof state.resultChannel === 'number' ? state.resultChannel : null;
        const sideMatch = rc === null ? false : rc === s.ch;
        const hintTxt = (sideMatch && state && state.result) || (state && state.hints && state.hints[si]) || '';
        if (hintTxt) cv.text(hintTxt, x + w / 2, 494, 14, C.champagne, M);
    }
}

// =====================================================================
// TAB 3: ПАМЯТЬ (M1-M3, Easy Exit, Gentleman + Service button)
// =====================================================================
const ARM_TITLE = {
    save: 'ЗАПИСАТЬ ПОЛОЖЕНИЕ В ПАМЯТЬ',
    exit: 'ЗАПИСАТЬ ПОЗИЦИЮ ВЫХОДА',
    auto: 'ИЗМЕНИТЬ АВТОВЫХОД ПРИ ОТКРЫТИИ ДВЕРИ',
    ride: 'ПЕРЕМЕСТИТЬ КРЕСЛО (ЛЁГКИЙ ВЫХОД)',
    room: 'ПЕРЕМЕСТИТЬ КРЕСЛО ПАССАЖИРА'
};

function renderMemory(cv, snap, hits) {
    shell(cv, hits, 3, C.ice, ['#0c40a8', C.ice, C.emerald]);
    const m = snap && snap.manual;
    const p = m && m.presets;
    const side = m ? m.index : 0;

    // Center hero seat (3/4 LZFF, larger hero scale: 303x418)
    assets.drawSeat34(cv, side, '', 627, 62, 303, 418);

    // Left: Memory M1-M3
    const lx = 42, lw = 510;
    cockpitBtn(cv, hits, 'owner-0', lx, 70, 248, 48, 'ВОДИТЕЛЬ', side === 0, C.ice, { size: 18 });
    cockpitBtn(cv, hits, 'owner-1', lx + 262, 70, 248, 48, 'ПАССАЖИР', side === 1, C.ice, { size: 18 });

    blade(cv, lx, 142, 22, C.ice, 4);
    cv.text('ПАМЯТЬ ПОЛОЖЕНИЙ', lx + 18, 162, 21, C.white, B);
    cv.text(p && p.wheel ? 'КРЕСЛО + РУЛЬ' : 'КРЕСЛО', lx + lw, 161, 15, C.champagne, R);

    const slots = (p && p.slots) || [null, null, null];
    const selSlot = p && p.slot >= 0 ? p.slot : -1;
    for (let i = 0; i < 3; i++) {
        const used = slots[i] === true;
        const sx = lx + i * 174, sw = 162, sy = 182, sh = 96;
        const sel = i === selSlot;
        cv.card(sx, sy, sw, sh, 4, sel ? [[0, alpha(C.ice, 0.24)], [1, alpha(C.ice, 0.06)]] : [[0, '#0b1322'], [1, '#060b14']]);
        cv.line(sx, sy + sh - 2, sx + sw, sy + sh - 2, sel ? 2.5 : 1, sel ? C.ice : alpha('#8bd4ff', 0.16));
        cv.text('M' + (i + 1), sx + sw / 2, sy + 46, 30, sel ? C.white : '#b4c9e0', BM);
        cv.circle(sx + sw / 2 - 44, sy + 74, 4, used ? C.emerald : C.muted);
        cv.text(slots[i] === null ? '—' : (used ? 'ЗАНЯТО' : 'ПУСТО'), sx + sw / 2 + 8, sy + 79, 14, used ? C.emerald : C.muted, M);
        if (p) hit(hits, 'preset-slot-' + i, sx, sy, sw, sh);
    }

    const mLabel = selSlot >= 0 ? 'M' + (selSlot + 1) : 'M1–M3';
    cockpitBtn(cv, hits, p && p.recall ? 'hold-recall' : '', lx, 300, lw, 64,
        'ВЫЗВАТЬ ' + mLabel + ' · УДЕРЖИВАТЬ', !!(p && p.recall), C.ice, { size: 20, disabled: !(p && p.recall) });
    const saveLbl = (selSlot >= 0 && slots[selSlot] === true ? 'ПЕРЕЗАПИСАТЬ ' : 'ЗАПИСАТЬ ') + mLabel;
    cockpitBtn(cv, hits, p && p.save ? 'preset-save' : '', lx, 380, lw, 56,
        saveLbl, false, C.ice, { size: 18, disabled: !(p && p.save) });
    cv.text('Выберите слот M1–M3 · вызов и запись работают в P (0 км/ч)', lx, 474, 15, C.muted, L);

    // Right: Easy Exit + Gentleman + Service
    vline(cv, 1006, 68, 414);
    const rx = 1044, rw = 514;
    const autoOn = !!(p && p.auto);
    blade(cv, rx, 74, 22, autoOn ? C.emerald : C.dim, 4);
    cv.text('ЛЁГКИЙ ВЫХОД', rx + 18, 94, 21, C.white, B);
    cv.text(autoOn ? 'АВТО' : 'ВЫКЛ', rx + rw - 88, 93, 16, autoOn ? C.emerald : C.muted, R);
    togglePill(cv, rx + rw - 74, 86, autoOn, C.emerald);
    if (p && p.toggle) hit(hits, 'preset-auto', rx + rw - 160, 62, 160, 48);
    hairline(cv, rx, 114, rw, true);

    cv.text('При открытии двери в P кресло и руль отъезжают', rx, 146, 16, C.dim, L);
    cockpitBtn(cv, hits, p && p.ride ? 'preset-ride' : '', rx, 168, rw, 58,
        p && p.away ? 'ВЕРНУТЬ КРЕСЛО · УДЕРЖИВАТЬ' : 'В ПОЗИЦИЮ ВЫХОДА · УДЕРЖИВАТЬ',
        false, C.ice, { size: 18, disabled: !(p && p.ride) });
    cockpitBtn(cv, hits, p && p.exit ? 'preset-exit' : '', rx, 240, rw, 52,
        'ЗАПИСАТЬ ПОЗИЦИЮ ВЫХОДА', false, C.ice, { size: 17, disabled: !(p && p.exit) });

    hairline(cv, rx, 316, rw, true);
    blade(cv, rx, 336, 22, C.champagne, 4);
    cv.text('РЕЖИМ «ДЖЕНТЛЬМЕН»', rx + 18, 356, 20, C.white, B);
    cockpitBtn(cv, hits, p && p.room ? 'preset-room' : '', rx, 376, 334, 54,
        p && p.roomOut ? 'ВЕРНУТЬ ПАССАЖИРА (P)' : 'ОСВОБОДИТЬ МЕСТО (P)',
        false, C.champagne, { size: 16, disabled: !(p && p.room) });
    cockpitBtn(cv, hits, 'service-open', rx + 350, 376, 164, 54, 'СЕРВИС', false, C.dim, { size: 16 });

    const foot = (p && p.message) || 'Копия USB, диагностика приводов и тест касаний — в «Сервисе»';
    cv.text(foot, rx, 474, 14, p && p.message ? C.champagne : C.muted, L);

    // Confirmation overlay when an armed action requires hold-confirm
    if (p && p.arm) {
        hits.length = 0; // block background hits while confirming
        cv.fillRect(0, 48, 1600, 472, alpha('#02040a', 0.84));
        const mx = 420, my = 128, mw = 760, mh = 264;
        cv.card(mx, my, mw, mh, 8, [[0, '#0d1a30'], [1, '#060c18']]);
        cv.strokeRoundRect(mx, my, mw, mh, 8, 1.5, alpha(C.ice, 0.55));
        blade(cv, mx + 28, my + 26, 24, C.champagne, 4);
        cv.text(ARM_TITLE[p.arm] || 'ПОДТВЕРЖДЕНИЕ ДЕЙСТВИЯ', mx + 48, my + 47, 22, C.white, B);
        cv.text(p.message || 'Удерживайте кнопку подтверждения 1,2 секунды', mx + mw / 2, my + 114, 18, C.dim, M);
        cockpitBtn(cv, hits, 'hold-confirm', mx + 36, my + 156, 440, 72,
            'ПОДТВЕРДИТЬ · УДЕРЖИВАТЬ', true, C.ice, { size: 20 });
        cockpitBtn(cv, hits, 'preset-cancel', mx + 500, my + 156, 224, 72,
            'ОТМЕНА', false, C.dim, { size: 19 });
    }
}

// =====================================================================
// SUB-SCREEN: СЕРВИС (USB backup, probe refresh, diagnostics, touch test)
// =====================================================================
function renderService(cv, snap, hits) {
    shell(cv, hits, 3, C.champagne, ['#0c40a8', C.champagne, C.ice]);

    blade(cv, 42, 74, 26, C.champagne, 4);
    cv.text('СЕРВИС И ДИАГНОСТИКА', 64, 97, 26, C.white, B);
    cockpitBtn(cv, hits, 'service-back', 1340, 68, 218, 48, 'НАЗАД К ПАМЯТИ', false, C.ice, { size: 16 });
    hairline(cv, 42, 124, 1516, false);

    const probe = snap && snap.comfort;
    const probeSub = probe && probe.state === 'reading' ? 'Читаем датчики Холла 0x6D / 0x6E...' :
        probe && probe.state === 'snapshot' ? 'Служба Comfort на связи · для опроса датчиков нужны P и 0 км/ч' :
        'Свежие показания Холла 0x6D / 0x6E по всем 8 осям комфортных кресел';

    const cards = [
        { id: 'transfer-open', t: 'КОПИЯ НАСТРОЕК (USB)', d: 'Сохранить или восстановить память M1–M3 и выход на флешку BMWG32', b: 'ОТКРЫТЬ ПЕРЕНОС', c: C.champagne },
        { id: 'probe', t: 'ДАТЧИКИ ПРИВОДОВ (8/8)', d: probeSub, b: 'ОБНОВИТЬ ПОЗИЦИИ', c: C.ice },
        { id: 'diag-open', t: 'СИГНАЛЫ BMW И ИСТОРИЯ', d: 'Живой статус шин Climate, ComfortFunction2, SeatFunction и журнал', b: 'ОТКРЫТЬ СИГНАЛЫ', c: C.emerald },
        { id: 'input-test', t: 'ТЕСТ КАСАНИЙ ЭКРАНА', d: 'Проверка удержания и отпускания без отправки команд на моторы кресел', b: 'ЗАПУСТИТЬ ТЕСТ', c: C.amethyst }
    ];

    for (let i = 0; i < cards.length; i++) {
        const k = cards[i], col = i % 2, row = Math.floor(i / 2);
        const x = 42 + col * 774, y = 148 + row * 168, w = 742, h = 148;
        cv.card(x, y, w, h, 4, [[0, '#091222'], [1, '#040811']]);
        cv.line(x, y, x + w, y, 1, alpha('#8bd4ff', 0.18));
        blade(cv, x + 16, y + 18, 22, k.c, 4);
        cv.text(k.t, x + 36, y + 38, 20, C.white, B);
        cv.text(k.d, x + 36, y + 74, 16, C.dim, L);
        cockpitBtn(cv, hits, k.id, x + 36, y + 92, 290, 42, k.b, false, k.c, { size: 15 });
    }
}

function render(cv, page, snap, state, opts) {
    const o = opts || {};
    const hits = [];
    const phase = o.phase || 0;
    if (o.serviceOpen) renderService(cv, snap, hits);
    else if (page === 0) renderClimate(cv, snap, state, phase, hits);
    else if (page === 1) renderSeats(cv, snap, hits);
    else if (page === 2) renderMassage(cv, snap, state, phase, hits);
    else renderMemory(cv, snap, hits);
    return { hits: hits };
}

function hasActiveAnimation(page, snap) {
    if (!snap || !snap.rows) return false;
    if (page === 0) {
        return !!(rowLevel(snap.rows[0]) || rowLevel(snap.rows[1]) || rowLevel(snap.rows[3]) || rowLevel(snap.rows[4]));
    }
    if (page === 2) {
        const d2 = snap.rows[2] && snap.rows[2].data;
        const d5 = snap.rows[5] && snap.rows[5].data;
        return !!((d2 && (d2.active === true || d2.reportedStrength)) || (d5 && (d5.active === true || d5.reportedStrength)));
    }
    return false;
}

module.exports = { render: render, hasActiveAnimation: hasActiveAnimation, TABS: TABS };
