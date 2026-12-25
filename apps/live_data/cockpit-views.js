'use strict';
// BMW Munich Cockpit Concept v2.0 — Hero views for «Сигналы» (02-params-02-signals.png)
// and «Двигатель B57» (02-params-03-b57.png). Strictly ES2017 (Node 8.7.0 compatible).
// Uses ONLY real vehicle telemetry — ZERO fabricated channels or unverified thresholds.
const { withAlpha } = require('./kit/canvas');
const K = require('./cockpit');
const C = K.C;
let assets = null;
try { assets = require('./cockpit-assets'); } catch (e) { assets = null; }

const finite = Number.isFinite;
const fmtDec = (n, d) => finite(n) ? n.toFixed(d).replace('.', ',') : '—';
const fmtSpace = n => finite(n) ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '—';

// ==================== SCREEN 2: «СИГНАЛЫ 1/2» (3D G32 + TPMS + ONBOARD) ====================
function drawSignalsHero(cv, t, G, d, onAll) {
    const extra = cv.extra || 0;
    const carCx = 516, carCy = 278 + Math.round(extra * 0.42);

    // Subtle top-left action button to open the full 46-signal scrollable list
    K.btn(cv, t, 40, 56, 0, 32, 'Все сигналы', onAll, { key: 'sig-all', size: 16 });

    // Centered 3D Glacier Silver 0A83 BMW G32 GT top view on pure #02040a (zero edge seam!)
    if (assets) assets.drawCarTop(cv, carCx, carCy);

    // 4 real TPMS wheels with luminous dots and leader lines
    const corners = [
        { name: 'ПЕРЕД Л', idx: 0, right: false, tx: 332, ty: carCy - 118, dotX: carCx - 112 },
        { name: 'ПЕРЕД П', idx: 1, right: true,  tx: 700, ty: carCy - 118, dotX: carCx + 112 },
        { name: 'ЗАД Л',   idx: 2, right: false, tx: 332, ty: carCy + 82,  dotX: carCx - 112 },
        { name: 'ЗАД П',   idx: 3, right: true,  tx: 700, ty: carCy + 82,  dotX: carCx + 112 }
    ];
    corners.forEach(c => {
        const v = (d.tyres && d.tyres[c.idx]) || {};
        const hasP = finite(v.p);
        const steps = hasP && finite(v.pt) ? Math.round(Math.abs(v.p - v.pt) * 10) : 0;
        const okCol = (t && t.text) || C.white;
        const dotCol = c.idx >= 2 ? C.emerald : C.ice;
        const col = !hasP ? C.muted : steps ? G.mix('#ffd17c', '#ff6143', 1 - 1 / steps) : okCol;
        const glowCol = !hasP ? C.muted : steps ? col : dotCol;

        // Luminous dot beside the wheel arch + crisp horizontal leader line
        const lineY = c.ty + 2;
        if (cv.gradientRect) {
            const lx0 = c.right ? c.dotX + 10 : c.tx + 12;
            const lw = Math.max(20, c.right ? (c.tx - 12 - lx0) : (c.dotX - 10 - lx0));
            cv.gradientRect(lx0, lineY, lw, 1, c.right
                ? [[0, withAlpha(glowCol, 0.55)], [1, withAlpha(glowCol, 0.08)]]
                : [[0, withAlpha(glowCol, 0.08)], [1, withAlpha(glowCol, 0.55)]]);
        } else {
            cv.fillRect(c.right ? c.dotX + 8 : c.tx + 10, lineY, Math.abs(c.dotX - c.tx) - 18, 1, withAlpha(glowCol, 0.35));
        }
        if (cv.circle) {
            cv.circle(c.dotX, lineY, 13, withAlpha(glowCol, 0.16));
            cv.circle(c.dotX, lineY, 6.5, withAlpha(glowCol, 0.42));
            cv.circle(c.dotX, lineY, 3.8, C.white);
        }

        // Eyebrow: wheel name · temp · target
        const tempTxt = finite(v.t) ? ((v.t >= 0 ? '+' : '') + Math.round(v.t) + ' °C') : '';
        const tgtTxt = finite(v.pt) ? ('ЦЕЛЬ ' + fmtDec(v.pt, 1)) : '';
        const eye = [c.name, tempTxt, tgtTxt].filter(Boolean).join(' · ');
        const textX = c.right ? c.tx : c.tx;
        const align = c.right ? 'left' : 'right';
        cv.text(eye, textX, c.ty - 32, 13, C.dim, { align, font: 'bold', spacing: 0.4, literal: true });

        // Big pressure numeral + unit
        const pTxt = hasP ? fmtDec(v.p, 1) : '—';
        if (c.right) {
            cv.text(pTxt, textX, c.ty + 20, 56, hasP ? col : C.muted, { align: 'left', font: 'num', literal: true });
            if (hasP) {
                const nw = cv.textWidth(pTxt, 56, { font: 'num', literal: true });
                cv.text('бар', textX + nw + 8, c.ty + 18, 22, C.dim, { align: 'left', font: 'label', literal: true });
            }
        } else {
            const unitW = hasP ? cv.textWidth('бар', 22, { font: 'label', literal: true }) + 8 : 0;
            if (hasP) cv.text('бар', textX, c.ty + 18, 22, C.dim, { align: 'right', font: 'label', literal: true });
            cv.text(pTxt, textX - unitW, c.ty + 20, 56, hasP ? col : C.muted, { align: 'right', font: 'num', literal: true });
        }
    });

    if (!d.pressureUnit) {
        cv.text('Единица давления неизвестна', carCx, 496 + extra, 16, C.gold, { align: 'center', literal: true });
    }

    // ==================== RIGHT COLUMN: БОРТОВАЯ СЕТЬ И ТОПЛИВО ====================
    const rx = 1096, rw = 458;
    const ey = 106 + Math.round(extra * 0.12);
    cv.text('БОРТОВАЯ СЕТЬ И ТОПЛИВО', rx + rw, ey, 14, C.champagne, {
        align: 'right', font: 'bold', spacing: 0.8, literal: true
    });
    K.hairline(cv, rx, ey + 14, rw, true);

    const batCol = !finite(d.battery) ? C.muted : d.battery >= 75 ? C.emerald : d.battery >= 50 ? C.gold : C.ruby;
    const outTxt = finite(d.outside) ? ((d.outside > 0 ? '+' : '') + fmtDec(d.outside, 1) + ' °C') : '—';
    const rows = [
        { label: 'ЗАРЯД АКБ 12 В (SOC)', val: finite(d.battery) ? (Math.round(d.battery) + ' %') : '—', col: batCol },
        { label: 'ТОПЛИВО В БАКЕ', val: finite(d.tank) ? (fmtDec(d.tank, 0) + ' л') : '—', col: finite(d.tank) && d.tank < 12 ? C.amber : C.white },
        { label: 'ЗАПАС ХОДА', val: finite(d.range) ? (fmtSpace(d.range) + ' км') : '—', col: finite(d.range) ? C.ice : C.muted },
        { label: 'НАРУЖНАЯ ТЕМПЕРАТУРА', val: outTxt, col: finite(d.outside) ? C.ice : C.muted },
        { label: 'СРЕДНИЙ РАСХОД · БК 1', val: finite(d.avg) ? (fmtDec(d.avg, 1) + ' л/100') : '—', col: finite(d.avg) ? C.champagne : C.muted },
        { label: 'ПРОБЕГ', val: finite(d.odo) ? (fmtSpace(d.odo) + ' км') : '—', col: finite(d.odo) ? C.white : C.muted }
    ];
    const rowStep = 58;
    rows.forEach((r, i) => {
        const y = ey + 56 + i * rowStep;
        cv.text(r.label, rx, y, 14, C.dim, { font: 'bold', spacing: 0.4, literal: true });
        cv.text(r.val, rx + rw, y + 6, 30, r.col, { align: 'right', font: 'num', literal: true });
        if (i < rows.length - 1) K.hairline(cv, rx, y + 24, rw, true);
    });

    K.fiberStrip(cv, extra);
}

