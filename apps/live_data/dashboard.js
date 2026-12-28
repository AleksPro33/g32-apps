'use strict';

// BMW Munich Cockpit Concept v2.0 — Hero ALPINA Gauges Dashboard for «Параметры».
// Matches Designer mockup 02-params-01-gauges.png with 100% real vehicle telemetry (ZERO fake values).
// Left dial: RPM (0–6000). Right dial: Oil temp (0–150 °C). Center: Gear + 3D B57 cutaway.
// Bottom strip: coolant, transmission oil, 12 V battery SoC and DPF soot.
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
        flow, instant, perHour, reason: finite(flow) ? 'Нет скорости' : reason,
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

function fuelText(units, n, u, decimals) {
    if (!finite(n)) return '—';
    const v = units ? units.shown({n,u,d:decimals}) : {n,u,d:decimals};
    const label = {'l/h':'л/ч','l/100 km':'л/100 км',l:'л',km:'км'}[v.u] || v.u;
    return fmtDec(v.n,v.d) + ' ' + label;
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
    const source = key => key === 'OBD' ? 'OBD-II' : key === 'CDS' ? 'BMW CDS' : '';

    K.radialDial(cv, 260, cy, dialR, {
        min: 0, max: 6000, value: hasRpm ? d.rpm : null,
        majors: 6, minors: 1,
        labels: ['0', '1', '2', '3', '4', '5', '6'],
        rimColor: C.ice,
        subtitle: 'ALPINA · B57',
        valueText: hasRpm ? fmtSpace(d.rpm) : '—',
        valueSize: hasRpm && d.rpm >= 1000 ? 44 : 46,
        valueColor: hasRpm ? C.white : C.muted,
        unit: 'ОБ/МИН',
        status: hasRpm ? source(d.rpmSource) : 'ОЖИДАНИЕ ДАННЫХ',
        statusColor: hasRpm ? C.ice : C.muted
    });

    // ==================== RIGHT ALPINA DIAL: OIL TEMP ====================
    const hasOil = finite(d.oil);
    const fahrenheit = d.displayUnits && d.displayUnits.unit('°C') === '°F';
    const temp = n => Math.round(fahrenheit ? n * 1.8 + 32 : n);
    const unit = fahrenheit ? '°F' : '°C';

    K.radialDial(cv, 1340, cy, dialR, {
        min: 0, max: 150, value: hasOil && d.oil >= 0 && d.oil <= 150 ? d.oil : null,
        majors: 6, minors: 1,
        labels: [0,25,50,75,100,125,150].map(n => String(temp(n))),
        rimColor: C.emerald,
        subtitle: 'МАСЛО ДВС · B57',
        valueText: hasOil ? String(temp(d.oil)) : '—',
        valueSize: 48,
        valueColor: hasOil ? C.white : C.muted,
        unit,
        status: hasOil ? 'BMW CDS' : 'ОЖИДАНИЕ ДАННЫХ',
        statusColor: hasOil ? C.emerald : C.muted
    });

    // ==================== CENTER: GEAR + 3D B57 CUTAWAY ====================
    const topY = 82 + Math.round(extra * 0.15);
    cv.text('ТРАНСМИССИЯ ZF 8HP · XDRIVE', 800, topY, 15, C.champagne, {
        align: 'center', font: 'bold', spacing: 1.4, literal: true
    });
    const gearText = d.gear === 'N or P' ? 'N / P' : d.gear || '—';
    cv.text(gearText, 800, d.gear ? (topY + 94) : (topY + 76), d.gear ? 90 : 56, d.gear ? C.white : C.muted, {
        align: 'center', font: 'bold', literal: true
    });

    // Studio 3D B57D30 cutaway softly feathered into #02040a
    const engCy = topY + 226;
    if (assets) assets.drawEngineSmall(cv, 800, engCy);

    if (d.dde) {
        const rate = fuelText(d.displayUnits,d.flow,'l/h',2);
        const instant = fuelText(d.displayUnits,d.perHour ? null : d.instant,'l/100 km',1);
        for (const [x,label,text,col] of [[535,'РАСХОД · DDE 4456',rate,C.ice],
            [1065,'МГНОВЕННЫЙ',instant,C.emerald]]) {
            cv.text(label,x,topY+32,14,C.dim,{align:'center',font:'bold',spacing:0.6,literal:true});
            cv.text(text,x,topY+72,31,text==='—'?C.muted:col,{align:'center',font:'num',literal:true});
        }
    }

    // ==================== BOTTOM 4-COLUMN FRAMELESS STRIP ====================
    const stripY = 442 + Math.round(extra * 0.72);
    const coolantSource = finite(d.coolant) && source(d.coolantSource);
    const batCol = !finite(d.battery) ? C.muted : d.battery >= 75 ? C.emerald : d.battery >= 50 ? C.gold : C.ruby;
    const sootCol = !finite(d.soot) ? C.muted : d.regen === 'active' ? C.amber : d.regen === 'requested' ? C.gold : C.champagne;
    const regenTag = d.regen === 'active' ? ' · ПРОЖИГ' : d.regen === 'requested' ? ' · ЗАПРОС' : '';

    const items = [
        { label: coolantSource ? 'ОЖ · ' + coolantSource : 'ОХЛ. ЖИДКОСТЬ', val: finite(d.coolant) ? (temp(d.coolant) + ' ' + unit) : '—', color: finite(d.coolant) ? C.ice : C.muted },
        { label: 'МАСЛО АКПП · EGS', val: finite(d.atf) ? (temp(d.atf) + ' ' + unit) : '—', color: finite(d.atf) ? C.white : C.muted },
        { label: 'АКБ 12 В · SOC', val: finite(d.battery) ? (Math.round(d.battery) + ' %') : '—', color: batCol },
        { label: 'САЖА DPF' + regenTag, val: finite(d.soot) ? (fmtDec(d.soot, 1) + ' г') : '—', color: sootCol }
    ];
    items.forEach((it, i) => {
        const ix = 500 + i * 200;
        if (i) K.vline(cv, ix - 100, stripY - 12, 54);
        cv.text(it.label, ix, stripY, 13, C.dim, { align: 'center', font: 'bold', spacing: 0.7, literal: true });
        cv.text(it.val, ix, stripY + 38, 32, it.color, { align: 'center', font: 'num', literal: true });
    });

    K.fiberStrip(cv, extra);
}

module.exports = { snapshot, draw, fuelText };
