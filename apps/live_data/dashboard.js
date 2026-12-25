'use strict';

// BMW Munich Cockpit Concept v2.0 — Hero ALPINA Gauges Dashboard for «Параметры».
// Matches Designer mockup 02-params-01-gauges.png with 100% real vehicle telemetry (ZERO fake values).
// Left dial: RPM (0–6000). Right dial: Oil temp (0–150 °C). Center: Gear + 3D B57 cutaway.
// Bottom strip: Coolant, 12 V Battery SoC (%), DPF Soot (g).
const K = require('./cockpit');
const C = K.C;
let assets = null;
try { assets = require('./cockpit-assets'); } catch (e) { assets = null; }

const corners = ['FL', 'FR', 'RL', 'RR'];
const finite = Number.isFinite;
const number = v => v && !v.bad && !v.stale && !v.raw && finite(v.n) ? v.n : null;

function snapshot(read, diag, pressureUnit, reason) {
    const n = id => number(read(id));
    const torque = n('torque'), rpm = n('rpm'), gear = read('gear');
    const power = finite(torque) && finite(rpm) ? Math.max(0, torque) * rpm / 9549 * 1.35962162 : null;
    const avg = read('avgCons1'), flow = n('flow'), speed = n('speed');
    const perHour = finite(speed) && speed < 5;
    const instant = finite(flow) && finite(speed) ? (perHour ? flow : flow * 100 / speed) : null;
    const unit = ['BAR', 'KPA', 'PSI'].includes(pressureUnit) ? pressureUnit : null;
    // Both TPMS signals are decoded to bar upstream. Compare exactly what is displayed.
    const pressure = id => {
        const v = n(id);
        return unit && finite(v) && v >= 0 && v < 10 ? Math.round(v * 10) / 10 : null;
    };
    return {
        torque, power, rpm,
        gear: gear && !gear.dim && !gear.bad && !gear.stale ? gear.text : null,
        oil: n('oil'), coolant: n('coolant'), atf: diag.atf, soot: diag.soot, regen: diag.regen,
        battery: n('battery'), tank: n('tank'), range: n('range'),
        avg: avg && avg.u === 'l/100km' ? number(avg) : null,
        instant, perHour, reason: finite(flow) ? 'Нет скорости' : reason,
        pressureUnit: unit,
        tyres: corners.map(k => {
            const pt = pressure('pt' + k);
            return { p: pressure('p' + k), pt: pt > 0 ? pt : null, t: n('t' + k) };
        })
    };
}