// ==================== SCREEN 3: «ДВИГАТЕЛЬ B57» (3D CUTAWAY + CHANNELS + DPF) ====================
function drawEngineHero(cv, t, G, d, onDetails, onEnergy) {
    const extra = cv.extra || 0;
    const cy = 282 + Math.round(extra * 0.42);

    // ==================== LEFT COLUMN: B57D30 · DDE + OBD-II ====================
    const lx = 44, lw = 448;
    const ly = 104 + Math.round(extra * 0.12);
    cv.text('B57D30 · DDE + OBD-II', lx, ly, 14, C.champagne, {
        font: 'bold', spacing: 0.8, literal: true
    });
    K.hairline(cv, lx, ly + 14, lw, false);

    const oilCol = !finite(d.oil) ? C.muted : d.oil < 65 ? C.ice : d.oil <= 105 ? C.ice : d.oil <= 115 ? C.gold : C.ruby;
    const voltCol = !finite(d.volt) ? C.muted : d.volt >= 13.0 ? C.emerald : d.volt >= 12.0 ? C.gold : C.ruby;
    const leftRows = [
        { label: 'МАСЛО · BMW CDS', val: finite(d.oil) ? (Math.round(d.oil) + ' °C') : '—', col: oilCol },
        { label: 'ОХЛ. ЖИДКОСТЬ', val: finite(d.coolant) ? (Math.round(d.coolant) + ' °C') : '—', col: finite(d.coolant) ? C.white : C.muted },
        { label: 'ОБОРОТЫ', val: finite(d.rpm) ? (fmtDec(d.rpm, 1) + ' об/мин') : '—', col: finite(d.rpm) ? C.white : C.muted },
        { label: 'НАПРЯЖЕНИЕ DDE', val: finite(d.volt) ? (fmtDec(d.volt, 2) + ' V') : '—', col: voltCol },
        { label: 'РАСХОД ВОЗДУХА', val: finite(d.maf) ? (fmtDec(d.maf, 2) + ' г/с') : '—', col: finite(d.maf) ? C.ice : C.muted }
    ];
    leftRows.forEach((r, i) => {
        const y = ly + 56 + i * 62;
        cv.text(r.label, lx, y, 14, C.dim, { font: 'bold', spacing: 0.4, literal: true });
        cv.text(r.val, lx + lw, y + 6, 30, r.col, { align: 'right', font: 'num', literal: true });
        if (i < leftRows.length - 1) K.hairline(cv, lx, y + 24, lw, false);
    });

    // Subtle navigation buttons below left column
    K.btn(cv, t, lx, 456 + Math.round(extra * 0.6), 0, 34, 'Все параметры', onDetails, { key: 'eng-all', size: 16 });
    if (onEnergy) {
        K.btn(cv, t, lx + 190, 456 + Math.round(extra * 0.6), 0, 34, 'Энергия', onEnergy, { key: 'eng-energy', size: 16 });
    }

    // ==================== CENTER: LARGE 3D B57D30 CUTAWAY ====================
    if (assets) assets.drawEngineLarge(cv, 796, cy);

    // ==================== RIGHT COLUMN: САЖЕВЫЙ ФИЛЬТР · DPF ====================
    const rx = 1106, rw = 448;
    const ry = 104 + Math.round(extra * 0.12);
    const active = d.regen === 'active', requested = d.regen === 'requested';
    const dpfCol = active ? C.amber : requested ? C.gold : d.regen === 'idle' ? C.emerald : C.muted;
    const dpfStatus = active ? 'Идёт регенерация'
        : requested ? 'Есть запрос на прожиг'
        : d.regen === 'idle' ? 'Прожиг не требуется'
        : (d.matched ? 'Статус не определён' : 'Откройте «Блоки» · «Сканировать»');

    cv.text('САЖЕВЫЙ ФИЛЬТР · DPF', rx + rw - 16, ry, 14, C.champagne, {
        align: 'right', font: 'bold', spacing: 0.8, literal: true
    });

    // Slanted hero blade on the right edge matching 02-params-03-b57.png (stops cleanly at hairline)
    K.blade(cv, rx + rw - 24, ry + 16, 120, dpfCol, 4);

    // Giant soot mass readout (44BE) — NO fabricated 28 g threshold!
    const sootTxt = finite(d.soot) ? fmtDec(d.soot, 2) : '—';
    const rightTxtX = rx + rw - 36;
    const unitW = finite(d.soot) ? cv.textWidth('г', 26, { font: 'label', literal: true }) + 8 : 0;
    if (finite(d.soot)) {
        cv.text('г', rightTxtX, ry + 88, 26, C.dim, { align: 'right', font: 'label', literal: true });
    }
    cv.text(sootTxt, rightTxtX - unitW, ry + 88, 72, finite(d.soot) ? dpfCol : C.muted, {
        align: 'right', font: 'num', literal: true
    });
    cv.text(dpfStatus, rightTxtX, ry + 122, 15, active || requested ? dpfCol : C.dim, {
        align: 'right', literal: true
    });

    // Subtle thin bottom accent rail under the DPF hero block
    K.hairline(cv, rx, ry + 136, rw - 22, true);
    if (finite(d.soot)) {
        const barW = Math.max(12, Math.min(180, Math.round(d.soot * 4.5)));
        cv.fillRect(rx + rw - 22 - barW, ry + 135, barW, 3, dpfCol);
    }

    const dpfRows = [
        { label: 'МАСЛЯНАЯ ЗОЛА', val: finite(d.ash) ? (fmtDec(d.ash, 2) + ' г') : '—', col: finite(d.ash) ? C.white : C.muted },
        { label: 'ПОСЛЕ РЕГЕНЕРАЦИИ', val: finite(d.sinceRegen) ? (fmtDec(d.sinceRegen, 1) + ' км') : '—', col: finite(d.sinceRegen) ? C.ice : C.muted },
        { label: 'ТЕМП. ПЕРЕД DPF', val: finite(d.dpfTemp) ? (fmtDec(d.dpfTemp, 1) + ' °C') : '—', col: finite(d.dpfTemp) && d.dpfTemp >= 500 ? C.amber : (finite(d.dpfTemp) ? C.white : C.muted) }
    ];
    dpfRows.forEach((r, i) => {
        const y = ry + 190 + i * 66;
        cv.text(r.label, rx, y, 14, C.dim, { font: 'bold', spacing: 0.4, literal: true });
        cv.text(r.val, rx + rw, y + 6, 30, r.col, { align: 'right', font: 'num', literal: true });
        if (i < dpfRows.length - 1) K.hairline(cv, rx, y + 24, rw, true);
    });

    // Bottom subtle source badge
    const note = d.matched ? '0F1FE8 · D83BX7C0 · ТОЛЬКО ЧТЕНИЕ' : (d.unitNote || 'DDE + OBD-II · ТОЛЬКО ЧТЕНИЕ');
    cv.text(note, rx + rw, 474 + Math.round(extra * 0.6), 13, C.muted, {
        align: 'right', font: 'bold', spacing: 0.5, literal: true
    });

    K.fiberStrip(cv, extra);
}

module.exports = { drawSignalsHero, drawEngineHero };
