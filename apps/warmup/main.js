'use strict';
/**
 * Warm-Up - know when the engine is ready to be used, and when it has cooled.
 *
 *   - oil + coolant gauges (oil is what matters: it lags coolant by minutes)
 *   - warm-up calculator: minutes until oil / coolant are warm,
 *     from the measured warm-up rate (typical rates until enough is measured),
 *     projected on the trend graph; "engine off" when a hybrid drives electric
 *   - safe rev limit that climbs from the cold limit to the redline with oil temp
 *   - 20-minute temperature trend
 *   - turbo cool-down: hard driving (high rpm or high power) builds up a cool-down
 *     time (30 s - 3 min) that counts down while driving gently or idling
 *   - gearbox oil (gearbox.js, issue #164): a third gauge, its own "ready in" and trend line, and READY
 *     waits for it too, on a car that has it (the gearbox unit, else the car's signal)
 *   - Cold starts tab: the engine's starts, how many with cold oil and how many cold runs went past the safe rev
 *     limit (coldstarts.js, counted in the background: app.json autostart)
 *   - home-screen widget (app.json startWidget): the state, the oil, "ready in", coolant and gearbox oil at a glance
 *   - Drives tab (issue #235): the lowest and highest oil, coolant and gearbox oil of each of the latest drives,
 *     and on request a CSV of each drive (kit/runtime/drivelog.js, also counted in the background); from Trip Recap
 *     (#251) each drive also sums itself up (km, time, average and top speed, the most g each way, hard brakes, the
 *     most power, the oil's warm-up), shown as Drive, List, Compare and Before / After a marked change (drives.js)
 *   - Ready? tab (from Ready Check, #252): READY / NOT YET / TOO HOT for harder driving with the reason, cards for
 *     the oil, coolant, gearbox oil, 12 V battery, fuel range and tyre pressures with their bands, and this page's
 *     own turbo cool-down with rpm and power over the last 3 minutes (ready.js)
 */
const mgu = require('./kit/mgu');
const { withAlpha, ScaledCanvas } = require('./kit/canvas');
const G = require('./kit/gauges');
const Car = require('./kit/car');
const { COLD_C } = require('./coldstarts');
const { Gearbox } = require('./gearbox');
const { auxiliary } = require('./auxiliary');
const Ready = require('./ready');
const Drives = require('./drives');

const W = 1600, H = 520;
const GO = '#2fd27a';
const HARD_RPM = 3800, HARD_KW = 90;       // above either = hard use (heats the turbo)
const GENTLE_RPM = 2800, GENTLE_KW = 40;   // below both = cooling down
const COOL_MIN = 30, COOL_MAX = 180;       // s of cool-down, growing with the hard-use time
// typical warm-up rates (deg C / min) until enough has been measured
const TYPICAL = { oil: { drive: 4, idle: 1.5 }, coolant: { drive: 7, idle: 3 }, gearbox: { drive: 3, idle: 0.8 } };
const HIST = { oil: 1, coolant: 2, gearbox: 5 };   // a value's place in a hist entry
const GEAR_C = '#b98cff';                  // the gearbox's colour in the trend
const TABS = ['Прогрев', 'Показания', 'Холодные пуски', 'Поездки'];
const P = { warm: 0, ready: 1, cold: 2, drives: 3 };
const CONFIRM_MS = 5000;

/** The safe rev limit for the oil's temperature: the cold limit up to the redline, climbing from 30 deg C to warm. */
function limitFor(engine, settings, oil) {
    const warm = settings.get('warmOil'), red = engine.redline(), cold = Math.min(engine.value('coldLimit', { diesel: 3000, petrol: 3500 }), red);
    if (!G.isNum(oil)) return null;
    if (oil >= warm) return red;
    return Math.round((cold + (red - cold) * G.clamp((oil - 30) / (warm - 30), 0, 1)) / 100) * 100;
}

/* With or without the screen (autostart): the cold starts counted. */
const background = bg => require('./background')(bg, limitFor);

