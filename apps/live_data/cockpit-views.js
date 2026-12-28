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
function readings(d) {
    const units = d.displayUnits;
    const label = u => ({bar:'бар',kPa:'кПа',km:'км',l:'л','l/h':'л/ч','l/100 km':'л/100 км'})[u] || u;
    const unit = u => label(units ? units.unit(u) : u);
    const num = (n,u) => units && finite(n) ? units.shown({n,u}).n : n;
    const text = (n,u,decimals) => finite(n) ? fmtDec(num(n,u),decimals) + ' ' + unit(u) : '—';
    return {unit,num,text};
}
const fmtSpace = n => finite(n) ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '—';

// ==================== SCREEN 2: «СИГНАЛЫ 1/2» (3D G32 + TPMS + ONBOARD) ====================
function drawSignalsHero(cv, t, G, d, onAll) {
    const show = readings(d), pressure = show.unit('bar'), digits = pressure === 'бар' ? 1 : 0;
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
        const tempTxt = finite(v.t) ? ((show.num(v.t,'°C') >= 0 ? '+' : '') + show.text(v.t,'°C',0)) : '';
        const tgtTxt = finite(v.pt) ? ('ЦЕЛЬ ' + fmtDec(show.num(v.pt,'bar'), digits)) : '';
        const eye = [c.name, tempTxt, tgtTxt].filter(Boolean).join(' · ');
        const textX = c.right ? c.tx : c.tx;
        const align = c.right ? 'left' : 'right';
        cv.text(eye, textX, c.ty - 32, 13, C.dim, { align, font: 'bold', spacing: 0.4, literal: true });

        // Big pressure numeral + unit
        const pTxt = hasP ? fmtDec(show.num(v.p,'bar'), digits) : '—';
        if (c.right) {
            cv.text(pTxt, textX, c.ty + 20, 56, hasP ? col : C.muted, { align: 'left', font: 'num', literal: true });
            if (hasP) {
                const nw = cv.textWidth(pTxt, 56, { font: 'num', literal: true });
                cv.text(pressure, textX + nw + 8, c.ty + 18, 22, C.dim, { align: 'left', font: 'label', literal: true });
            }
        } else {
            const unitW = hasP ? cv.textWidth(pressure, 22, { font: 'label', literal: true }) + 8 : 0;
            if (hasP) cv.text(pressure, textX, c.ty + 18, 22, C.dim, { align: 'right', font: 'label', literal: true });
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
    const outTxt = (show.num(d.outside,'°C') > 0 ? '+' : '') + show.text(d.outside,'°C',1);
    const distance = n => finite(n) ? fmtSpace(show.num(n,'km')) + ' ' + show.unit('km') : '—';
    const rows = [
        { label: 'ЗАРЯД АКБ 12 В (SOC)', val: finite(d.battery) ? (Math.round(d.battery) + ' %') : '—', col: batCol },
        { label: 'ТОПЛИВО В БАКЕ', val: show.text(d.tank,'l',show.unit('l') === 'л' ? 0 : 1), col: finite(d.tank) && d.tank < 12 ? C.amber : C.white },
        { label: 'ЗАПАС ХОДА', val: distance(d.range), col: finite(d.range) ? C.ice : C.muted },
        { label: 'НАРУЖНАЯ ТЕМПЕРАТУРА', val: outTxt, col: finite(d.outside) ? C.ice : C.muted },
        { label: 'РАСХОД БК 1 · ОЦЕНКА', val: show.text(d.avg,'l/100 km',1), col: finite(d.avg) ? C.champagne : C.muted },
        { label: 'ПРОБЕГ', val: distance(d.odo), col: finite(d.odo) ? C.white : C.muted }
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

    // ==================== LEFT COLUMN: LIVE ENGINE AND GEARBOX DATA ====================
    const lx = 44, lw = 448;
    const ly = 104 + Math.round(extra * 0.12);
    cv.text('ДВИГАТЕЛЬ И АКПП', lx, ly, 14, C.champagne, {
        font: 'bold', spacing: 0.8, literal: true
    });
    K.hairline(cv, lx, ly + 14, lw, false);

    const source = key => key === 'OBD' ? ' · OBD-II' : key === 'CDS' ? ' · BMW CDS' : '';
    const show = readings(d);
    const temp = n => show.text(n,'°C',0);
    const leftRows = [
        { label: 'МАСЛО ДВС · BMW CDS', val: temp(d.oil), col: C.ice },
        { label: 'МАСЛО АКПП · EGS', val: temp(d.atf), col: C.white },
        { label: 'ОХЛ. ЖИДКОСТЬ' + source(d.coolantSource), val: temp(d.coolant), col: C.ice },
        { label: 'ОБОРОТЫ' + source(d.rpmSource), val: finite(d.rpm) ? (fmtDec(d.rpm, 1) + ' об/мин') : '—', col: C.white },
        { label: 'НАПРЯЖЕНИЕ DDE · OBD-II', val: finite(d.volt) ? (fmtDec(d.volt, 2) + ' В') : '—', col: C.white },
        { label: 'РАСХОД ВОЗДУХА · OBD-II', val: finite(d.maf) ? (fmtDec(d.maf, 2) + ' г/с') : '—', col: C.ice }
    ];
    if (d.matched) {
        const boost = d.relativeBoost || {}, fuel = d.fuelRate || {};
        const decimals = show.unit('bar') === 'бар' ? 2 : 1;
        const pressure = show.text(boost.n / 100,'bar',decimals).replace(/^-(?=0,0+ )/,'');
        leftRows.push(
            {label:'НАДДУВ ОТН. АТМОСФЕРЫ', val:boost.why || pressure, col:C.ice, note:boost.why},
            {label:'РАСХОД ТОПЛИВА · DDE 5E', val:fuel.why || show.text(fuel.n,'l/h',2), col:C.white, note:fuel.why}
        );
    }
    leftRows.forEach((r, i) => {
        const y = ly + 42 + i * ((d.matched ? 40 : 51) + Math.round(extra * 0.06));
        cv.text(r.label, lx, y, 14, C.dim, { font: 'bold', spacing: 0.4, literal: true });
        cv.text(r.val, lx + lw, y + 6, r.note ? 18 : d.matched ? 26 : 30, r.note || r.val === '—' ? C.muted : r.col, { align: 'right', font: r.note ? 'label' : 'num', literal: true });
        if (i < leftRows.length - 1) K.hairline(cv, lx, y + 18, lw, false);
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
        : d.regen === 'idle' ? 'Нет запроса на прожиг'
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
        { label: 'ПОСЛЕ РЕГЕНЕРАЦИИ', val: show.text(d.sinceRegen,'km',1), col: finite(d.sinceRegen) ? C.ice : C.muted },
        { label: 'ТЕМП. ПЕРЕД DPF', val: show.text(d.dpfTemp,'°C',1), col: finite(d.dpfTemp) && d.dpfTemp >= 500 ? C.amber : (finite(d.dpfTemp) ? C.white : C.muted) }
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