function fmtSpace(n) {
    if (!finite(n)) return '—';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function fmtDec(n, dec) {
    return finite(n) ? n.toFixed(dec).replace('.', ',') : '—';
}

function draw(cv, t, G, d) {
    const extra = cv.extra || 0;
    const cy = 278 + Math.round(extra * 0.35);
    const dialR = 180;

    // Subtle deep-blue cockpit ambiance behind outer dials only (pure #02040a behind 3D engine!)
    K.glow(cv, 260, cy, 210, C.deepBlue, 0.14);
    K.glow(cv, 1340, cy, 210, C.deepBlue, 0.14);

    // ==================== LEFT ALPINA DIAL: RPM ====================
    const hasRpm = finite(d.rpm);
    const rpmStatus = !hasRpm ? 'ОЖИДАНИЕ ДАННЫХ'
        : d.rpm >= 4500 ? 'ПОВЫШЕННЫЕ ОБОРОТЫ'
        : d.rpm >= 1100 ? 'НОРМАЛЬНЫЙ РЕЖИМ'
        : d.rpm > 0 ? 'ХОЛОСТОЙ ХОД'
        : 'ДВИГАТЕЛЬ ВЫКЛ.';
    const rpmCol = !hasRpm ? C.muted : d.rpm >= 4500 ? C.ruby : C.emerald;

    K.radialDial(cv, 260, cy, dialR, {
        min: 0, max: 6000, value: hasRpm ? d.rpm : null,
        majors: 6, minors: 1,
        labels: ['0', '1', '2', '3', '4', '5', '6'],
        redFrom: 4800,
        rimColor: hasRpm && d.rpm >= 4500 ? C.ruby : C.ice,
        subtitle: 'ALPINA · B57',
        valueText: hasRpm ? fmtSpace(d.rpm) : '—',
        valueSize: hasRpm && d.rpm >= 1000 ? 44 : 46,
        valueColor: hasRpm ? C.white : C.muted,
        unit: 'ОБ/МИН',
        status: rpmStatus,
        statusColor: rpmCol
    });

    // ==================== RIGHT ALPINA DIAL: OIL TEMP ====================
    const hasOil = finite(d.oil);
    const oilStatus = !hasOil ? 'ОЖИДАНИЕ ДАННЫХ'
        : d.oil < 65 ? 'ПРОГРЕВ'
        : d.oil <= 105 ? 'РАБОЧАЯ ТЕМПЕРАТУРА'
        : d.oil <= 115 ? 'ВЫСОКАЯ ТЕМПЕРАТУРА'
        : 'ПЕРЕГРЕВ';
    const oilCol = !hasOil ? C.muted : d.oil < 65 ? C.ice : d.oil <= 105 ? C.emerald : d.oil <= 115 ? C.gold : C.ruby;

    K.radialDial(cv, 1340, cy, dialR, {
        min: 0, max: 150, value: hasOil ? d.oil : null,
        majors: 6, minors: 1,
        labels: ['0', '25', '50', '75', '100', '125', '150'],
        redFrom: 120,
        rimColor: hasOil ? oilCol : C.emerald,
        subtitle: 'BMW CDS · B57',
        valueText: hasOil ? (Math.round(d.oil) + '°') : '—',
        valueSize: 48,
        valueColor: hasOil ? C.white : C.muted,
        unit: 'МАСЛО ДВС',
        status: oilStatus,
        statusColor: oilCol
    });

    // ==================== CENTER: GEAR + 3D B57 CUTAWAY ====================
    const topY = 82 + Math.round(extra * 0.15);
    cv.text('ТРАНСМИССИЯ ZF 8HP · XDRIVE', 800, topY, 15, C.champagne, {
        align: 'center', font: 'bold', spacing: 1.4, literal: true
    });
    const gearText = d.gear || '—';
    cv.text(gearText, 800, d.gear ? (topY + 94) : (topY + 76), d.gear ? 90 : 56, d.gear ? C.white : C.muted, {
        align: 'center', font: 'bold', literal: true
    });

    // Studio 3D B57D30 cutaway softly feathered into #02040a
    const engCy = topY + 226;
    if (assets) assets.drawEngineSmall(cv, 800, engCy);

    // ==================== BOTTOM 3-COLUMN FRAMELESS STRIP ====================
    const stripY = 442 + Math.round(extra * 0.72);
    const coolCol = !finite(d.coolant) ? C.muted : d.coolant < 65 ? C.ice : d.coolant <= 105 ? C.ice : d.coolant <= 112 ? C.gold : C.ruby;
    const batCol = !finite(d.battery) ? C.muted : d.battery >= 75 ? C.emerald : d.battery >= 50 ? C.gold : C.ruby;
    const sootCol = !finite(d.soot) ? C.muted : d.regen === 'active' ? C.amber : d.regen === 'requested' ? C.gold : C.champagne;
    const regenTag = d.regen === 'active' ? ' · ПРОЖИГ' : d.regen === 'requested' ? ' · ЗАПРОС' : '';

    const items = [
        { label: 'ОХЛ. ЖИДКОСТЬ', val: finite(d.coolant) ? (Math.round(d.coolant) + ' °C') : '—', color: coolCol },
        { label: 'АКБ 12 В · SOC', val: finite(d.battery) ? (Math.round(d.battery) + ' %') : '—', color: batCol },
        { label: 'САЖА DPF' + regenTag, val: finite(d.soot) ? (fmtDec(d.soot, 1) + ' г') : '—', color: sootCol }
    ];
    items.forEach((it, i) => {
        const ix = 590 + i * 210;
        if (i) K.vline(cv, ix - 105, stripY - 12, 54);
        cv.text(it.label, ix, stripY, 13, C.dim, { align: 'center', font: 'bold', spacing: 0.7, literal: true });
        cv.text(it.val, ix, stripY + 38, 32, it.color, { align: 'center', font: 'num', literal: true });
    });

    K.fiberStrip(cv, extra);
}

module.exports = { snapshot, draw };