mgu.run({
    localStatusOnly: true,
    localSdkNotices: true,
    background,
    async start(ctx) {
        const { ui, settings } = ctx;
        const bgd = ctx.background || await background(ctx), cs = bgd.cs, drives = bgd.drives;
        let page = 0, dview = 0, sel = 0, markSel = 0, armed = 0;
        // engine profile (diesel / petrol): the Auto redline and cold limit
        const engine = bgd.engine;
        const aux = auxiliary(ctx);
        const inputs = require('./live')(ctx);
        const car = new Car(inputs.context, ['rpm', 'speed', 'temps', 'torque']);
        let lastWarm = null;
        if (ui.onVisible) ui.onVisible((name, on) => {
            if (name === 'MAIN') { lastWarm = null; bgd.atf.visible(on); aux.visible(on); }
        });
        const shown = !ui.isVisible || ui.isVisible('MAIN');
        bgd.atf.visible(shown);
        aux.visible(shown);
        car.setRedline(engine.redline());
        engine.onChange(() => car.setRedline(engine.redline()));
        const gearbox = new Gearbox(ctx, ctx.log, () => ctx.ui.isVisible('MAIN'), bgd.transmission).start();
        drives.dashboardActive = () => ui.isVisible('MAIN');
        // the gearbox oil: the unit's / the signal's, or in the demo one that follows the oil a little behind
        const gearT = (d) => {
            if (d.demo) return G.isNum(d.oil) ? d.oil - 12 : null;
            const value = gearbox.temp();
            return G.isNum(value) || drives.dashboardActive() ? value : bgd.reserve.get(Date.now());
        };

        /* ---------- tracking ---------- */
        const hist = [];             // [t, oil, coolant, rpm, speed, gearbox] every 5 s, 20 min; t = steady clock (mono)
        const power = [];            // [wall t, rpm, kW] every second, 3 min: the Ready? tab's cool-down chart
        let lastPow = 0;
        // the head unit sets its clock after start-up: wall-clock times can jump by hours, which
        // threw the trend lines across the screen. A steady clock only ever moves forward.
        const mono = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };
        let lastHist = 0, lastT = 0;
        // cool-down: hardS = seconds of hard use; needS = cool-down it asks for; cool = gentle seconds done
        let hardS = 0, needS = 0, cool = 0, doneAt = 0;
        car.onSample((sample, t) => {
            const d = inputs.filter(sample);
            // sample times (the demo replays late steps with theirs) are wall-clock: a step back counts as no time,
            // and "cooled" times its 20 s on the steady clock
            const dt = lastT ? G.clamp(t - lastT, 0, 250) / 1000 : 0, m = mono(); lastT = t;
            if (G.isNum(d.rpm) && d.rpm >= 300 && G.isNum(d.torque)) {
                const kw = d.torque * d.rpm / 9549;
                const hard = d.rpm > HARD_RPM || kw > HARD_KW;
                const gentle = d.rpm < GENTLE_RPM && kw < GENTLE_KW;
                if (hard) {
                    hardS += dt; cool = 0; doneAt = 0;
                    if (hardS > 8) needS = G.clamp(COOL_MIN + hardS * 3, COOL_MIN, COOL_MAX);
                } else if (needS > 0 && gentle) {
                    cool += dt;
                    if (cool >= needS && !doneAt) doneAt = m;
                } else if (!needS) {
                    hardS = Math.max(0, hardS - dt * 0.2);      // short bursts fade away
                }
                // "cooled" message stays for 20 s, then all clear
                if (doneAt && m - doneAt > 20000) { hardS = 0; needS = 0; cool = 0; doneAt = 0; }
                if (m - lastPow > 1000) { lastPow = m; power.push([t, d.rpm, Math.max(0, kw)]); while (power.length > 190) power.shift(); }
            }
            if (drives && !d.demo && ui.isVisible('MAIN')) drives.value('gearbox', gearbox.temp());
            if (m - lastHist > 5000 && (G.isNum(d.oil) || G.isNum(d.coolant))) {
                lastHist = m; hist.push([m, d.oil, d.coolant, d.rpm, d.speed, gearT(d)]);
                while (hist.length > 240) hist.shift();
            }
        }, () => { hist.length = 0; power.length = 0; hardS = 0; needS = 0; cool = 0; doneAt = 0; });

        const F = () => settings.get('tempUnit') === 'f';
        const T = (c) => (G.isNum(c) ? (F() ? c * 9 / 5 + 32 : c) : null);
        const tU = () => (F() ? '°F' : '°C');

        const limit = (oil) => limitFor(engine, settings, oil);

        /** deg C per minute over the last ~3 min (least squares) and the time it covers (ms). */
        function measured(idx) {
            const last = hist.length ? hist[hist.length - 1][0] : 0;
            const pts = hist.filter((h) => G.isNum(h[idx]) && last - h[0] < 180000);
            if (pts.length < 4) return { rate: null, span: 0 };
            const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[idx], 0) / n;
            let num = 0, den = 0;
            pts.forEach((p) => { num += (p[0] - mx) * (p[idx] - my); den += (p[0] - mx) * (p[0] - mx); });
            return { rate: den ? num / den * 60000 : null, span: pts[n - 1][0] - pts[0][0] };
        }

        /**
         * Warm-up estimate for 'oil' / 'coolant': { state, min, rate, est }.
         * state: ready | warming | off (engine not running) | stalled (not getting warmer).
         * The typical rate is blended into the measured one over the first 2 minutes (est = mostly typical).
         */
        function eta(key, temp, target, d) {
            if (!G.isNum(temp)) return { state: 'none' };
            if (temp >= Ready.HOT[key][0]) return { state: 'high' };
            if (temp >= target) return { state: 'ready' };
            if (!G.isNum(d.rpm) || !G.isNum(d.speed)) return { state: 'none' };
            if (d.rpm < 300) return { state: 'off' };
            const m = measured(HIST[key]);
            const typ = TYPICAL[key][G.isNum(d.speed) && d.speed > 10 ? 'drive' : 'idle'];
            const w = G.clamp(m.span / 120000, 0, 1);
            const rate = G.isNum(m.rate) ? w * m.rate + (1 - w) * typ : typ;
            if (w > 0.8 && rate < 0.15) return { state: 'stalled', rate };
            const min = (target - temp) / Math.max(0.15, rate);
            return { state: 'warming', min, rate, est: w < 0.5 };
        }

        /* ---------- drawing ---------- */
        // Stable three-row layout even while a source is missing.
        function gaugeSmall(cv, t, y, h, val, label, warm, thresholds) {
            const p = G.panel(cv, t, 24, y, 880, h, label), st = F() ? 18 : 10, v = T(val);
            const uw = cv.textWidth(' ' + tU(), 22);
            cv.text(G.isNum(v) ? String(Math.round(v)) : '--', 880 - uw, y + 48, 48, G.isNum(v) ? t.text : t.dim, { align: 'right', font: 'num' });
            cv.text(' ' + tU(), 880, y + 48, 22, t.dim, { align: 'right' });
            G.segBar(cv, t, 48, y + 66, 832, p.h - 66 - 44, {
                panel: false, smooth: false, value: v, min: T(0), max: T(150), step: st, scale: { every: st * 2.5, size: 20, labelY: 40, tick: 8 },
                zones: [{ from: T(thresholds[0]), to: T(thresholds[1]), color: 'warn' }, { from: T(thresholds[1]), to: T(160), color: 'crit' }],
                ramp: 'hot', limit: T(thresholds[0]), marks: [{ value: T(warm), color: GO }],
            });
        }

        /* The Cold starts tab: the three counts, the latest starts, Reset. */
        function renderCold(cv, t) {
            const st = cs.stats(), pct = (n) => (st.starts ? Math.round(n * 100 / st.starts) + ' %' : '');
            const since = new Date(st.since), two = (n) => (n < 10 ? '0' : '') + n;
            [['Engine starts', st.starts, '', t.text], ['With cold oil', st.cold, 'under ' + Math.round(T(COLD_C)) + tU() + '  ' + pct(st.cold), t.cold],
                ['Cold and revved', st.revved, 'выше расчётного порога  ' + pct(st.revved), t.warn]].forEach(([label, n, note, col], i) => {
                const x = 24 + i * 523;
                G.panel(cv, t, x, 44, 506, 180, null);
                cv.text(label, x + 24, 86, 22, t.dim, { font: 'bold', spacing: 0.3 });
                cv.text(String(n), x + 24, 172, 72, n ? col : t.dim, { font: 'num' });
                cv.text(note, x + 24, 206, 20, t.dim);
            });
            const lp = G.panel(cv, t, 24, 240, 1552, 272, 'Latest starts');
            const rows = st.last || [];
            if (!rows.length) cv.text('Counted from the next engine start', 48, 330, 24, t.dim);
            rows.slice(0, 4).forEach((r, i) => {
                const at = new Date(r.at), y = 316 + i * 44;
                cv.text(at.getDate() + '.' + two(at.getMonth() + 1) + '.  ' + at.getHours() + ':' + two(at.getMinutes()), 48, y, 24, t.text);
                cv.text('oil ' + Math.round(T(r.oil)) + tU(), 360, y, 24, r.cold ? t.cold : t.text, { font: 'bold' });
                cv.text(r.revved ? 'revved cold' : r.cold ? 'cold start' : '', 560, y, 24, r.revved ? t.warn : t.dim);
            });
            cv.text('since ' + since.getDate() + '.' + two(since.getMonth() + 1) + '.' + since.getFullYear(), 1552, 300, 22, t.dim, { align: 'right' });
            G.button(cv, t, 1336, 240 + lp.h - 70, 216, 50, 'Reset', () => { cs.reset(); return render(); }, { key: 'reset', confirm: true });
        }

        /** The same, on one line (three of them with the gearbox): label and target left, minutes / state right. */
        function etaLine(cv, t, y, label, e, target) {
            cv.text(label, 952, y, 22, t.dim, { font: 'bold', spacing: 0.3 });
            cv.text('цель ' + Math.round(T(target)) + tU(), 952, y + 26, 20, t.dim);
            let big, col = t.text, unit = '';
            if (e.state === 'high') { big = 'Высокая t°'; col = t.warn; }
            else if (e.state === 'ready') { big = 'Порог достигнут'; col = GO; }
            else if (e.state === 'off') { big = 'Двигатель выключен'; col = t.dim; }
            else if (e.state === 'stalled') { big = 'Нет нагрева'; col = t.warn; }
            else if (e.state === 'warming') { big = e.min > 60 ? '>60' : '~' + Math.max(1, Math.round(e.min)); unit = 'мин'; }
            else { big = '--'; col = t.dim; }
            const ux = unit ? 1552 - cv.textWidth(unit, 24) : 1552;
            cv.text(big, unit ? ux - 8 : 1552, y + 22, unit ? 44 : 32, col, { align: 'right', font: unit || big === '--' ? 'num' : 'bold', spacing: unit ? 0 : 0.3 });
            if (unit) cv.text(unit, 1552, y + 22, 24, t.dim, { align: 'right' });
        }

        function render() {
            const t = ctx.theme(), d = inputs.filter(car.data()), now = Date.now();
            const cv = ctx.canvas(W, H).clear(t.bg);
            if (drives && page === P.drives) {
                renderDrives(cv, t, d);
                G.frame(cv, t, TABS, P.drives, [(d.demo && !drives.drives().length) && { text: 'DEMO' }, drives.drives()[0] && drives.drives()[0].live && { text: 'Driving', color: GO }]);
                return ui.image('MAIN_GFX', cv);
            }
            if (cs && page === P.cold) {
                renderCold(cv, t);
                G.frame(cv, t, TABS, P.cold, [d.demo && { text: 'DEMO' }]);
                return ui.image('MAIN_GFX', cv);
            }
            if (page === P.ready) {
                renderReady(cv, t, d, now);
                G.frame(cv, t, TABS, P.ready, [d.demo && { text: 'DEMO' }]);
                return ui.image('MAIN_GFX', cv);
            }
            const warm = settings.get('warmOil'), warmC = settings.get('warmCoolant');
            const room = G.pageBottom(cv) - G.BOTTOM, half = Math.round(room / 2);
            const gb = gearT(d), warmG = settings.get('warmGearbox'), hasGb = G.isNum(gb);
            const source = hasGb ? gearbox.label() : 'нет данных';
            gaugeSmall(cv, t, G.TOP, 144 + half, d.oil, 'Oil', warm, Ready.HOT.oil);
            gaugeSmall(cv, t, G.TOP + 161 + half, 144, d.coolant, 'Coolant', warmC, Ready.HOT.coolant);
            gaugeSmall(cv, t, G.TOP + 322 + half, 145 - half, gb, 'АКПП · ' + source, warmG, Ready.HOT.gearbox);

            // ---- status panel
            const sp = G.panel(cv, t, 928, 44, 648, 468, null);
            const alert = Ready.alert({oil: d.oil, coolant: d.coolant, gearbox: gb});
            const lim = alert ? null : limit(d.oil);
            const gbCold = hasGb && gb < warmG;
            const ready = !alert && G.isNum(d.oil) && d.oil >= warm && G.isNum(d.coolant) && d.coolant >= warmC && hasGb && !gbCold;
            const cooling = !alert && settings.get('cooldown') && needS > 0 && G.isNum(d.rpm) && d.rpm >= 300 && G.isNum(d.torque);
            let st, col;
            if (alert) { st = alert.text; col = alert.critical ? t.crit : t.warn; }
            else if (!G.isNum(d.oil)) { st = 'Нет данных масла'; col = t.dim; }
            else if (cooling) { st = doneAt ? 'Расчётное время истекло' : 'Охлаждение · расчёт'; col = doneAt ? GO : t.warn; }
            else if (!hasGb || !G.isNum(d.coolant)) { st = !hasGb ? 'Нет свежих данных АКПП' : 'Нет свежих данных ОЖ'; col = t.dim; }
            else if (ready) { st = 'Температуры в диапазоне'; col = GO; }
            else if (d.oil >= warm && gbCold) { st = 'Прогрев АКПП'; col = t.warn; }
            else if (d.oil >= warm - 20) { st = 'Прогрев'; col = t.warn; }
            else { st = 'Холодный двигатель'; col = t.cold; }
            cv.roundRect(952, 70, 600, 60, 10, withAlpha(col, 0.22));

            cv.text(st, 1252, 114, st.length > 24 ? 25 : st.length > 14 ? 30 : 38, col, { align: 'center', font: 'bold', spacing: 0.3 });

            if (cooling) {
                // big countdown: gentle driving / idling cools the turbo and oil
                const left = Math.max(0, needS - cool);
                const gentleNow = d.rpm < GENTLE_RPM && d.torque * d.rpm / 9549 < GENTLE_KW;
                // the oil warm-up stays visible as one line
                const eo = eta('oil', d.oil, warm, d);
                const line = eo.state === 'ready' ? 'Масло прогрето' : eo.state === 'warming' ? 'Прогрев масла ~' + Math.max(1, Math.round(eo.min)) + ' мин'
                    : eo.state === 'off' ? 'Engine off - oil not warming' : eo.state === 'stalled' ? 'Масло не нагревается' : '';
                cv.text(line, 952, 170, 24, eo.state === 'ready' ? GO : t.dim, { font: 'bold' });
                cv.text('Осталось', 952, 210, 22, t.dim, { font: 'bold', spacing: 0.3 });
                const lw = cv.text(left > 0 ? String(Math.ceil(left)) : '0', 952, 289, 80, left > 0 ? t.text : GO, { font: 'num' });
                cv.text('с', 962 + lw, 289, 30, t.dim);
                // no temperature is read for it: it grows with the time above HARD_RPM / HARD_KW (issue #235)
                cv.text('по оборотам и мощности', 1552, 210, 20, t.dim, { align: 'right' });
                cv.text(left > 0 ? (gentleNow ? 'Малая нагрузка' : 'Пауза · нагрузка') : 'Завершено', 1552, 262, 24, left > 0 && !gentleNow ? t.warn : t.text, { align: 'right', font: 'bold' });
                const f = needS ? G.clamp(cool / needS, 0, 1) : 1;
                cv.roundRect(952, 303, 600, 12, 6, t.track);
                if (f > 0) cv.rampRect(952, 303, Math.max(12, 600 * f), 12, 6, [t.warn, GO], 952, 600);
            } else {
                etaLine(cv, t, 166, 'Масло · оценка', eta('oil', d.oil, warm, d), warm);
                etaLine(cv, t, 226, 'ОЖ · оценка', eta('coolant', d.coolant, warmC, d), warmC);
                etaLine(cv, t, 286, 'АКПП · оценка', eta('gearbox', gb, warmG, d), warmG);
            }

            // ---- safe rev limit (always) + trend
            const red = engine.redline(), fl = lim ? lim / red : 0;
            cv.text('Обороты · расчёт без поправки Stage 1', 952, 350, 22, t.dim, { font: 'bold', spacing: 0.3 });
            cv.text(lim ? lim + ' rpm' : '---- rpm', 1552, 352, 26, ready ? GO : t.text, { align: 'right', font: 'bold' });
            cv.roundRect(952, 358, 600, 6, 3, t.track);
            if (fl > 0) cv.roundRect(952, 358, 600 * fl, 6, 3, ready ? GO : col);

            // trend: last minutes (steady clock, see mono) + up to 5 min projected; nothing is drawn outside the graph
            // (it grows with the status panel where that goes on down to the screen's bottom)
            const gx = 952, gy = 398, gw = 600, gh = 90 + sp.h - 468, nowX = gx + gw - 90;
            const now0 = hist.length ? hist[hist.length - 1][0] : mono();
            const span = G.clamp(hist.length ? now0 - hist[0][0] : 0, 300000, 1200000);
            const ahead = 300000;                                  // projection: up to 5 min ahead
            const lo = 0, hi = 140;
            const X = (ts) => nowX - ((now0 - ts) / span) * (gw - 90), Y = (c) => gy + gh - (G.clamp(c, lo, hi) - lo) / (hi - lo) * gh;
            cv.fillRect(gx, gy - 20, 22, 4, t.oil || t.accent); cv.text('Oil', gx + 30, gy - 11, 20, t.dim, { font: 'bold' });
            cv.fillRect(gx + 100, gy - 20, 22, 4, t.cold); cv.text('ОЖ', gx + 130, gy - 11, 20, t.dim, { font: 'bold' });
            cv.fillRect(gx + 250, gy - 20, 22, 4, GEAR_C); cv.text('АКПП', gx + 280, gy - 11, 20, t.dim, { font: 'bold' });
            cv.text(engine.label(), gx + gw, gy - 11, 20, t.dim, { align: 'right', font: 'bold' });
            cv.fillRect(gx, Y(warm), gw, 1, withAlpha(GO, 0.5));
            cv.text(String(Math.round(T(warm))), gx + gw + 4, Y(warm) + 7, 20, GO);
            cv.fillRect(nowX, gy, 1, gh, withAlpha(t.tick, 0.5));       // "now"
            [[1, t.oil || t.accent, 'oil', warm, d.oil], [2, t.cold, 'coolant', warmC, d.coolant], [5, GEAR_C, 'gearbox', warmG, gb]].forEach(([i, c, key, target, cur]) => {
                // Break the line across missing samples instead of inventing a trend.
                const pts = [];
                hist.forEach(h => {
                    if (!G.isNum(h[i])) {
                        if (pts.length > 1) cv.polyline(pts.slice(), 3, c);
                        pts.length = 0;
                    } else if (X(h[0]) >= gx) pts.push([X(h[0]), Y(h[i])]);
                });
                if (pts.length > 1) cv.polyline(pts, 3, c);
                // projection to the target, dashed
                const e = eta(key, cur, target, d);
                if (e.state === 'warming' && pts.length) {
                    const x0 = nowX, y0 = Y(cur), mins = Math.min(e.min, ahead / 60000);
                    const x1 = x0 + (mins * 60000 / ahead) * 90, y1 = Y(cur + e.rate * mins);
                    for (let k = 0; k < 6; k++) {
                        const a = k / 6, b = (k + 0.5) / 6;
                        cv.line(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b, 2, withAlpha(c, 0.8));
                    }
                }
            });
            cv.fillRect(gx, gy + gh, gw, 1, withAlpha(t.tick, 0.5));
            G.frame(cv, t, cs ? TABS : ['Warm-up'], 0, [d.demo && { text: 'DEMO' }]);     // G20-style frame
            return ui.image('MAIN_GFX', cv);
        }

        /*
         * Home-screen widget, as eDrive's: the big one is a picture (the HMI crops a share of every edge and fades them:
         * startWidget.safe, and the setting widgetFit keeps everything further in), the small one shows the layout's text
         * lines and progress bar (it shows no picture at that size).
         */
        const WIDGET_FIT = { large: [0, 0, 0, 0], medium: [0.06, 0.04, 0.06, 0.02], small: [0.11, 0.09, 0.11, 0.05] };
        const wcan = {}, wtext = {};
        function widgetState(t, d, small) {
            const warm = settings.get('warmOil');
            const alert = Ready.alert({oil: d.oil, coolant: d.coolant, gearbox: gearT(d)});
            if (alert) return [small ? alert.ascii : alert.text, alert.critical ? t.crit : t.warn, true];
            if (!G.isNum(d.oil)) return [small ? 'No oil data' : 'Нет данных масла', t.dim];
            if (settings.get('cooldown') && needS > 0 && G.isNum(d.rpm) && d.rpm >= 300 && G.isNum(d.torque))
                return doneAt ? [small ? 'Timer ended' : 'Таймер истёк', t.dim] : [small ? 'Turbo timer' : 'Таймер турбины', t.warn];
            if (d.oil >= warm) return [small ? 'Oil warm' : 'Масло прогрето', GO];
            return d.oil >= warm - 20 ? [small ? 'Warming up' : 'Прогрев', t.warn] : [small ? 'Cold' : 'Холодный двигатель', t.cold];
        }
        function readyText(d, small) {
            const e = eta('oil', d.oil, settings.get('warmOil'), d);
            return e.state === 'warming' ? (small ? 'Oil ~' : '~') + Math.max(1, Math.round(e.min)) + ' min'
                : e.state === 'off' ? 'engine off' : e.state === 'stalled' ? 'not warming' : '';
        }
        function widgetCells(inst) {
            const t = ctx.theme(), d = inputs.filter(car.data()), on = !inst.big, st = widgetState(t, d, true), warm = settings.get('warmOil');
            const deg = (c) => (G.isNum(c) ? Math.round(T(c)) + tU() : '--');
            const cells = {
                Title: [on ? 'Warm-Up' : '', 'Text'],
                TextRecordings: [on ? st[0] + '  oil ' + deg(d.oil) : '', 'Text'],
                TextCam: [on && !st[2] ? readyText(d, true) : '', 'Text'],
                ProgressbarVisible: [on && !st[2] && G.isNum(d.oil), 'Bool'],
                Progress: [on && G.isNum(d.oil) ? Math.round(G.clamp((d.oil - 20) / Math.max(1, warm - 20), 0, 1) * 100) / 100 : 0, 'Float'],
                TimeElapsed: [on ? 'Coolant ' + deg(d.coolant) : '', 'Text'],
                TimeRemaining: [on && G.isNum(gearT(d)) ? 'Gearbox ' + deg(gearT(d)) : '', 'Text'],
            };
            const prev = wtext[inst.spawnId] || (wtext[inst.spawnId] = {});
            Object.keys(cells).forEach((k) => {
                const v = JSON.stringify(cells[k][0]);
                if (prev[k] === v) return;
                prev[k] = v;
                ctx.widget.set(inst.spawnId, k, cells[k][0], cells[k][1]);
            });
        }
        function renderWidget(inst) {
            if (inst) widgetCells(inst);
            const sw0 = ctx.spec.startWidget || {};
            const [w, h] = sw0.size || [384, 256], key = w + 'x' + h;
            const cv = (wcan[key] = wcan[key] || new ScaledCanvas(w, h, sw0.scale || 1)).clear([0, 0, 0, 0]);
            const t = ctx.theme(), d = inputs.filter(car.data()), warm = settings.get('warmOil'), st = widgetState(t, d);
            const safe = sw0.safe || [0.09, 0.1], sf = safe.length === 4 ? safe : [safe[0], safe[1], safe[0], safe[1]];
            const f = WIDGET_FIT[settings.get('widgetFit')] || WIDGET_FIT.large;
            const x0 = Math.round(w * (sf[0] + f[0])), x1 = w - Math.round(w * (sf[2] + f[2]));
            const y0 = Math.round(h * (sf[1] + f[1])), y1 = h - Math.round(h * (sf[3] + f[3])), iw = x1 - x0;
            // the layout (314 x 168 at full size), scaled into the room and centred
            const s = Math.min(1, iw / 314, (y1 - y0) / 168), top = y0 + Math.round((y1 - y0 - 168 * s) / 2);
            const Y = (v) => top + v * s, F = (v) => v * s;
            cv.text(st[0], x0, Y(18), F(st[0].length > 20 ? 14 : 18), st[1], { font: 'bold', spacing: F(0.3) });
            if (d.demo) cv.text('DEMO', x1, Y(18), F(13), t.warn, { font: 'bold', spacing: F(0.3), align: 'right' });
            // the oil, large, and how long until it is warm
            const ky = Y(88), ov = G.isNum(d.oil) ? String(Math.round(T(d.oil))) : '--';
            const vw = cv.text(ov, x0, ky, F(66), G.isNum(d.oil) ? (st[2] ? st[1] : d.oil >= warm ? GO : t.text) : t.dim, { font: 'num' });
            cv.text(tU() + ' Oil', x0 + F(8) + vw, ky, F(20), t.dim, { font: 'bold' });
            cv.text(st[2] ? '' : readyText(d), x1, ky, F(20), t.text, { font: 'bold', align: 'right' });
            // a bar from 20 deg C to warm, the warm mark at its end
            const by = ky + F(14), bh = F(10);
            cv.roundRect(x0, by, iw, bh, bh / 2, t.track);
            if (G.isNum(d.oil)) cv.roundRect(x0, by, Math.max(bh, iw * G.clamp((d.oil - 20) / Math.max(1, warm - 20), 0, 1)), bh, bh / 2, !st[2] && d.oil >= warm ? GO : st[1]);
            // bottom row: coolant, gearbox oil (where the car has it), safe rev limit
            const yb = Y(168 - 26), gb = gearT(d), lim = st[2] ? null : limit(d.oil);
            const colm = (x, label, v, c, align) => {
                cv.text(label, x, yb, F(13), t.dim, { font: 'bold', spacing: F(0.3), align });
                cv.text(v, x, yb + F(24), F(21), c, { font: 'bold', align });
            };
            colm(x0, 'Coolant', G.isNum(d.coolant) ? Math.round(T(d.coolant)) + tU() : '--', G.isNum(d.coolant) ? t.text : t.dim);
            if (G.isNum(gb)) colm((x0 + x1) / 2, 'Gearbox', Math.round(T(gb)) + tU(), gb >= Ready.HOT.gearbox[1] ? t.crit : gb >= Ready.HOT.gearbox[0] ? t.warn : t.text, 'center');
            colm(x1, 'Расчёт', lim ? lim + ' rpm' : '--', t.text, 'right');
            return cv.canvas;
        }
        if (ctx.widget) {
            ctx.widget.loop(4, renderWidget);
            ctx.widget.onChange((why) => { if (why === 'resized' || why === 'placed' || why === 'shown' || why === 'ready') Object.keys(wtext).forEach((k) => delete wtext[k]); });
        }

        if (cs && ctx.onTab) ctx.onTab((i) => { page = i; return render(); });

        /* ---------- Drives (drives.js) ---------- */
        const demoDrives = makeDemo();
        // the car's own drives, as trips; in the demo (no car, nothing recorded yet) a made-up set, never saved
        function tripList(d) {
            const real = drives ? drives.drives() : [];
            if (!real.length && d.demo) return demoDrives.trips;
            return real.map((r) => Drives.trip(r, drives.trace(r.at)));
        }
        const markList = (d) => (drives && drives.drives().length || !d.demo ? (drives ? drives.marks() : []) : demoDrives.marks);
        function renderDrives(cv, t, d) {
            const list = tripList(d), mk = markList(d);
            if (sel >= list.length) sel = Math.max(0, list.length - 1);
            if (armed && Date.now() - armed > CONFIRM_MS) armed = 0;
            Drives.draw(cv, t, { view: dview, list, sel, compareWith: settings.get('compareWith'), kind: settings.get('compareKind') || 'all',
                marks: mk, markSel: mk.length ? mk.length - 1 - Math.min(markSel, mk.length - 1) : null, armed: !!armed, now: Date.now(),
                T, tU, csv: settings.get('driveCsv'), own: cv.own, onView: (i) => { dview = i; return render(); } });
            if (cv.own) drivesButtons(cv, t);
            if (drives && dview === 1 && drives.drives().length) {
                G.button(cv, t, 1336, 438, 216, 50, 'Reset', () => { drives.reset(); return render(); }, { key: 'resetDrives', confirm: true });
            }
        }
        // Previous / Next: a drive, or on Before / After a mark (newest first); Drives view cycles the four views
        const prevDrive = () => {
            page = P.drives;
            if (dview === 3) markSel = Math.min(Math.max(0, markList(car.data()).length - 1), markSel + 1);
            else sel = Math.max(0, sel - 1);
            return render();
        };
        const nextDrive = () => {
            page = P.drives;
            if (dview === 3) markSel = Math.max(0, markSel - 1);
            else sel = Math.min(Math.max(0, tripList(car.data()).length - 1), sel + 1);
            return render();
        };
        // Mark a change, pressed twice: noted now with the odometer, for Before / After
        const markChange = () => {
            page = P.drives; dview = 3;
            if (!armed || Date.now() - armed > CONFIRM_MS) { armed = Date.now(); return render(); }
            armed = 0;
            const label = settings.get('markLabel') || 'Other', d = inputs.filter(car.data());
            if (!drives.drives().length && d.demo) demoDrives.marks.push({ at: Date.now(), label, odo: null });
            else { drives.mark(label, bgd.v ? bgd.v.odo : null); ctx.log.info('warm-up: marked ' + label); }
            markSel = 0;
            return render();
        };
        ui.onClick('BTN_PREV_DRIVE', prevDrive);       // (not BTN_PREV: the kit leaves that page-turning id off its own bar)
        ui.onClick('BTN_NEXT', nextDrive);
        ui.onClick('BTN_VIEW', () => { page = P.drives; dview = (dview + 1) % Drives.VIEWS.length; return render(); });
        ui.onClick('BTN_MARK', markChange);
        // where the kit runs the screen they are on the Drives page (drivesButtons), its views its tabs
        if (ctx.hideButton) ['BTN_PREV_DRIVE', 'BTN_NEXT', 'BTN_VIEW', 'BTN_MARK'].forEach((id) => ctx.hideButton(id));
        function drivesButtons(cv, t) {
            const h = 42, bw = (l) => Math.max(h * 2.4, cv.textWidth(l, h * 0.36, { font: 'bold', spacing: 0.3 }) + h * 0.9);
            let x = 1552;
            [{ label: armed ? 'Press again to mark' : 'Mark a change', run: markChange, key: 'dmark' },
                { label: 'Next', run: nextDrive, key: 'dnext' }, { label: 'Previous', run: prevDrive, key: 'dprev' }]
                .forEach((b) => { const w = bw(b.label); x -= w; G.button(cv, t, x, 52, w, h, b.label, b.run, b); x -= 12; });
        }

        /* ---------- Ready? (ready.js) ---------- */
        function renderReady(cv, t, d, now) {
            const set = { warmOil: settings.get('warmOil'), warmCoolant: settings.get('warmCoolant'), warmGearbox: settings.get('warmGearbox') };
            const x = aux.snapshot();
            const s = d.demo ? { oil: d.oil, coolant: d.coolant, gearbox: gearT(d), soc12: 66, range: 412, fuel: 38, tyres: { lowest: 0.96, count: 4, which: 'rear left' } }
                : { oil: d.oil, coolant: d.coolant, gearbox: gearT(d), soc12: x.soc12, range: x.range, fuel: x.fuel, tyres: x.tyres };
            const list = Ready.checks(s, set);
            // ready in: the slowest of the cold ones, each from this page's own warm-up estimate
            const keys = { oil: [d.oil, set.warmOil], coolant: [d.coolant, set.warmCoolant], gearbox: [s.gearbox, set.warmGearbox] };
            const etas = list.filter((c) => c.temp && c.state === 'cold').map((c) => eta(c.key, keys[c.key][0], keys[c.key][1], d)).filter((e) => e.state === 'warming').map((e) => e.min);
            const cooling = settings.get('cooldown') && needS > 0 && G.isNum(d.rpm) && d.rpm >= 300 && G.isNum(d.torque);
            Ready.draw(cv, t, { list, verdict: Ready.verdict(list), eta: etas.length ? Math.max.apply(null, etas) : null,
                outside: d.demo ? 4 : x.outside, now, T, tU, power,
                cool: cooling ? { left: Math.max(0, needS - cool), need: needS, done: cool } : null });
        }
        // Throttle only the passive dashboard. Navigation, taps and sensor sampling stay independent.
        function invalidateWarm() { lastWarm = null; }
        if (ctx.onLayout) ctx.onLayout(invalidateWarm);
        ctx.loop('MAIN', 4, () => {
            const now = mono();
            if (page === P.warm && lastWarm !== null && now >= lastWarm && now - lastWarm < 100) return;
            lastWarm = page === P.warm ? now : null;
            return render();
        });
        // ctx.loop starts at the first MAIN visibility event on a background boot.
        if (ui.isVisible('MAIN')) render().then(() => ctx.log.info('first frame done')).catch((e) => ctx.log.warn('first render: ' + e));
    },
});

/* Demo drives (no car, nothing recorded yet): twenty made-up drives and two marks, never saved. After the Service
   mark the oil runs cooler (better) and the most power is a little up (shown as changed only); after the Tyres mark
   the car corners harder. */
function makeDemo() {
    const out = [], H = 3600000, now = Date.now();
    const base = new Date(now); base.setHours(18, 10, 0, 0);
    if (base.getTime() > now - H) base.setTime(base.getTime() - 24 * H);     // the newest drive is always in the past
    const kms = [23.4, 8.1, 41.7, 12.9, 6.3, 87.2, 15.5, 9.8, 33.1, 18.6, 5.2, 27.0, 21.3, 11.4, 36.8, 14.2, 25.5, 9.1, 19.7, 30.4];
    kms.forEach((km, i) => {
        const fast = km > 30, vAvg = fast ? 74 + (i % 3) * 6 : 38 + (i % 4) * 5, secs = Math.round(km / vAvg * 3600 * 1.12);
        const start = base.getTime() - i * 19 * H - (i % 3) * 2 * H, n = Math.max(3, Math.round(secs / 10)), trace = [];
        for (let k = 0; k < n; k++) {
            const p = k / n, s = Math.min(1, p * 8, (1 - p) * 8);
            trace.push(Math.max(0, Math.round(s * (vAvg * 1.1 + (fast ? 28 : 14) * Math.sin(k / 7 + i) + 6 * Math.sin(k / 2.3)))));
        }
        const serviced = i <= 7, newTyres = i <= 15;
        out.push({ start, end: start + secs * 1000, km, secs, moving: Math.round(secs * 0.88), vAvg, vMax: Math.max.apply(null, trace), summed: true,
            gFwd: 0.28 + (i % 4) * 0.02, gBrake: 0.5 + (i % 5) * 0.03, gSide: (newTyres ? 0.68 : 0.33) + (i % 3) * 0.02, brakes: (i * 7) % 3,
            kwMax: Math.round((150 + ((i * 7) % 9) - 4) * (serviced ? 1.07 : 1)), oilMin: 18 + (i % 6), oilMax: (serviced ? 100 : 104) + (i % 3) - 1,
            coolMin: 20 + (i % 6), coolMax: 91 + (i % 2), gbMin: 14 + (i % 5), gbMax: 78 + (i % 4), warm: 400 + (i * 13) % 50, trace });
    });
    const between = (a, b) => Math.round((out[a].start + out[b].end) / 2);
    return { trips: out, marks: [{ at: between(15, 16), label: 'Tyres', odo: 49280 }, { at: between(7, 8), label: 'Service', odo: 49470 }] };
}
