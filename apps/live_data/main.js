'use strict';
/**
 * Live Data - live values from the car and its control units, and nothing but reading.
 *
 * Pages (header tabs):
 *   Gauges   fixed G32 dashboard, then screens of your own (screens.js): dials, bars and big numbers,
 *            each showing one value. A gauge tapped or pressed opens a sheet (picker.js): a group (car
 *            signals, the trip computer, the engine unit), then its value; the layout and the screen's
 *            removal there too. A new install starts with two (screens.js DEFAULTS), up to 6; the next
 *            one starts on the page after the last. data/screens.json. The one Settings names is the
 *            home-screen widget.
 *   Trips    BMW STARTOFDRIVING, last 30 confirmed periods and the original archive
 *            (bmw-trips.json). Only BMW periods enter Totals. Local gauges still use trips.json.
 *   Signals  what the car sends the head unit on its own over SOME/IP (signals.js: rpm, torque, tank,
 *            range, board computer, speed, gear, accelerations, tyres ...): no request to any unit, as fast
 *            as the car sends them. Subscribed while shown (and in the background for the trip computer).
 *   Engine   the engine unit's values worth a look, in groups (useful.js: temperatures, oil, fuel, boost,
 *            ignition, VANOS, mixture and wear), each from the first identifier the car answers; then its
 *            Energy pages: 12 V battery and charging, and (when found) the 48 V battery and DC/DC converter.
 *   Units    "Scan units" asks all control units at once for their SGBD index (UDS 22 F1 50), which names
 *            each unit's type; a unit's page has its standard identification (std.js), the engine unit's
 *            the OBD-II data it supports, and every identifier its catalog lists except the curated
 *            battery/converter values reserved for Energy. "Read all" keeps what answered in data/scan-<address>.json.
 *   Hunter   (Settings > Advanced settings > "Signal Hunter tab (developer)" only, hunter_tab.js): which value
 *            moves when you do something in the car: Mark before, do it, What changed lists every value the car sent
 *            differently since; Live, Found (your labels), Playback (a saved window step by step), How it works.
 *            Listens read only to every status field the apps here declare (hunter_fields.js), nothing is sent,
 *            and only while this screen is shown on a Hunter page (never in the background, never for the widget).
 *   Widget   the home-screen widget (app.json startWidget): the big one a picture of that screen's gauges,
 *            redrawn up to "Widget redraws" a second, as far from the edges as "Widget picture" says (the
 *            HMI enlarges it, crops and fades its edges); the small one its values as text lines.
 *
 * Catalogs: the decoding of a unit type's identifiers (kit/sgbd.js format). builtin/ (in git) holds the
 * engine unit's that the Engine page uses and the SGBD index; a full one made with
 * kit/tools/sgbd_catalog.py (catalog/, not in git: BMW's tables) adds every identifier of its type.
 *
 * Where the kit runs the screen (mgu-render, full-screen layout) lists scroll, a finger or the controller
 * moves them, and the sheets are drawn over the page; elsewhere lists are paged and "Browse" gives the knob
 * the same jobs. Settings > "Show sources and unverified values" adds what a developer wants to see: the
 * identifier or signal each value comes from, signals whose scaling isn't known yet (raw numbers) and the
 * replies the units refused.
 *
 * Read-only by construction: the link (kit/readonly-diag.js) refuses every service but 22 and OBD
 * 01 / 09, one request at a time (at least 25 ms apart, the same whether the car moves or not), and this app
 * sends nothing while neither its screen nor its widget is shown (for the widget: only its values, more
 * slowly) - with a shared fuel read while recording trips on the identified B57.
 * Values on screen from one unit go up to 8 in one request
 * (22 <DID> <DID> ...) once a request of its own showed how long each one's reply is.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { ScaledCanvas, withAlpha } = require('./kit/canvas');
const { Recorder, play } = require('./kit/record');
const { fitText } = require('./kit/text-layout');
const { ReadOnlyDiag, MAX_DIDS } = require('./kit/readonly-diag');
const { hex, NRC } = require('./kit/diag');
const { watchCondition } = require('./kit/condition');
const { decode, format, split, SIZE } = require('./kit/sgbd');
const { ECU } = require('./kit/ecus');
const pack = require('./kit/pack');
const STD = require('./std');
const USEFUL = require('./useful');
const UNITS = require('./units');
const SIG = require('./signals');
const SCR = require('./screens');
const DASH = require('./dashboard');
const K = require('./cockpit');
const VIEWS = require('./cockpit-views');
const cockpitRender = require('./cockpit-render');
try { require('./cockpit-assets').prewarm(); } catch (e) {}
const DashDiag = require('./dash-diag');
const TRIPS = require('./trips');
const BOARD = require('./board-trip');
const INJECTION = require('./injection');
const HISTORY = require('./trip-history');
const drawHistory = require('./trip-table');
const DEMO = require('./demo');
const G32 = require('./g32');
const B57 = require('./b57');
const PICK = require('./picker');
const PAGES = require('./pages');
const { t: translate, plural } = require('./kit/i18n');
const Sim = require('./kit/sim');
const TwinDme = require('./kit/twin_dme');
const HunterTab = require('./hunter_tab');

const W = 1600, H = 520, COLS = 3, CARDS = 9, ROWS = PAGES.ROWS, ROW_H = PAGES.ROW_H;
const GO = '#2fd27a';
const IDLE_MS = 30000;            // browsing: back to the buttons after this long untouched
// a full catalog made here first (catalog/), else the built-in one (builtin/); file by file
const LOCAL = pack.open(path.join(__dirname, 'catalog')), BUILTIN = pack.open(path.join(__dirname, 'builtin'));
const CAT = {
    has: (rel) => LOCAL.has(rel) || BUILTIN.has(rel),
    json: (rel) => (LOCAL.has(rel) ? LOCAL : BUILTIN).json(rel),
    get: (rel, key) => (LOCAL.has(rel) ? LOCAL : BUILTIN).get(rel, key),
};
const INDEX = CAT.json('sgbd_index.json');
const ABSENT = [0x11, 0x12, 0x31];   // NRCs that mean "this unit has no such value"

// Keep Russian labels and status messages supported by the ID7 font.
const ascii = (s) => String(s).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/µ/g, 'u').replace(/[^\x20-\x7eА-Яа-яЁё°²³±·—…₽]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return dflt; } };
const hexs = (b) => Array.prototype.map.call(b, (x) => hex(x)).join(' ');
const need = (e) => e.f.reduce((m, f) => Math.max(m, f.at + (f.len || SIZE[f.t] || 1)), 0);
/** a value in the unit a Useful entry asks for: { n, u } (unit unchanged when there's no conversion) */
function convert(n, from, to) {
    if (!to || !from || from === to) return { n, u: to || from };
    const k = USEFUL.CONVERT[from] && USEFUL.CONVERT[from][to];
    return k ? { n: n * k, u: to } : { n, u: from };
}

/** a catalog by SGBD name: { sgbd, dids, meta, builtin } or null */
const catalogs = {};
function catalog(sgbd) {
    if (!sgbd) return null;
    if (catalogs[sgbd] !== undefined) return catalogs[sgbd];
    let c = null;
    if (CAT.has(sgbd + '.json')) {
        const dids = CAT.json(sgbd + '.json'), meta = CAT.json(sgbd + '.meta.json');
        if (meta && meta.order) c = { sgbd, dids, meta, builtin: !!meta.builtin };
    }
    catalogs[sgbd] = c;
    return c;
}

mgu.run({
    // The kit verifies the installed local, login-free package and exact SDK
    // before opting out of analytics. Other packages keep SDK initialization.
    localStatusOnly: true,
    // Let the kit classify the exact local SDK notice after appStatus succeeds.
    localSdkNotices: true,
    deferHiddenRhmi: true,
    background: INJECTION.background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const injection = INJECTION.open(ctx);
        const link = new ReadOnlyDiag(ctx.signals, log);
        const dashDiag = DashDiag.create();
        const cadence = G32.cadence();
        link.init().catch((e) => log.warn('diagnostic link: ' + e));
        const useDemo = () => G32.demoEnabled(settings.get('demo'));
        const details = () => !!settings.get('details');
        // values are read and kept in the car's units (°C, bar, Nm, kW, km, l ...) and shown in the ones Settings names
        // (units.js); AFR from lambda by the fuel: a diesel's engine unit is a DDE
        const U = UNITS.units((k) => settings.get(k), () => !useDemo());
        const shownUnit = (u) => U.unit(u);
        /** a value { n, u } in the shown unit, d its decimals there (d: the item's, in the car's unit); it: its entry (lambda) */
        const inUnits = (v, it, d) => (v && typeof v.n === 'number' && !v.raw && !v.bad ? U.shown(Object.assign({}, v, { d: v.d != null ? v.d : d }), it) : v);
        const formatShown = (x, f) => {
            if (!x || x.why || typeof x.value !== 'number' || !f) return format(x, f);
            const v = U.shown({ n: x.value, u: f.u });
            return v.u === f.u ? format(x, f) : format(Object.assign({}, x, { value: v.n, text: undefined }), Object.assign({}, f, { u: v.u }));
        };
        /** a number with its unit as text, in the shown unit: 12.3 km -> "7.6 mi" */
        const unitText = (n, u, d) => { const v = U.shown({ n, u, d }); return v.n.toFixed(v.d) + (v.u ? ' ' + v.u : ''); };

        /* ---------- state ---------- */
        const UNITS_FILE = path.join(ctx.dataDir, 'units.json');
        const scanFile = (u) => path.join(ctx.dataDir, 'scan-' + hex(u.addr) + '.json');
        let units = [];               // [{ addr, index, variant, sgbd, closest, res: { key: result }, ver }]
        let demoUnits = false, phase = 'idle', msg = '', busy = false, version = 0, layoutVer = 0, readCount = 0, refusedCount = 0;
        let sweep = null;             // Read all: { u, rows, i, at }
        const changed = () => { version++; if (loop) loop.kick(); };
        // the car signals' page, as a "unit" for the lists
        const SIGU = { sig: true, addr: 'sig', ver: 0, view: null };
        const relayout = () => { layoutVer++; units.forEach((u) => { u.view = null; u.eview = null; }); if (soloDme) soloDme.eview = null; if (soloSlave) soloSlave.view = null; SIGU.view = null; changed(); };

        function makeUnit(addr, index, demo) {
            const variant = index ? INDEX[hex(addr) + ' ' + index] || null : null;
            const sgbd = addr === 0x12 ? G32.engineCatalog(index, variant, demo, catalog)
                : addr !== 0x13 && variant && catalog(variant) ? variant : null;
            // Read-all files remain historical. Relearn the supported PIDs on each scan.
            return { addr, index, variant, sgbd, demo, res: {}, ver: 0, rows: null, energyRows: null, view: null, obd: null };
        }
        const G32_ECU_RU = {
            0x12: 'Двигатель B57D30',
            0x18: 'АКПП ZF 8HP',
            0x29: 'Стабилизация и xDrive',
            0x40: 'Кузов и освещение',
            0x60: 'Приборная панель',
            0x78: '4-зонный климат',
            0x30: 'Усилитель руля',
            0x19: 'Раздаточная коробка',
            0x2B: 'Задняя ось 2VH',
            0x01: 'Подушки безопасности',
            0x06: 'Камеры кругового обзора',
            0x0D: 'Электропривод крышки багажника',
            0x10: 'Шлюз BDC',
            0x1D: 'Топливный модуль',
            0x20: 'Боковой радар',
            0x21: 'Передний радар',
            0x23: 'Датчики ассистентов',
            0x28: 'Боковой радар',
            0x2A: 'Боковой радар',
            0x2C: 'Парковочные датчики',
            0x37: 'Аудиосистема',
            0x39: 'Усилитель тормозов',
            0x43: 'Фара левая',
            0x44: 'Фара правая',
            0x45: 'Камера водителя',
            0x56: 'Потолочный модуль',
            0x5D: 'Камера KAFAS',
            0x5E: 'Селектор АКПП',
            0x61: 'Телематика ATM',
            0x63: 'Головное устройство MGU',
            0x64: 'Парктроник PDC',
            0x67: 'Контроллер iDrive',
            0x6D: 'Сиденье водителя',
            0x6E: 'Сиденье пассажира',
            0x76: 'Пневмоподвеска / VDP'
        };
        const ECU_ORDER = [0x12, 0x18, 0x29, 0x40, 0x60, 0x78, 0x30, 0x38, 0x19, 0x2B, 0x76, 0x5D, 0x63, 0x5E, 0x67, 0x01, 0x43, 0x44];
        function orderedUnits() {
            const rank = (u) => {
                const i = ECU_ORDER.indexOf(u.addr);
                return i >= 0 ? i : 100 + u.addr;
            };
            return units.slice().sort((a, b) => rank(a) - rank(b) || a.addr - b.addr);
        }
        function unitTitleRu(u) {
            if (u.addr === 0x12 && !u.demo) return B57.matches(u) ? 'Двигатель B57D30' : 'Двигатель · DDE';
            return G32_ECU_RU[u.addr] || unitName(u);
        }
        const unitName = (u) => u.addr === 0x12 && !u.demo ? 'DDE · 12 · ' + (u.index || '?')
            : u.variant || ECU[u.addr] || 'ECU 0x' + hex(u.addr);
        // the engine unit (0x12) is there on every car this is for: its values are read with or without a scan
        let soloDme = null, soloSlave = null;       // the engine unit without a scan; a twin-unit engine's second one
        let paused = false, fuelEpoch = 0, identifyAt = null;
        function engineUnit() {
            const u = units.find((x) => x.addr === 0x12);
            if (u) return u;
            const demo = useDemo();
            if (!soloDme || !!soloDme.demo !== demo) { soloDme = makeUnit(0x12, null, demo); layoutVer++; }
            return soloDme;
        }
        /*
         * A V8 with two engine units (kit/twin_dme.js): the master's SGBD index says so (asked once, the answer
         * kept), or a scan found a V8's second unit (0x13, with a V8's index). Its bank's
         * values then come from the second unit:
         * on the Engine page under "Bank 2", and for gauges. Never on demo data (the demo car is a B58).
         */
        const twin = new TwinDme(link, { dataDir: ctx.dataDir, log });
        let twinSeen = null;
        const isTwin = () => twin.twin === true || units.some((u) => u.addr === 0x13 && !u.demo && TwinDme.isTwinIndex(u.index));
        /** the twin state (or its cylinders per bank) changed: the Useful lists (what each unit lists) and the pages again */
        function twinCheck() {
            const now = isTwin() + ':' + twin.perBank;
            if (now === twinSeen) return;
            twinSeen = now;
            units.concat(soloDme ? [soloDme] : [], soloSlave ? [soloSlave] : []).forEach((u) => { u.useful = undefined; });
            relayout();
        }
        /*
         * The engine's cylinder count, from the engine unit's own list of its misfire monitors (OBD monitor ids A2 ..
         * = cylinders 1 ..; asked as UDS 22 F6 A0, as M Vitals' kit/dids.js supported() does: the read-only link has
         * no service 06). Its reply 62 F6 A0 b1 b2 b3 b4 is a bit map of A1 .. C0, b1's top bit A1. B38, B48 and B58
         * share one SGBD, and a B48 answers the cylinder 5 and 6 identifiers too: with one engine unit, the cylinders
         * past this count are left out of the Useful lists. Asked once a start (at most CYL_TRIES times, CYL_RETRY_MS
         * apart, while it doesn't answer or refuses; a short or empty list ends it); 0 = not known, all listed as before.
         */
        const CYL_TRIES = 3, CYL_RETRY_MS = 30000;
        let cylinders = 0, cylTries = 0, cylT = 0, cylPending = false;
        function cylCheck() {
            if (cylinders || cylPending || cylTries >= CYL_TRIES || Date.now() - cylT < CYL_RETRY_MS || useDemo() || !link.available) return;
            cylPending = true; cylTries++; cylT = Date.now();
            const ok = (x) => (x[0] === 0x62 && x[1] === 0xF6 && x[2] === 0xA0) || (x[0] === 0x7F && x[1] === 0x22);
            link.physical(0x12, 0x22, [0xF6, 0xA0], 1500, ok).then((x) => {
                cylPending = false;
                // no answer or a refusal (which may be another read's: it doesn't name the identifier): asked again
                if (!x || x[0] !== 0x62) return;
                if (x.length < 7) { cylTries = CYL_TRIES; return; }
                const has = (mid) => (x[3 + ((mid - 0xA1) >> 3)] & (0x80 >> ((mid - 0xA1) & 7))) !== 0;
                let n = 0;
                while (n < 12 && has(0xA2 + n)) n++;
                if (!n) { cylTries = CYL_TRIES; return; }
                cylinders = n;
                log.info('engine: ' + n + ' cylinders (engine unit list)');
                units.concat(soloDme ? [soloDme] : []).forEach((u) => { if (u.addr === 0x12) u.useful = undefined; });
                relayout();
            }, () => { cylPending = false; });
        }
        const wokenT = {};
        let wasRunning = false, carState;
        // the car's own state (both copies): the ignition on (diagnosis, standing: 7 and up) counts as on below
        watchCondition(ctx.signals, log, (n) => {
            carState = n;
            if (n != null && ![7,8,10].includes(n)) resetFuel();
        });
        setInterval(() => {
            try {
                if (!useDemo() && link.available) twin.detect().then(twinCheck, () => {});
                twinCheck();
                cylCheck();
                // a unit given up on after misses in a row (asleep while the ignition came on, or before the engine
                // started): asked again at once when the engine starts or the ignition comes on, then every 30 s while
                // it runs or the ignition is on (diagnosis, standing). Never with both off: requests to a car that is
                // going to sleep could keep it awake (a parked car's sleep errors in the body module). Waking only lets
                // it be asked: the reads themselves still happen only while a page, the widget or the trip computer
                // wants them (#293: the engine unit stayed "not answering" with the engine running, until a scan)
                const running = engineOn() || carState >= 7, started = running && !wasRunning;
                wasRunning = running;
                if (started && !tripsOn()) driveReset('the car was switched on');
                if (running) units.concat([soloDme, soloSlave]).forEach((u) => {
                    if (!u || u.demo || !u.silent || (!started && Date.now() - (wokenT[u.addr] || 0) < 30000)) return;
                    if (started || !wokenT[u.addr]) log.info('unit ' + hex(u.addr) + ': asked again ' + (started ? '(the engine started or the ignition came on)' : '(then every 30 s while it doesn\'t answer)'));
                    wokenT[u.addr] = Date.now(); u.silent = false; link.wake(u.addr);
                    changed();
                });
            } catch (e) { log.warn('engine units: ' + e); }
        }, 5000);
        /** the second engine unit (0x13) of a twin-unit engine, scanned or not; null on any other car and on demo data */
        function slaveUnit() {
            if (!isTwin() || useDemo()) return null;
            const u = units.find((x) => x.addr === 0x13);
            if (u) return u.demo ? null : u;
            if (!soloSlave) { soloSlave = makeUnit(0x13, null, false); layoutVer++; }
            return soloSlave;
        }
        /*
         * A Useful entry's name as shown: on a twin-unit engine the values each unit has for its own bank (those in
         * USEFUL.BANK2 but its cylinders') are "Bank 1: ..." on the master and "Bank 2: ..." on the second unit.
         */
        const PER_BANK = USEFUL.BANK2(4).reduce((m, g) => { g.items.forEach((i) => { if (!/, cylinder \d+$/.test(i.name)) m[i.name] = 1; }); return m; }, {});
        const bankName = (u, item) => (!u || !PER_BANK[item.name] || !isTwin() ? item.name
            : u.addr === 0x13 ? 'Bank 2: ' + item.name : u.addr === 0x12 ? 'Bank 1: ' + item.name : item.name);
        const unitAt = (addr) => (addr === 0x12 ? engineUnit() : addr === 0x13 ? slaveUnit() || units.find((y) => y.addr === addr) || null
            : units.find((y) => y.addr === addr) || null);

        /* ---------- values of a unit ---------- */
        // rows: one per value; key = what is asked ('F190', 'OBD 0C', '4A36'), field = which value of its reply
        function rowsOf(u, energy = false) {
            if (energy && u.energyRows) return u.energyRows;
            if (!energy && u.rows) return u.rows;
            const rows = [];
            const add = (key, e, kind) => e.f.forEach((f, i) => rows.push({ key, e, field: i, kind }));
            Object.keys(STD.IDENT).forEach((k) => add(k, STD.IDENT[k], 'std'));
            if (u.addr === 0x12) {
                Object.keys(STD.OBD).forEach((k) => add(k, STD.OBD[k], 'obd'));
                Object.keys(STD.INFO).forEach((k) => add(k, STD.INFO[k], 'std'));
            }
            const c = catalog(u.sgbd);
            if (c && (energy || !c.builtin || !USEFUL.bySgbd[u.sgbd])) { // curated battery catalogs are reserved for Energy
                c.meta.order.forEach((did) => {
                    const e = c.dids[did];
                    if (e.sid === undefined) { e.sid = 0x22; e.id = parseInt(did, 16); }
                    if (e.sid === 0x22 && (e.id >> 8) === 0xF1 && STD.IDENT[did]) return;     // already there
                    add(did, e, 'sgbd');
                });
            }
            if (energy) u.energyRows = rows; else u.rows = rows;
            return rows;
        }
        const enumsOf = (u, row) => (row.kind === 'sgbd' ? catalog(u.sgbd).meta.enums : STD.ENUMS);
        // what a result means for the lists: ok / absent (unit has no such value) / refused / silent / unread
        const state = (r) => (!r ? 'unread' : r.ok ? 'ok' : r.nrc !== undefined ? (ABSENT.indexOf(r.nrc) >= 0 ? 'absent' : 'refused') : 'silent');
        const obdSupported = (u, row) => row.kind !== 'obd' || (u.obd && u.obd.indexOf(row.e.id) >= 0);

        function nameOf(u, row) {
            const f = row.e.f[row.field];
            if (row.kind !== 'sgbd') return f.d || row.e.d;
            const de = f.d || row.e.d, multi = row.e.f.length > 1 && !f.d;
            let s = CAT.get(u.sgbd + '.en.json', de) || de;
            if (!s || s === '-') s = f.n && f.n !== '-' ? f.n : row.e.a;
            return ascii(s) + (multi ? ' (' + (row.field + 1) + ')' : '');
        }
        const sourceOf = (row) => (row.kind === 'sgbd' ? row.key + (row.e.f.length > 1 ? '.' + (row.field + 1) : '') : row.key);

        /* ---------- Useful (useful.js): the values worth a look, in groups ---------- */
        // each entry's candidates resolved to rows of this unit; one the unit type doesn't list is left out
        function usefulOf(u) {
            if (!u.demo && (u.addr === 0x12 || u.addr === 0x13)) return null;
            if (u.useful !== undefined) return u.useful;
            // items marked only: 'twin' / 'single' (useful.js) by the engine's units; the second unit: its bank's list
            const two = isTwin();
            const groups = u.addr === 0x13 ? (two ? USEFUL.BANK2(twin.perBank) : null) : USEFUL[u.addr] || USEFUL.bySgbd[u.sgbd];
            if (!groups) return (u.useful = null);
            // and the engine unit's cylinders past the engine's own count (one engine unit, the count known: cylCheck())
            const fits = (item) => (!item.only || (item.only === 'twin') === two)
                && !(u.addr === 0x12 && !two && cylinders && item.cyl > cylinders && !u.demo);
            const index = {};
            rowsOf(u, true).forEach((row) => { index[row.key + '/' + row.field] = row; });
            const find = (c) => index[c.indexOf('/') > 0 ? c : c + '/0'];
            u.useful = groups.map((g) => {
                const items = g.items.filter(fits).map((item) => {
                    if (item.all) return { item, cands: [], parts: null, members: [] };
                    const cands = (item.c || []).map(find).filter(Boolean), parts = item.minus ? item.minus.map(find) : null;
                    return (parts ? parts.every(Boolean) : cands.length) ? { item, cands, parts } : null;
                }).filter(Boolean);
                // an "all" entry (every cylinder's misfires): the entries before it whose name starts with its prefix,
                // read as its parts; one with fewer than two of them is left out
                items.forEach((ur) => {
                    if (!ur.members) return;
                    ur.members = items.filter((m) => !m.members && !m.parts && m.item.name.indexOf(ur.item.all) === 0);
                    ur.parts = ur.members.map((m) => m.cands[0]);
                });
                return { group: g.group, items: items.filter((ur) => !ur.members || ur.members.length >= 2) };
            }).filter((g) => g.items.length);
            return u.useful;
        }
        // could the unit have it? (not refused as missing, OBD PID supported or not known yet)
        const maybe = (u, row) => state(u.res[row.key]) !== 'absent' && (row.kind !== 'obd' || !u.obd ||
            (u.obdRetry && row.e.id > u.obdBase) || u.obd.indexOf(row.e.id) >= 0);
        /** one candidate's value for an entry: { n, u } / { text } / { bad } (no data) / { why } / { s, r } (not read, refused ...) */
        function usefulOne(u, ur, row) {
            const it = ur.item, s = state(u.res[row.key]);
            if (s !== 'ok') return { s, r: u.res[row.key] };
            const v = valuesOf(u, row), x = v && v[row.field], f = row.e.f[row.field];
            if (!x || x.why) return { why: x ? x.why : '?' };
            if (it.bad && it.bad.indexOf(x.raw) >= 0) return { bad: true };
            if (it.map && it.map[x.raw] !== undefined) return { text: it.map[x.raw] };
            if (x.text !== undefined && x.text !== '') return { text: String(x.text) };
            if (typeof x.value !== 'number') return { text: String(x.value) };
            const c = convert(x.value, f.u, it.u);
            if (c.u === '°C' && c.n < -45) return { bad: true };          // an unset temperature (-48, -273)
            if (it.lin) c.n = it.lin[0] + it.lin[1] * c.n;
            return c;
        }
        /**
         * The candidate an entry shows and asks: the first with a real value or not read yet, else the first
         * that may have one, else the first (some identifiers are refused in one state and answer in another:
         * the oil life with the engine running; it is asked again every 30 s)
         */
        function active(u, ur) {
            const m = ur.cands.filter((r) => maybe(u, r));
            return m.find((r) => { const s = state(u.res[r.key]); return s === 'unread' || (s === 'ok' && !usefulOne(u, ur, r).bad); }) || m[0] || ur.cands[0] || null;
        }
        const usefulRows = (u, ur) => (ur.parts ? ur.parts : [active(u, ur)]).filter(Boolean);
        /** a Useful entry's value: what usefulOne gives (for a "minus" entry the difference of its two) */
        function usefulRaw(u, ur) {
            // every cylinder's: the total as its number, each cylinder's count in cyls (null: none yet)
            if (ur.members) {
                const vs = ur.members.map((m) => usefulRaw(u, m)), cyls = vs.map((v) => (typeof v.n === 'number' ? v.n : null));
                if (cyls.every((c) => c === null)) return vs[0] || { s: 'absent' };
                return { n: cyls.reduce((a, c) => a + (c || 0), 0), u: '', cyls, names: ur.members.map((m) => m.item.cyl || '?') };
            }
            // this drive's total (useful.js count) once its value reads, 0 until its first reading this drive
            if (ur.item.count) {
                const a = active(u, ur), v = a ? usefulOne(u, ur, a) : { s: 'absent' };
                return typeof v.n === 'number' || v.text !== undefined ? { n: dc.get(countKey(u, a.key)), u: '' } : v;
            }
            if (ur.parts) {
                const a = usefulOne(u, ur, ur.parts[0]), b = usefulOne(u, ur, ur.parts[1]);
                return typeof a.n === 'number' && typeof b.n === 'number' ? { n: a.n - b.n, u: a.u } : typeof a.n === 'number' ? b : a;
            }
            return active(u, ur) ? usefulOne(u, ur, active(u, ur)) : { s: 'absent' };
        }
        const refusal = (r) => (details() ? 'refused: ' + (NRC[r.nrc] || 'NRC ' + hex(r.nrc)) : 'not available');
        /** what a Useful entry shows: { text, dim, warn } */
        function usefulValue(u, ur) {
            const it = ur.item, v = inUnits(usefulRaw(u, ur), it, it.d == null ? 2 : it.d);
            if (v.cyls) return { text: v.n + ' total  ·  ' + v.cyls.map((c) => (c === null ? '-' : c)).join('  ') };
            if (typeof v.n === 'number') {
                const s = v.n.toFixed(v.d == null ? 2 : v.d);
                return { text: (/^-0(\.0+)?$/.test(s) ? s.slice(1) : s) + (v.u ? ' ' + v.u : '') };       // no "-0.00"
            }
            if (v.text !== undefined) return { text: v.text };
            if (v.bad) return { text: 'no data', dim: true };
            if (v.why) return { text: v.why, dim: true };
            if (v.s === 'refused') return { text: refusal(v.r), warn: details(), dim: !details() };
            if (v.s === 'silent') return { text: 'no reply', dim: true };
            if (v.s === 'absent') return { text: 'not available now', dim: true };
            return { text: '...', dim: true };
        }
        /** where a Useful entry's value comes from: its identifier ('4402', '4205 - 4201') */
        const usefulSource = (u, ur) => (ur.members ? ur.parts.map((r) => r.key).join(' ') : ur.parts ? ur.item.minus.join(' - ') : ((a) => (a ? a.key + (a.field ? '/' + a.field : '') : ''))(active(u, ur)));

        /** a unit's page: the rows the Show setting lets through */
        function view(u) {
            const show = settings.get('show');
            if (u.view && u.view.ver === u.ver && u.view.show === show) return u.view.rows;
            const rows = rowsOf(u).filter((row) => {
                const s = state(u.res[row.key]);
                if (show === 'answering') return s === 'ok';
                if (show === 'all') return true;
                return maybe(u, row);          // (an OBD-II value until the unit said which it has: asked, then)
            });
            u.view = { ver: u.ver, show, rows };
            return rows;
        }
        /** the Engine page: the engine unit's Useful list, those it may have; for a type without one, its OBD-II values */
        function engineView() {
            const u = engineUnit(), s2 = slaveUnit(), ver = u.ver + ':' + (s2 ? s2.addr + '.' + s2.ver : '-');
            if (u.eview && u.eview.ver === ver) return u.eview.rows;
            let rows = [];
            const groups = usefulOf(u);
            const mayHave = (x, ur) => (ur.parts ? ur.parts.every((p) => maybe(x, p)) : ur.cands.some((r) => maybe(x, r)));
            if (groups && groups.length) {
                groups.forEach((g) => {
                    if (g.group === '12 V') return;    // shown on Energy, but remains available to gauges
                    const items = g.items.filter((ur) => mayHave(u, ur));
                    if (!items.length) return;
                    rows.push({ header: g.group });
                    items.forEach((ur) => rows.push({ useful: ur }));
                });
                // a twin-unit engine: bank 2's values from its own unit, each row with that unit
                (s2 ? usefulOf(s2) || [] : []).forEach((g) => {
                    const items = g.items.filter((ur) => mayHave(s2, ur));
                    if (!items.length) return;
                    rows.push({ header: translate('Bank 2') + ': ' + translate(g.group) });
                    items.forEach((ur) => rows.push({ unit: s2, useful: ur }));
                });
            } else {
                const obd = rowsOf(u).filter((row) => row.kind === 'obd' && maybe(u, row));
                if (B57.matches(u)) rows = B57.summary(obd);
                else if (obd.length) { rows.push({ header: 'OBD-II' }); obd.forEach((row) => rows.push(row)); }
            }
            u.eview = { ver, rows };
            return rows;
        }
        /** Energy: only the 12 V, 48 V battery and converter values selected in useful.js. */
        function energyView() {
            const rows = [], energyUnits = [engineUnit()].concat(
                units.filter((u) => u.addr !== 0x12 && USEFUL.bySgbd[u.sgbd])
            );
            energyUnits.forEach((u) => {
                (usefulOf(u) || []).forEach((g) => {
                    if (g.group !== '12 V' && g.group !== '48 V battery' && g.group !== '48 V / 12 V converter') return;
                    const items = g.items.filter((ur) => (ur.parts ? ur.parts.every((p) => maybe(u, p)) : ur.cands.some((r) => maybe(u, r))));
                    if (!items.length) return;
                    rows.push({ header: g.group + ' · ' + unitName(u) });
                    items.forEach((useful) => rows.push({ unit: u, useful }));
                });
            });
            if (!useDemo() && !rows.length) {
                rows.push({ note: true, name: 'G32 B57 · без 48 В', text: '12 В · см. сигналы BMW' });
                return rows;
            }
            if (!units.some((u) => u.sgbd === 'BATT48')) {
                rows.push({ note: true, name: '48 V battery: scan required; absence is inconclusive', text: 'Not identified' });
            }
            if (!units.some((u) => u.sgbd === 'PCU48')) {
                const unsupported = units.some((u) => u.variant === 'PCU48_2');
                rows.push({ note: true, name: unsupported ? '48 V converter: PCU48_2' : '48 V converter: scan required',
                    text: unsupported ? 'Unsupported layout' : 'Not identified' });
            }
            return rows;
        }

        /* ---------- Car signals (signals.js): what the car sends the head unit on its own ---------- */
        // no request to any control unit; subscribed the first time they are shown, each field's newest
        // struct kept as it comes ('iface field' -> { v, t }); the demo's apart from the car's
        const SIG_FILE = path.join(ctx.dataDir, 'signals.json');
        const sigLast = {}, sigDemoLast = {}, demoSt = {}, sim = new Sim();
        const storedFlow = readJson(SIG_FILE, null);
        const flow = new SIG.Flow(storedFlow && storedFlow.source === 'OBD 5E' ? storedFlow.fuelK : null), demoFlow = new SIG.Flow(0.0036);
        let visibleState = '', sigSubs = null, sigAny = false, learnT = 0;
        const native = () => !!(ctx.signals.hasNative && ctx.signals.hasNative());
        const sigDemo = useDemo;
        const flowNow = () => (sigDemo() ? demoFlow : flow);
        // a signal shown without details: one whose scaling is known (raw numbers only with the details)
        const sigListed = (it) => details() || !it.raw;

        const GEAR_PROBE = { 'de.bmw.infotainment.displaydata.DisplayDataServer2 functionalLibraryData': 'gear',
            'de.bmw.infotainment.displaydataserver.DisplayDataServer functionalLibraryData': 'currentGear' };
        const gearSeen = {};
        const recordProgram = SIG.programmeReader(i => ctx.signals.loadConfig(i), line => log.info(line));
        let gearLogs = 0;
        function sigFeed(i, f, v, demo) {
            if (!v || typeof v !== 'object') return;
            const t = Date.now(), key = i + ' ' + f;
            if (demo) sigDemoLast[key] = { v, t };
            else {
                // the first of each field to the log: what the car really sends (enum names or numbers ...)
                if (key === BOARD.startKey) {
                    if (sigLast[key] && BOARD.departure(sigLast[key].v) !== BOARD.departure(v)) delete sigLast[BOARD.dataKey];
                } else if (!sigLast[key]) log.info('signal ' + SIG.short(i) + '.' + f + ': ' + JSON.stringify(v).slice(0, 400));
                // the cluster's display gear (#301): its every new number, which the 400 characters above cut off
                const gm = GEAR_PROBE[key];
                if (gm && v[gm] !== gearSeen[key] && gearLogs < 60) { gearSeen[key] = v[gm]; gearLogs++; log.info('display gear: ' + SIG.short(i) + '.' + gm + ' = ' + JSON.stringify(v[gm]) + ' with ' + JSON.stringify({ speed: v.speed, rpm: v.rpm !== undefined ? v.rpm : v.pointerPositionRevolution })); }
                sigLast[key] = { v, t }; sigAny = true;
                if (f === 'statusEngineStatus' && !fuelRunning()) resetFuel();
                if (f === 'dataDisplayGearboxSecure' || f === 'dataDisplayGearbox' || f === 'DataPowerTrain2' || f === 'statusGearboxDrive')
                    recordProgram(sigLast, i, f);
                if (ui.isVisible('MAIN') && !useDemo()) cadence.feed(f, t);
            }
            if (f === 'statusInjectionVolume') {
                (demo ? demoFlow : flow).feed(v.injectionVolumeFuelEngine, t);
                if (!demo) injection.feed(v.injectionVolumeFuelEngine, t);
            }
        }
        // The interfaces with a field of the trip computer or the fuel scaling (TRIP_IDS and the injection counter) are
        // watched whole whenever signals are wanted, the screen hidden too: letting go of one interface's other
        // fields would end its subscription for the trip computer as well. The other interfaces (steering, wheel
        // speeds, tyres ...) only while a page or the widget shows signals, let go EXTRA_KEEP_MS after they are gone.
        const TRIP_IDS = ['speed', 'running', 'odo', 'tank'], EXTRA_KEEP_MS = 60000;
        const tripFields = {};
        TRIP_IDS.forEach((id) => SIG.sourcesOf(SIG.ITEMS[id]).forEach((x) => { tripFields[x.i + ' ' + x.f] = true; }));
        tripFields['de.bmw.infotainment.vehicle.CDS2 statusInjectionVolume'] = true;
        const tripIfaces = {};
        Object.keys(tripFields).forEach((k) => { tripIfaces[k.split(' ')[0]] = true; });
        const isTrip = (k) => !!tripIfaces[k.split(' ')[0]];
        let sigExtra = null, extraHiddenT = 0;
        function sigWatch(all, pick, into) {
            return Promise.all(Object.keys(all).map((i) => {
                const h = {};
                all[i].filter((f) => pick(i + ' ' + f)).forEach((f) => {
                    h[f] = (v) => { if (!into.gone) sigFeed(i, f, v, false); };
                });
                if (!Object.keys(h).length) return null;
                const opts = { latestOnly: true, pollMs: SIG.POLL[i],
                    readEpoch: f => f === 'statusBordcomputerTravelData' ? BOARD.departure((sigLast[BOARD.startKey] || {}).v || {})
                        : /TyrePressure$/.test(f) ? SIG.units.press : null };
                if (h.statusInjectionVolume) opts.onService = injection.service;
                if (h.statusEngineStatus) opts.onService = state => {
                    if (state === 'offline' || state === 'error') {
                        delete sigLast[i + ' statusEngineStatus'];
                        resetFuel();
                    }
                };
                return ctx.signals.watch(i, '1', h, log, opts).then((x) => {
                    // let go while this watch was still being set up: it goes too
                    if (into.gone) Promise.resolve(x.shutdown && x.shutdown()).catch(() => {});
                    else into.push(x);
                    return x;
                });
            }).filter(Boolean));
        }
        function sigStart(full) {
            if (!native()) return;
            const fields = SIG.fields();
            if (!sigSubs) {
                sigSubs = [];
                log.info('car signals: subscribing the trip computer\'s fields');
                sigWatch(fields, isTrip, sigSubs).then(() => ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle', '1', {
                    // the car's pressure unit: boost and tyre pressures come in it
                    statusNewCurrentUnitsStatusExt: (v) => {
                        const p = SIG.pressUnitOf(v && v.unitOfMeasurementAirPressure);
                        if (p === SIG.units.press) return;
                        // A pressure read in the previous unit cannot be rescaled as a new one.
                        if (SIG.units.press) ['pFL', 'ptFL', 'boost'].forEach(id => {
                            const it = SIG.ITEMS[id];
                            delete sigLast[it.i + ' ' + it.f];
                        });
                        SIG.units.press = p;
                        log.info('car units: pressure ' + (p || '?'));
                    },
                }, log, {latestOnly:true})).then((x) => { sigSubs.push(x); log.info('car signals: ' + sigSubs.map((y) => SIG.short(y.iface) + (y.error ? ' (error: ' + y.error + ')' : '')).join(' ')); });
                setTimeout(() => {
                    const names = (on) => sigSubs.concat(sigExtra || []).filter((y) => !!y.available === on).map((y) => SIG.short(y.iface)).join(' ') || 'none';
                    log.info('car signals after 15 s: offered ' + names(true) + '; not offered ' + names(false));
                }, 15000);
            }
            if (full) {
                extraHiddenT = 0;
                if (!sigExtra) {
                    sigExtra = [];
                    log.info('car signals: subscribing the shown ones too');
                    sigWatch(fields, (k) => !isTrip(k), sigExtra);
                }
            } else if (sigExtra) {
                if (!extraHiddenT) extraHiddenT = Date.now();
                else if (Date.now() - extraHiddenT > EXTRA_KEEP_MS) {
                    const gone = sigExtra;
                    sigExtra = null; extraHiddenT = 0;
                    gone.gone = true;
                    gone.forEach((y) => Promise.resolve(y.shutdown && y.shutdown()).catch(() => {}));
                    // their last values are old once let go: none shown until new ones come
                    Object.keys(sigLast).forEach((k) => { if (!isTrip(k) && k.indexOf('de.bmw.infotainment.vehicle.Vehicle statusNewCurrentUnitsStatusExt') !== 0) delete sigLast[k]; });
                    log.info('car signals: the shown ones let go (hidden ' + EXTRA_KEEP_MS / 1000 + ' s)');
                }
            }
        }

        const signalPick = it => sigDemo() ? SIG.pick(it, sigDemoLast) : SIG.carPick(it, sigLast, Date.now(), G32.signalAge(it.id));
        function fuelReason() {
            const u = engineUnit();
            if (B57.matches(u)) return currentDde(u, Date.now()).why || '';
            if (!u || !Array.isArray(u.obd) || (u.obdRetry && u.obdBase < 0x5E)) return 'OBD 5E не проверен';
            return u.obd.indexOf(0x5E) < 0
                ? 'Нет OBD 5E в списке блока' : 'Нет свежего расхода';
        }
        /** a signal's value now: { n, u } / { n, raw, x } / { text, dim } / { bad } / null (nothing came) */
        function sigValue(it, depth) {
            if (it.tc) return tripItem(it.tc);
            if (it.flow) {
                if (!sigDemo() && B57.matches(engineUnit())) {
                    const fuel = currentDde(engineUnit(), Date.now());
                    return fuel.why ? { text:fuel.why, dim:true, stale:true } : { n:fuel.n, u:'l/h', d:2 };
                }
                const fl = flowNow(), n = fl.lph(Date.now());
                if (n !== null) return { n, u: 'l/h' };
                if (!sigDemo()) {
                    const d = dmeFuel();
                    if (d && d.got) return { n: d.got.lph, u: 'l/h' };
                }
                return { text: fl.k ? 'Устарело' : fuelReason(), dim: true, calib: !fl.k, stale: true };
            }
            if (it.calc) {
                return it.calc((id) => {
                    const x = (depth || 0) < 3 && SIG.ITEMS[id] ? sigValue(SIG.ITEMS[id], (depth || 0) + 1) : null;
                    return x && ((typeof x.n === 'number' && !x.raw) || x.calib) ? x : null;
                });
            }
            const best = signalPick(it);
            if (best && !G32.fresh(best.x, Date.now(), G32.signalAge(it.id))) return { text: 'Устарело', dim: true, stale: true };
            if (!best) return null;
            const result = SIG.value(it, best.s, best.x.v, sigDemo());
            return it.id === 'gear' && !sigDemo() ? SIG.gearLabel(result, sigLast, Date.now(), G32.signalAge(it.id)) : result;
        }
        /** what a signal shows: { text, dim } */
        function sigText(it) {
            const v = inUnits(sigValue(it), it, it.d == null ? 1 : it.d);
            if (!v) return { text: sigSubs || sigDemo() ? 'no data' : '...', dim: true };
            if (v.bad) return { text: 'no data', dim: true };
            if (v.text !== undefined) return { text: v.text, dim: !!v.dim };
            if (v.raw) return { text: v.x ? '0x' + hex(v.n, 4) : String(v.n) };
            const s = v.n.toFixed(v.d == null ? 1 : v.d);
            return { text: (/^-0(\.0+)?$/.test(s) ? s.slice(1) : s) + (v.u ? ' ' + v.u : '') };
        }
        const sigSource = (it) => {
            if (it.tc) return 'Локальный счётчик';
            if (sigDemo()) return 'ДЕМО';
            if (it.flow) {
                if (B57.matches(engineUnit())) return 'DDE 4456';
                if (flowNow().lph(Date.now()) !== null) return 'BMW · расчёт';
                const d = dmeFuel();
                return d && d.got ? 'OBD 5E' : 'Источник недоступен';
            }
            if (it.calc) return it.id === 'power' ? 'Расчёт · момент и об/мин' : 'Расчёт · расход и скорость';
            const best = signalPick(it);
            const s = best ? best.s : it;
            const key = SIG.short(s.i);
            const label = { KombiIF: 'Приборка', CDS: 'BMW CDS', CDS2: 'BMW CDS2', FES: 'BMW FES',
                VehicleInfo: 'BMW VehicleInfo', Powertrain: 'BMW Powertrain', Environment: 'BMW Environment',
                TPMS: 'Давление в шинах', Vehicle2: 'Данные авто', AcceleratorPedal: 'Педаль' }[key] || key;
            const note = it.q ? 'Масштаб? · ' : it.raw ? 'Код · ' : '';
            const gear = it.id === 'gear' && sigValue(it);
            const suffix = gear && gear.programSource && gear.programSource !== key ? ' + ' + gear.programSource : '';
            return note + (details() ? key + '.' + s.f : label) + suffix;
        };
        /** the Signals page's rows: group headings and the signals listed */
        function sigView() {
            const d = details(), c = SIGU.view;
            if (c && c.details === d) return c.rows;
            const rows = [];
            SIG.GROUPS.forEach((g) => {
                const items = g.items.filter((it) => !it.tc && sigListed(it));
                if (!items.length) return;
                rows.push({ header: g.group });
                items.forEach((it) => rows.push({ sig: it }));
            });
            if (!c || c.rows.length !== rows.length) SIGU.ver++;
            SIGU.view = { details: d, rows };
            return rows;
        }

        // Only a validated PID 5E (l/h) can calibrate the injection counter.
        function dmeFuel() {
            const u = engineUnit();
            if (u.demo || B57.matches(u)) return null;
            const row = rowsOf(u).find((r) => r.key === 'OBD 5E');
            if (!row || !maybe(u, row)) return null;
            const r = u.res[row.key];
            const v = !u.silent && obdSupported(u, row) && G32.fresh(r, Date.now(), 1500) && r.direct;
            const got = v && Number.isFinite(v.n) ? { lph: v.n, t: r.t } : null;
            return { u, rows: [row], got };
        }
        /** something that passes test(value) is shown: on the page on screen or on the home-screen widget */
        function shownBy(test) {
            if (widgetItems().some(test)) return true;
            if (!ui.isVisible('MAIN')) return false;
            const pg = current();
            if (pg.group === 'signals') return shownRows(pg).some((r) => r.sig && test({ isSig: true, sig: r.sig }));
            if (pg.group === 'engine') return shownRows(pg).some(r => r.sig && test({ isSig: true, sig: SIG.ITEMS[r.sig] }));
            return itemsOf(pg).some(test);
        }
        const fuelShown = () => shownBy((x) => !!(x.isSig && x.sig && (x.sig.flow || x.sig.id === 'instant')));
        // the signals shown: subscribed then, redrawn up to 10 times a second, the demo fed, the fuel scaling learned
        const sigShown = () => (ui.isVisible('MAIN') && (current().dashboard || (current().group === 'signals' && current().hero) || (current().group === 'engine' && current().hero))) || shownBy((x) => !!x.isSig);
        function obdNumber(u, key, now, limit) {
            const r = u.res[key];
            if (u.silent || !r || !r.ok || !G32.fresh(r, now, limit)) return null;
            const row = rowsOf(u).find(x => x.key === key);
            const vals = row && valuesOf(u, row), x = vals && vals[0];
            return x && !x.why && Number.isFinite(x.value) ? { n: x.value, t: r.t } : null;
        }
        function sharedReadings(u, now) {
            const pick = (id, key) => {
                const item = SIG.ITEMS[id], sel = signalPick(item), val = sigValue(item);
                const cds = val && sel && !val.bad && !val.stale && { n: val.n, t: sel.x.t };
                return G32.engineReading(id, cds, !sigDemo() && obdNumber(u, key, now, 10000), now);
            };
            const rpm = pick('rpm', 'OBD 0C'), coolant = pick('coolant', 'OBD 05');
            return { rpm:rpm.n, rpmSource:rpm.source, coolant:coolant.n, coolantSource:coolant.source };
        }
        function dashboardData() {
            const demo = sigDemo();
            const now = Date.now();
            const d = DASH.snapshot(id => sigValue(SIG.ITEMS[id]), demo ? {} : dashDiag.values(units, now),
                demo ? 'BAR' : SIG.units.press, demo ? 'Демо' : fuelReason());
            return Object.assign(d, sharedReadings(engineUnit(), now), { displayUnits: U,
                dde: !demo && B57.matches(engineUnit()) });
        }
        function signalsHeroData() {
            const d = dashboardData();
            const num = (id) => { const v = sigValue(SIG.ITEMS[id]); return v && !v.bad && !v.stale && !v.raw && Number.isFinite(v.n) ? v.n : null; };
            return Object.assign({}, d, { outside: num('outside'), odo: num('odo') });
        }
        function engineHeroData() {
            const u = engineUnit(), now = Date.now();
            const num = (id) => { const v = sigValue(SIG.ITEMS[id]); return v && !v.bad && !v.stale && !v.raw && Number.isFinite(v.n) ? v.n : null; };
            const obdNum = (key) => {
                const x = obdNumber(u, key, now, 5000);
                return x ? x.n : null;
            };
            const b57Num = (key) => {
                return !u.silent && B57.matches(u) ? B57.value(u.b57 && u.b57[key], now) : null;
            };
            const dv = dashDiag.values(units, now);
            return Object.assign(sharedReadings(u, now), {
                displayUnits: U,
                matched: B57.matches(u),
                unitNote: u.demo ? 'ДЕМО · B58' : (u.index ? 'ДРУГОЙ БЛОК · ТОЛЬКО OBD-II' : 'ОТСКАНИРУЙТЕ БЛОКИ В «БЛОКИ»'),
                oil: num('oil'),
                atf: dv.atf,
                volt: obdNum('OBD 42'),
                maf: obdNum('OBD 10'),
                relativeBoost: B57.relativeBoost(u, now),
                fuelRate: currentDde(u, now),
                soot: dv.soot,
                ash: b57Num('44BD'),
                sinceRegen: b57Num('44BF'),
                dpfTemp: b57Num('44EF'),
                regen: dv.regen
            });
        }
        // (a throw here would end the app: the unit then wipes its data, and removes it the second time)
        const refreshBattery = SIG.batteryReader(sigLast, sigFeed, log);
        const refreshTemperature = SIG.temperatureReader(sigLast, sigFeed, log);
        const refreshRunning = SIG.runningReader(sigLast, sigFeed, log);
        const refreshSpeed = SIG.speedReader(sigLast, sigFeed, log);
        let sigErrs = 0;
        setInterval(() => { try { sigTick(); } catch (e) { if (sigErrs++ % 600 === 0) log.warn('car signals (' + sigErrs + 'x): ' + (e && e.stack || e)); } }, 100);
        function sigTick() {
            const shown = sigShown();
            if (!shown && !tripsOn()) { if (sigExtra) sigStart(false); return; }   // the trip computer: subscribed, and the fuel scaling learned, in the background
            sigStart(shown);
            if (!paused && native() && !sigDemo()) {
                refreshRunning(sigSubs, Date.now());
                if (engineOn()) refreshSpeed(sigSubs, Date.now());
            }
            if (shown && native() && !sigDemo()) {
                const pg = ui.isVisible('MAIN') && current();
                if ((pg && (pg.dashboard || pg.group === 'signals' && pg.hero)) ||
                    shownBy(x => x.isSig && x.sig && x.sig.id === 'battery')) refreshBattery(sigSubs, Date.now());
                if ((pg && (pg.dashboard || pg.group === 'engine' && pg.hero)) ||
                    shownBy(x => x.isSig && x.sig && (x.sig.id === 'oil' || x.sig.id === 'coolant'))) refreshTemperature(sigSubs, Date.now());
            }
            if (shown && sigDemo()) { const t = Date.now(); SIG.demo(sim.sample(t), t, demoSt).forEach((x) => sigFeed(x[0], x[1], x[2], true)); }
            const d = !sigDemo() && flow.last ? dmeFuel() : null;
            if (d && d.got && d.got.t !== learnT) {
                learnT = d.got.t;
                if (flow.learn(d.got.lph, Date.now())) {
                    log.info('fuel signal: ' + flow.rate.toFixed(1) + ' counts/s at ' + d.got.lph.toFixed(2) + ' l/h -> ' + flow.k.toPrecision(4) + ' l/h per count/s (spread ' + flow.spread.toFixed(2) + ')');
                    try { fs.writeFileSync(SIG_FILE, JSON.stringify({ at: Date.now(), source: 'OBD 5E', fuelK: flow.k })); } catch (e) { log.warn('save signals: ' + e); }
                }
            }
            // The widget has its own loop. Compare only what these rows actually display,
            // including freshness transitions even when the bus goes quiet.
            if (!shown || !ui.isVisible('MAIN')) return;
            const pg = current();
            if (pg.dashboard) {
                const d = dashboardData();
                const state = JSON.stringify([d.gear, d.rpm, d.rpmSource, d.oil, d.coolant, d.coolantSource,
                    d.battery, d.atf, d.soot, d.regen, d.dde, d.flow, d.instant, d.perHour]);
                if (state !== visibleState) { visibleState = state; changed(); }
                return;
            }
            if (pg.group === 'signals' && pg.hero) {
                const d = signalsHeroData();
                const state = JSON.stringify([d.tyres, d.pressureUnit, d.battery, d.tank, d.range, d.outside, d.avg, d.odo]);
                if (state !== visibleState) { visibleState = state; changed(); }
                return;
            }
            if (pg.group === 'engine' && pg.hero) {
                const state = JSON.stringify(engineHeroData());
                if (state !== visibleState) { visibleState = state; changed(); }
                return;
            }
            if (pg.screen && !inline) {
                const state = JSON.stringify(screenItems(pg.screen).map(x => [x.k, itemNum(x), itemText(x), x.sig && sigSource(x.sig)]));
                if (state !== visibleState) { visibleState = state; changed(); }
                return;
            }
            if (pg.group !== 'signals' && pg.group !== 'engine') return;
            const state = JSON.stringify(shownRows(pg).map(r => {
                const it = pg.group === 'engine' ? SIG.ITEMS[r.sig] : r.sig;
                return it ? [it.id, sigText(it), sigSource(it)] : null;
            }));
            if (visibleState !== state) { visibleState = state; changed(); }
        }
        // the raw numbers of the values whose scaling is still to be checked, every minute while shown
        setInterval(() => { try { sigLogRaw(); } catch (e) { log.warn('car signals raw: ' + e); } }, 60000);
        function sigLogRaw() {
            if (!sigAny || !sigShown()) return;
            const parts = [];
            Object.keys(SIG.ITEMS).forEach((id) => {
                const it = SIG.ITEMS[id];
                if (!it.q && !it.raw) return;
                SIG.sourcesOf(it).forEach((s) => { const x = sigLast[s.i + ' ' + s.f]; if (x && s.m && x.v[s.m] !== undefined) parts.push(id + '=' + x.v[s.m]); });
            });
            const d = flow.last ? dmeFuel() : null;
            parts.push('fuel ' + (flow.rate === null ? '-' : flow.rate.toFixed(1)) + ' counts/s, k ' + (flow.k ? flow.k.toPrecision(4) : 'not learned')
                + (d && d.got ? ', engine unit ' + d.got.lph.toFixed(2) + ' l/h' : ''));
            log.info('car signals raw: ' + parts.join(' '));
        }

        /* ---------- Trip computer (trips.js): every drive, in the background ---------- */
        // fed twice a second from what the car sends (never the demo's): speed, engine, odometer, tank and the fuel
        // flow. On D83BX7C0 only fresh 4456 samples count. Keep the BMW BC period independent.
        const TRIPS_FILE = path.join(ctx.dataDir, 'trips.json');
        const currency = () => settings.get('currency') || 'RUB';
        const savedTrips = readJson(TRIPS_FILE, null);
        const tc = new TRIPS.Trips(savedTrips, currency());
        // Preserve the damaged open segment from a clock jump separately.
        // It must not be completed, counted or displayed as a future departure.
        let clockError = savedTrips && savedTrips.clockError;
        if (tc.cur && (!HISTORY.saneTime(tc.cur.start) || !HISTORY.saneTime(tc.cur.end))) {
            clockError = tc.cur;
            tc.cur = null;
        }
        const board = BOARD.create(ctx.signals,log);
        const history = HISTORY.open(ctx.dataDir, tc.trips, log);
        let lastRunning = false;
        let tcSaved = 0, tcSavedAt = 0, tcDrawn = -1, tcErrs = 0;
        const tripsOn = () => settings.get('trips') !== false;
        /** a car signal as the car sent it (never the demo's), null when none came (or it is older than maxAge) */
        function realValue(id, maxAge) {
            const it = SIG.ITEMS[id];
            const best = SIG.carPick(it, sigLast, Date.now(), maxAge || G32.signalAge(id));
            if (!best || !G32.fresh(best.x, Date.now(), maxAge || G32.signalAge(id))) return null;
            const v = SIG.value(it, best.s, best.x.v);
            return v && !v.bad ? v : null;
        }
        const engineOn = () => { const r = realValue('running'); return !!r && (r.text === 'running' || r.text === 'starting'); };
        function resetFuel() {
            fuelEpoch++;
            const u = engineUnit();
            if (u.b57) delete u.b57[B57.fuelRow.key];
        }
        if (ctx.onPanic) ctx.onPanic(on => {
            paused = on;
            resetFuel();
            if (on) link.cancel();
            changed();
        });
        function fuelRunning() {
            const run = realValue('running', 25000);
            return !paused && !useDemo() && (carState == null || [7,8,10].includes(carState)) &&
                !!run && run.text === 'running';
        }
        function currentDde(u, now) {
            return fuelRunning() ? B57.fuelRate(u, now) : { why:'Нет данных' };
        }
        const tripsNeedDme = () => {
            if (!tripsOn() || paused || useDemo()) return false;
            const u = engineUnit();
            if (B57.matches(u) || !u.index) return !u.silent && fuelRunning();
            if (flow.lph(Date.now()) !== null) return false;
            if (u.demo || u.silent || (u.obd && u.obd.indexOf(0x5E) < 0 && !u.obdRetry)) return false;
            return engineOn();
        };
        function saveTrips() {
            try {
                const out = tc.toJSON();
                if (clockError) out.clockError = clockError;
                fs.writeFileSync(TRIPS_FILE + '.tmp', JSON.stringify(out));
                fs.renameSync(TRIPS_FILE + '.tmp', TRIPS_FILE);
                tcSaved = tc.ver; tcSavedAt = Date.now();
            } catch (e) { log.warn('save trips: ' + e); }
        }
        // the head unit going to sleep ends the app (kit/mgu.js): the trip so far is kept
        process.on('exit', () => {
            history.save(true);
            if (tc.ver !== tcSaved) saveTrips();
        });
        /** the fuel flow now: { lph, src } (lph null: no figure) */
        function tripFuel(now) {
            const u = engineUnit();
            if (paused || useDemo() || !u.index) return {lph:null, src:null};
            if (B57.matches(u)) {
                const v = currentDde(u, now);
                return Number.isFinite(v.n) ? {lph:v.n, src:'DDE 4456'} : {lph:null, src:null};
            }
            if (flow.k && flow.last) { const v = flow.lph(now); if (v !== null) return { lph: v, src: 'signal' }; }
            const d = dmeFuel();
            if (d && d.got && now - d.got.t < 3000) return { lph: d.got.lph, src: 'engine unit' };
            return { lph: null, src: null };
        }
        const pad2 = (n) => (n < 10 ? '0' : '') + n;
        const dur = (ms) => Math.floor(ms / 3600000) + ':' + pad2(Math.floor(ms / 60000) % 60);
        const tripLine = (tr) => tr.km.toFixed(1) + ' km, ' + (TRIPS.hasFuel(tr) ? tr.l.toFixed(2) + ' l' : 'fuel unavailable') + (TRIPS.hasFuel(tr) && TRIPS.per100(tr.km, tr.l) !== null ? ' (' + TRIPS.per100(tr.km, tr.l).toFixed(1) + ' l/100 km)' : '')
            + ', ' + dur(tr.driveMs) + ' h driving, ' + dur(tr.idleMs) + ' h standing, fuel from ' + (tr.src || 'nothing') + (tr.noFuelMs > 60000 ? ' (none for ' + dur(tr.noFuelMs) + ' h)' : '')
            + (tr.odo0 !== null ? ', odometer ' + tr.odo0 + '-' + tr.odo1 : '') + (tr.tank0 !== null ? ', tank ' + tr.tank0 + '-' + tr.tank1 + ' l' : '');
        function tripTick() {
            if (!tripsOn() || paused || useDemo()) return;
            sigStart();
            const now = Date.now(), n = (id, age) => { const v = realValue(id, age); return v && typeof v.n === 'number' && !v.raw ? v.n : null; };
            if (!HISTORY.saneTime(now)) return;
            const run = realValue('running'), f = tripFuel(now);
            const speed = n('speed'), tank = n('tank', 15000);
            if (!useDemo() && native()) {
                const b = board.record(now, sigLast, tc.price);
                injection.tick(now, b, speed !== null && speed >= 1);
                const running = run && (run.text === 'running' || run.text === 'starting');
                const force = history.data.feed(b,{speed,tank,price:tc.price,currency:currency()});
                history.save(force || (lastRunning && !running));
                lastRunning = running;
            }
            const r = tc.feed(now, { speed, lph: f.lph, src: f.src, running: run && run.text, odo: n('odo'), tank: n('tank') });
            if (r.ended) log.info('trip ended: ' + tripLine(r.ended));
            if (r.started) driveReset('a new trip');
            if (r.started) log.info('trip started' + (tc.cur.odo0 !== null ? ' at ' + tc.cur.odo0 + ' km' : '') + ', fuel from ' + (f.src || 'nothing yet'));
            if (r.started || r.ended || (tc.ver !== tcSaved && now - tcSavedAt > 60000)) saveTrips();
            if (tc.ver !== tcDrawn && ui.isVisible('MAIN')) { const pg = current(); if (pg.group === 'trips') { tcDrawn = tc.ver; changed(); } }
        }
        setInterval(() => { try { tripTick(); } catch (e) { if (tcErrs++ % 600 === 0) log.warn('trip computer (' + tcErrs + 'x): ' + (e && e.stack || e)); } }, 500);
        /** Local instruments must never substitute the previous drive. */
        function tripItem(kind) {
            const tr = tripsOn() && !useDemo() && tc.cur;
            if (!tr) return { text: 'Нет текущей поездки', dim: true, stale: true };
            if (tr.speedGap && (kind === 'km' || kind === 'avg' || kind === 'time')) return { text: 'Пропуски скорости', dim: true, stale: true };
            if (kind === 'km') return { n: tr.km, u: 'km' };
            if (kind === 'time') return { text: dur(tr.driveMs + tr.idleMs) + ' h' };
            if (!TRIPS.hasFuel(tr)) return { text: tr.noFuelMs > 0 && tr.l > 0 ? 'Есть пропуски' : 'Нет данных', dim: true };
            if (kind === 'fuel') return { n: tr.l, u: 'l' };
            if (kind === 'avg') { const v = TRIPS.per100(tr.km, tr.l); return v === null ? { text: 'under 1 km', dim: true } : { n: v, u: 'l/100 km' }; }
            const c = tc.cost(tr);
            return c === null ? { text: 'set the fuel price', dim: true } : { n: c, u: currency() };
        }

        /* ---------- this drive's misfires and knocks (useful.js count, trips.js Counts, issue #327) ---------- */
        // added up from the engine unit's readings as they come in: only while a page or the widget reads those values,
        // nothing is asked for them on their own. A drive: the trip computer's trip (a stop to refuel is the same
        // drive); with the trip computer off, from each time the car is switched on. The Engine page resets them too.
        const dc = new TRIPS.Counts();
        const COUNTED = {};                // identifier -> 'rise' / 'onset'
        USEFUL[0x12].concat(USEFUL.BANK2(4)).forEach((g) => g.items.forEach((it) => { if (it.count) COUNTED[it.c[0]] = it.count; }));
        const countKey = (u, key) => (u.demo ? 'demo:' : '') + hex(u.addr) + ':' + key;
        let demoSeed = DEMO.DRIVE;        // the demo car's drive so far, until reset by hand
        /** an Engine page entry that is one of the totals (or all cylinders' of them) */
        const isTotal = (ur) => !!ur.item.count || !!(ur.members && ur.members.some((m) => m.item.count));
        function driveReset(why, byHand) {
            dc.reset();
            if (byHand) demoSeed = null;
            // a gauge of a total: its scale, peak and trace start again
            [ranges, peaks, traces].forEach((m) => Array.from(m.keys()).forEach((k) => { if (/ this drive/.test(k)) m.delete(k); }));
            log.info('drive totals reset: ' + why);
            changed();
        }
        /** a reading of the engine unit's (or bank 2's) added to this drive's totals */
        function countFeed(u, row) {
            const mode = COUNTED[row.key];
            if (!mode || (u.addr !== 0x12 && u.addr !== 0x13)) return;
            const x = (valuesOf(u, row) || [])[0], k = countKey(u, row.key);
            if (!x || x.why) return;
            if (u.demo && demoSeed && demoSeed[row.key] && !dc.has(k)) dc.set(k, demoSeed[row.key]);
            dc.feed(k, mode, mode === 'onset' ? x.raw : x.value);
        }

        /* ---------- a gauge's value: a car signal, an engine value, or (a full catalog) any unit's ---------- */
        // key 'sig:<id>' / '<addr>:useful:<name>' / '<addr>:<identifier>:<field>'; fav = what is kept with it in
        // screens.json: { sig, name } / { addr, sgbd, useful, c, minus, u, name } / { addr, sgbd, key, field, name }
        const items = new Map();
        let itemsV = -1;
        function item(k, fav) {
            if (itemsV !== layoutVer) { items.clear(); itemsV = layoutVer; }
            let x = items.get(k);
            if (x) return x;
            if (fav.sig) x = { k, fav, isSig: true, sig: SIG.ITEMS[fav.sig] || null, unit: null };
            else {
                const u = unitAt(fav.addr);
                let useful = null, row = null;
                if (u && fav.useful) (usefulOf(u) || []).forEach((g) => g.items.forEach((ur) => { if (ur.item.name === fav.useful) useful = ur; }));
                else if (u) row = rowsOf(u).find((r) => r.key === fav.key && r.field === fav.field) || null;
                x = { k, fav, unit: u, useful, row };
            }
            items.set(k, x);
            return x;
        }
        // (bank 2's values of a twin-unit engine: "Bank 2: ..." where the master has the same name)
        const itemName = (x) => (x.isSig ? (x.sig ? x.sig.name : x.fav.name || '?') : x.useful ? bankName(x.unit, x.useful.item) : x.row ? nameOf(x.unit, x.row) : x.fav.name || '?');
        /** what a value shows: { text, dim, warn } */
        function itemText(x) {
            if (x.isSig) return x.sig ? sigText(x.sig) : { text: 'not in this version', dim: true };
            if (!x.unit) return { text: 'Scan units first', dim: true };
            return x.useful ? usefulValue(x.unit, x.useful) : x.row ? baseValue(x.unit, x.row) : { text: 'not in this unit type', dim: true };
        }
        /** a value's number for a gauge: { n, u, d } or null (nothing now, or not a number) */
        function itemNum(x) {
            if (x.isSig) {
                const v = x.sig && inUnits(sigValue(x.sig), x.sig, x.sig.d == null ? 1 : x.sig.d);
                return v && typeof v.n === 'number' && !v.raw && !v.bad ? { n: v.n, u: v.u || '', d: v.d == null ? 1 : v.d } : null;
            }
            if (!x.unit) return null;
            if (x.useful) {
                const it = x.useful.item, v = inUnits(usefulRaw(x.unit, x.useful), it, it.d == null ? 2 : it.d);
                return typeof v.n === 'number' ? { n: v.n, u: v.u || '', d: v.d == null ? 2 : v.d, cyls: v.cyls, names: v.names } : null;
            }
            const vals = x.row && state(x.unit.res[x.row.key]) === 'ok' ? valuesOf(x.unit, x.row) : null, y = vals && vals[x.row.field];
            return y && !y.why && typeof y.value === 'number' ? inUnits({ n: y.value, u: x.row.e.f[x.row.field].u || '', d: Number.isInteger(y.value) ? 0 : 2 }) : null;
        }
        /** a catalog / standard value's text: { text, dim, warn } */
        function baseValue(u, row) {
            const r = u.res[row.key], s = state(r);
            if (s === 'ok' && !G32.fresh(r, Date.now(), 15000)) return { text: 'Устарело', dim: true };
            if (s === 'ok') {
                const v = valuesOf(u, row), x = v && v[row.field];
                return { text: v ? ascii(formatShown(x, row.e.f[row.field])) : '?', dim: !!(x && x.why) };
            }
            if (!obdSupported(u, row)) return { text: u.obdRetry ? 'Проверяем поддержку' : u.obd ? 'not supported' : '...', dim: true };
            if (s === 'absent') return { text: 'not in this unit', dim: true };
            if (s === 'refused') return { text: refusal(r), warn: details(), dim: !details() };
            if (s === 'silent') return { text: 'no reply', dim: true };
            return { text: '...', dim: true };
        }
        /** the groups a gauge's value is chosen from (picker.js) */
        function pickGroups() {
            const out = [];
            const sigItem = (it) => ({ key: 'sig:' + it.id, fav: { sig: it.id, name: it.name }, name: it.q ? 'Масштаб? · ' + translate(it.name) : it.name, text: () => sigText(it) });
            SIG.GROUPS.forEach((g) => {
                const list = g.items.filter(sigListed).map(sigItem);
                if (list.length) out.push({ name: g.items.every((it) => it.tc) ? g.group : translate('Car signals') + ': ' + translate(g.group), items: list });
            });
            const u = engineUnit();
            (usefulOf(u) || []).forEach((g) => out.push({
                name: translate('Engine unit') + ': ' + translate(g.group),
                items: g.items.map((ur) => ({
                    key: u.addr + ':useful:' + ur.item.name, name: bankName(u, ur.item), text: () => usefulValue(u, ur),
                    fav: { addr: u.addr, sgbd: u.sgbd, useful: ur.item.name, c: ur.item.c || ur.item.minus, minus: !!ur.item.minus, u: ur.item.u, name: ur.item.name },
                })),
            }));
            // a twin-unit engine's second unit: bank 2's values (named "Bank 2: ..." on a gauge)
            const s2 = slaveUnit();
            (s2 ? usefulOf(s2) || [] : []).forEach((g) => out.push({
                name: translate('Engine unit') + ', ' + translate('Bank 2') + ': ' + translate(g.group),
                items: g.items.map((ur) => ({
                    key: s2.addr + ':useful:' + ur.item.name, name: ur.item.name, text: () => usefulValue(s2, ur),
                    fav: { addr: s2.addr, sgbd: s2.sgbd, useful: ur.item.name, c: ur.item.c || ur.item.minus, minus: !!ur.item.minus, u: ur.item.u, name: 'Bank 2: ' + ur.item.name },
                })),
            }));
            // a unit with a full catalog (made here): every value it answered
            units.forEach((x) => {
                const c = catalog(x.sgbd);
                if (!c || c.builtin) return;
                const list = rowsOf(x).filter((row) => row.kind === 'sgbd' && state(x.res[row.key]) === 'ok').map((row) => ({
                    key: x.addr + ':' + row.key + ':' + row.field, name: nameOf(x, row), text: () => baseValue(x, row),
                    fav: { addr: x.addr, sgbd: x.sgbd, key: row.key, field: row.field, name: nameOf(x, row) },
                }));
                if (list.length) out.push({ name: unitName(x) + ': every value that answered', items: list });
            });
            return out;
        }

        /* ---------- Gauges: your own screens (screens.js) ---------- */
        // data/screens.json: { screens: [{ layout, slots: [{ k, fav } | null] }] }; a gauge keeps its value's
        // description. A new install (no file yet) starts with screens.js DEFAULTS. Written only when changed.
        const SCREENS_FILE = path.join(ctx.dataDir, 'screens.json');
        const filled = (sc) => sc.slots.some(Boolean);
        const loadSlot = (x) => (x && x.k && x.fav && typeof x.fav === 'object' ? { k: String(x.k), fav: x.fav } : null);
        const sigSlot = (id) => (SIG.ITEMS[id] ? { k: 'sig:' + id, fav: { sig: id, name: SIG.ITEMS[id].name } } : null);
        const savedScreens = readJson(SCREENS_FILE, null);
        let screens = savedScreens ? (savedScreens.screens || []).filter((sc) => sc && typeof sc === 'object')
            .map((sc) => ({ layout: SCR.layout(sc.layout).id, slots: (Array.isArray(sc.slots) ? sc.slots : []).slice(0, SCR.MAX_SLOTS).map(loadSlot) }))
            .filter(filled).slice(0, SCR.MAX_SCREENS)
            : SCR.DEFAULTS.map(([layout, ids]) => ({ layout, slots: ids.map(sigSlot) }));
        // the next screen, on the page after the last until a value is chosen for it
        let blank = { layout: SCR.LAYOUTS[0].id, slots: [] }, scrVer = 0;
        function saveScreens() {
            screens = screens.filter(filled);
            try { fs.writeFileSync(SCREENS_FILE, JSON.stringify({ screens })); } catch (e) { log.warn('save screens: ' + e); }
            scrVer++;
        }
        /** a screen's gauges in its layout's order (null: none chosen) */
        const slotsOf = (sc) => SCR.layout(sc.layout).slots.map((kind, i) => sc.slots[i] || null);
        const screenItems = (sc) => (sc ? slotsOf(sc).filter(Boolean).map((x) => item(x.k, x.fav)) : []);
        // the screen the home-screen widget shows (Settings), when there is one and a widget is on the home screen
        const widgetScreen = () => screens[(Number(settings.get('widget')) || 1) - 1] || null;
        const widgetOn = () => !!(ctx.widget && ctx.widget.active() && widgetScreen());
        const widgetItems = () => (widgetOn() ? screenItems(widgetScreen()) : []);

        // per value: the range seen (scales that grow), the peak held a moment, the last 5 minutes (the traces)
        const ranges = new Map(), peaks = new Map(), traces = new Map();
        const TRACE_MS = 2500, TRACE_N = 120;
        /** what a gauge shows: { empty } or { name, text, dim, warn, n, u, d, sc, peak, hist } */
        function slotData(slot) {
            if (!slot) return { empty: true };
            const x = item(slot.k, slot.fav), v = itemText(x), num = itemNum(x);
            const useful = x.useful ? x.useful.item.name : slot.fav.useful || null;
            if (x.isSig && x.sig && x.sig.raw) return {name: x.sig.name, text: v.text || '—', n:null, u:'', d:0, dim:false, sc:null};
            let name = itemName(x);
            if (x.isSig && x.sig) {
                const title = x.sig.id === 'outside' ? 'За бортом' : x.sig.id === 'battery' ? 'Заряд АКБ 12 В' : translate(name);
                name = (x.sig.q ? 'Масштаб? · ' : '') + title + ' · ' + sigSource(x.sig).replace(/^Масштаб\? · /, '');
            }
            const s = { name: ascii(name), text: ascii(v.text), dim: !!v.dim, warn: !!v.warn, n: null, u: ascii(shownUnit(slot.fav.u || '')), d: 0 };
            if (slot.k === 'sig:tank') s.noFraction = true;
            if (!num) { s.sc = SCR.scale(slot.k, useful, s.u, ranges.get(slot.k) || null); return s; }
            const now = Date.now(), n = num.n;
            let r = ranges.get(slot.k), p = peaks.get(slot.k), tr = traces.get(slot.k);
            if (!r) ranges.set(slot.k, (r = { lo: n, hi: n }));
            r.lo = Math.min(r.lo, n); r.hi = Math.max(r.hi, n);
            if (!p || n >= p.v || now - p.t > SCR.PEAK_MS) peaks.set(slot.k, (p = { v: n, t: now }));
            if (!tr || now < tr.t || now - tr.t > 2 * TRACE_MS) traces.set(slot.k, (tr = { t: now - TRACE_MS, pts: [], times: [] }));
            if (now - tr.t >= TRACE_MS) { tr.t = now; tr.pts.push(n); tr.times.push(now); }
            while (tr.pts.length > TRACE_N || now - tr.times[0] >= TRACE_N * TRACE_MS) { tr.pts.shift(); tr.times.shift(); }
            s.u = ascii(num.u);
            if (num.cyls) Object.assign(s, { cyls: num.cyls, names: num.names });
            s.sc = SCR.scale(slot.k, useful, s.u, r);
            s.u = ({ rpm:'об/мин', km:'км', l:'л', 'km/h':'км/ч', 'l/h':'л/ч', 'l/100km':'л/100 км', 'l/100 km':'л/100 км' })[s.u] || s.u;
            return Object.assign(s, { n: G.hold('scr|' + slot.k, n, 200), d: num.d, peak: p.v, hist: tr.pts });
        }
        /** gauge i of screen sc shows choice c ([key, fav] or null: none) */
        function setSlot(sc, i, c) {
            while (sc.slots.length <= i) sc.slots.push(null);
            sc.slots[i] = c ? { k: c[0], fav: Object.assign({}, c[1]) } : null;
            if (sc === blank && filled(sc)) { screens.push(sc); blank = { layout: SCR.LAYOUTS[0].id, slots: [] }; }
            saveScreens();          // one left without values goes
            log.info('screen ' + (screens.indexOf(sc) + 1) + ': gauge ' + (i + 1) + ' = ' + (c ? c[0] : 'none'));
            stay(sc);
            changed();
        }
        function setLayout(sc, id) {
            sc.layout = SCR.layout(id).id;
            cursor = Math.min(cursor, SCR.layout(sc.layout).slots.length - 1);
            if (sc === blank) scrVer++; else saveScreens();
            buttons(); changed();
        }
        function removeScreen(sc) {
            screens = screens.filter((x) => x !== sc);
            saveScreens();
            log.info('screen removed, ' + screens.length + ' left');
            page = Math.max(0, Math.min(page, pages().length - 1)); cursor = 0;
            buttons(); changed();
        }
        /** a gauge tapped or pressed: the sheet to choose its value (drawn over the page, or on it with the knob) */
        function openGauge(i) {
            const pg = current(), sc = pg.screen;
            if (!sc) return;
            cursor = i;
            const cur = sc.slots[i] || null;
            openSheet(picker = PICK.valueSheet({
                title: translate('Gauge') + ' ' + (i + 1) + ' (' + translate(SCR.KINDS[SCR.layout(sc.layout).slots[i]] || 'gauge') + ')',
                groups: pickGroups, current: cur ? cur.k : null,
                choose: (c) => setSlot(sc, i, c),
                layouts: SCR.LAYOUTS, layout: sc.layout, setLayout: (id) => setLayout(sc, id),
                remove: sc === blank ? null : () => removeScreen(sc),
            }));
        }
        /** the fuel price */
        const nudgePrice = (by) => { tc.setPrice(Math.min(999, Math.max(0, tc.price + by))); changed(); };
        const priceSheet = () => PICK.priceSheet({
            price: () => tc.price, nudge: nudgePrice, currency,
            keep: () => { saveTrips(); log.info('fuel price: ' + tc.price.toFixed(2) + ' ' + currency()); buttons(); },
        });
        function openPrice() { openSheet(priceSheet()); }
        // also in Settings (#204: the Trips page's button was easy to miss)
        if (ctx.settingsRow) ctx.settingsRow({ label: 'Fuel price', value: () => (tc.price ? tc.price.toFixed(2) + ' ' + currency() + ' a litre' : 'Not set'), open: priceSheet });
        // a sheet the kit doesn't draw (no renderer that runs the screen): on the page, the knob drives it
        let inline = null, picker = null;
        // the Signal Hunter tab (a developer tool, Settings > Advanced settings): listening only while it is turned on,
        // the MAIN screen is visible and a Hunter page is the current one (see syncReaders)
        const hunterTab = HunterTab.create(ctx, { native, board });
        const pickerItems = () => (picker ? picker.listed().map((it) => item(it.key, it.fav)) : []);
        function openSheet(sh) {
            sh.onClose = () => { if (picker === sh) picker = null; };
            if (ctx.sheet && ctx.sheet(sh)) return;
            inline = sh;
            inline.controller = true;
            if (!browsing) browse(true);
            buttons(); changed();
        }
        function dropInline() { if (inline) { inline.onClose(); inline = null; } }
        function inlineDone(r) {
            if (r === 'close') { dropInline(); buttons(); }
            changed();
        }

        /* ---------- pages: Gauges, Trips, Signals, Energy, Engine, Units (and each unit's values) ---------- */
        // scrolls: the kit runs the screen, so each list is one page that scrolls; else paged (render sets it)
        let page = 0, cursor = 0, pagesCache = null, scrolls = false;
        const lists = {};                 // scroll position of a list: key -> { y, max }
        const listKey = (pg) => (pg.group === 'units' ? 'unit:' + pg.unit.addr : pg.group);
        const scrollOf = (pg) => lists[listKey(pg)] || (lists[listKey(pg)] = { y: 0, max: 0 });
        function pages() {
            const eu = engineUnit();
            const s2 = slaveUnit();
            const v = [layoutVer, SIGU.ver, scrVer, tripsOn(), scrolls, eu.ver, s2 ? s2.ver : '-', units.map((u) => u.ver).join(','), hunterTab.on()].join(':');
            if (pagesCache && pagesCache.v === v) return pagesCache.list;
            const list = [], n = (rows) => (scrolls ? 1 : Math.max(1, Math.ceil(rows / ROWS)));
            // The dashboard isn't a user slot. Keep screens.json and widget numbering intact.
            const ns = 1 + screens.length + (screens.length < SCR.MAX_SCREENS ? 1 : 0);
            list.push({ group: 'gauges', dashboard: true, p: 0, n: ns });
            screens.forEach((sc, i) => list.push({ group: 'gauges', screen: sc, p: i + 1, n: ns }));
            if (screens.length < SCR.MAX_SCREENS) list.push({ group: 'gauges', screen: blank, p: screens.length + 1, n: ns, blank: true });
            if (tripsOn()) for (let p = 0; p < 2; p++) list.push({ group: 'trips', p, n: 2 });
            const sn = n(sigView().length);
            list.push({ group: 'signals', hero: true, unit: SIGU, p: 0, n: sn + 1 });
            for (let p = 0; p < sn; p++) list.push({ group: 'signals', unit: SIGU, p: p + 1, listP: p, n: sn + 1 });
            const en = n(engineView().length);
            list.push({ group: 'engine', hero: true, unit: eu, p: 0, n: en + 1 });
            for (let p = 0; p < en; p++) list.push({ group: 'engine', unit: eu, p: p + 1, listP: p, n: en + 1 });
            const xn = n(energyView().length);
            for (let p = 0; p < xn; p++) list.push({ group: 'energy', p, n: xn });
            const gn = Math.max(1, Math.ceil(units.length / CARDS));
            for (let p = 0; p < gn; p++) list.push({ group: 'units', unit: null, p, n: gn });
            units.forEach((u) => {
                const un = n(view(u).length);
                for (let p = 0; p < un; p++) list.push({ group: 'units', unit: u, p, n: un });
            });
            if (hunterTab.on()) for (let p = 0; p < 5; p++) list.push({ group: 'hunter', p, n: 5 });
            pagesCache = { v, list };
            return list;
        }
        const current = () => { const l = pages(); page = Math.max(0, Math.min(page, l.length - 1)); return l[page]; };
        /** a list page's rows: the whole list where it scrolls, else this page's */
        function listRows(pg) {
            if (pg.hero) return [];
            const all = pg.group === 'signals' ? sigView() : pg.group === 'energy' ? energyView()
                : pg.group === 'engine' ? engineView() : pg.unit ? view(pg.unit) : [];
            const lp = pg.listP !== undefined ? pg.listP : pg.p;
            return scrolls ? all : all.slice(lp * ROWS, lp * ROWS + ROWS);
        }
        /** the rows of a list in sight now (what is read): where it scrolls, those in the window */
        function shownRows(pg) {
            const rows = listRows(pg);
            if (!scrolls) return rows;
            const from = Math.max(0, Math.floor(scrollOf(pg).y / ROW_H) - 1);
            return rows.slice(from, from + ROWS + 3);
        }
        /** the values a page shows that gauges are made of (a screen; the picker's listed over it) */
        const itemsOf = (pg) => (pg.screen ? screenItems(pg.screen) : []).concat(pickerItems());
        function goUnit(u) { const i = pages().findIndex((pg) => pg.group === 'units' && pg.unit === u); if (i >= 0) { page = i; cursor = 0; } buttons(); changed(); }
        /** after the screens changed: the page of screen sc (or the new screen's) */
        function stay(sc) {
            const l = pages(), i = l.findIndex((x) => x.screen === sc);
            page = Math.max(0, i >= 0 ? i : l.findIndex((x) => x.blank));
        }

        /* ---------- reading ---------- */
        function record(u, row, reply) {
            const prev = u.res[row.key], r = { t: Date.now() };
            if (!reply) r.why = 'no reply';
            else if (reply[0] === 0x7F) r.nrc = reply[2];
            else {
                r.ok = 1; r.b = hexs(reply);
                // how long this identifier's reply is: what lets it share a request with others
                if (reply[0] === 0x62 && row.e.sid === 0x22) (u.len || (u.len = {}))[row.e.id] = reply.length - 3;
            }
            if (!u.demo && (row.key === 'OBD 70' || row.key === 'OBD 5E' ||
                (row.key === 'OBD 33' && B57.matches(u)))) {
                r.direct = B57.direct(row.e.id, reply);
                if (r.direct.why && r.ok) { delete r.ok; r.why = r.direct.why; }
                if (row.key === 'OBD 70' && (!prev || !prev.direct || prev.direct.why !== r.direct.why)) {
                    log.info('DDE 70 BP_A_ACT: ' + (r.direct.why || r.direct.n + ' kPa') +
                        (reply && reply.length === 12 ? ', mask=' + hex(reply[2]) + ', status=' + hex(reply[11]) : ''));
                }
            }
            readCount++;
            if (state(prev) !== state(r)) u.ver++;
            u.res[row.key] = r;
            if (r.ok) countFeed(u, row);
            if (r.ok && !u.demo && row.kind === 'obd' && ui.isVisible('MAIN')) cadence.feed(row.key.replace(' ', ''), r.t);
            changed();
        }
        const valuesOf = (u, row) => {
            const r = u.res[row.key];
            if (!r || !r.ok || !r.b || !G32.fresh(r, Date.now(), 15000)) return null;
            if (!r.vals) r.vals = decode(row.e, r.b.split(' ').map((x) => parseInt(x, 16)), enumsOf(u, row));
            return r.vals;
        };

        async function ask(u, sid, id, e) {
            if (u.demo) { await sleep(40); return DEMO.reply(u.addr, sid, id, e ? need(e) : 1, e); }
            if (sid === 0x22) return link.read(u.addr, id);
            return link.physical(u.addr, sid, [id], 1500, (r) => (r[0] === sid + 0x40 && r[1] === id) || (r[0] === 0x7F && r[1] === sid));
        }

        /** OBD service 01 asks which PIDs the engine unit has before any of them (bit maps 00, 20, 40 ...) */
        async function obdSupport(u) {
            try {
                const complete = await G32.probePids(u, base => ask(u, 0x01, base, null));
                const have = u.obd || [];
                log.info('unit ' + hex(u.addr) + ': OBD-II PIDs ' + (have.length ? have.map((p) => hex(p)).join(' ') : 'none') +
                    (complete ? '' : ' (partial, retry pending)'));
            } finally { u.ver++; changed(); }
        }

        async function readRow(u, row) {
            if (row.kind === 'obd' && (!u.obd || u.obdRetry) && !(Date.now() < u.obdRetry)) await obdSupport(u);
            if (!obdSupported(u, row)) return;
            const reply = await ask(u, row.e.sid, row.e.id, row.e);
            if (reply === undefined) return;            // cancelled before it was sent (screen left, new scan)
            if (!u.demo && link.silent(u.addr)) { u.silent = true; changed(); }
            if (row.kind === 'b57') {
                if (!u.b57) u.b57 = {};
                u.b57[row.key] = B57.sample(row, reply, Date.now());
                if (u.b57[row.key].ok && !u.demo && ui.isVisible('MAIN')) cadence.feed(row.key, Date.now());
                readCount++;
                changed();
            } else record(u, row, reply);
        }

        /**
         * Several identifiers of one unit in one request: each answered one recorded on its own; a reply that
         * is refused or doesn't add up three times sends this unit back to one identifier a request.
         */
        async function readRows(u, rows) {
            if (rows.length === 1) return readRow(u, rows[0]);
            const ids = rows.map((r) => r.e.id);
            let reply;
            if (u.demo) { await sleep(40); reply = DEMO.replyMany(u.addr, ids, rows.map((r) => need(r.e)), rows.map((r) => r.e)); } else reply = await link.readMany(u.addr, ids, 1500);
            if (reply === undefined) return;
            if (!u.demo && link.silent(u.addr)) { u.silent = true; changed(); }
            const parts = split(reply, u.len);
            if (!parts) {
                u.multiFails = (u.multiFails || 0) + 1;
                if (u.multiFails >= 3 || (reply && reply[0] === 0x7F)) {
                    u.multi = false;
                    log.info('unit ' + hex(u.addr) + ': one identifier a request (' + (reply ? hexs(reply.slice(0, 3)) : 'no reply') + ')');
                }
                return;
            }
            if (u.multi !== true) { u.multi = true; log.info('unit ' + hex(u.addr) + ': up to ' + MAX_DIDS + ' identifiers a request'); }
            rows.forEach((row) => {
                if (parts[row.e.id]) record(u, row, parts[row.e.id]);
                else (u.noBatch || (u.noBatch = {}))[row.key] = 1;      // left out of the reply: on its own from now on
            });
        }
        const batchable = (u, row) => row.kind !== 'b57' && u.multi !== false && row.e.sid === 0x22 && u.len && u.len[row.e.id] != null
            && !(u.noBatch && u.noBatch[row.key]) && state(u.res[row.key]) === 'ok';

        // live: the values in sight in turn, those of one unit together; none asked again within 250 ms,
        // one that didn't answer within 5 s (each wait for it holds the link up to 1.5 s), one refused as
        // missing within 30 s (it may answer in another state)
        // (fg: this app's screen is shown; else the widget's values, each asked again after 500 ms at the soonest)
        let liveNext = 0;
        function liveJob(fg) {
            const pg = fg ? current() : null, its = fg ? itemsOf(pg) : widgetItems();
            // what is shown: [unit, rows to ask] (a screen, the widget: each value from its own unit; a list: its rows in sight)
            const rowAsks = (u, r) => (r.header || r.sig ? [] : r.useful ? usefulRows(u, r.useful) : [r]);
            const shown = its.length ? its.filter((x) => x.unit).map((x) => [x.unit, x.useful ? usefulRows(x.unit, x.useful) : x.row ? [x.row] : []])
                : pg && pg.group === 'engine' && pg.hero ? [[engineUnit(), engineView().filter((r) => (r.kind === 'b57') || (r.kind === 'obd' && ['OBD 05', 'OBD 0C', 'OBD 42', 'OBD 10'].indexOf(r.key) >= 0))]]
                : pg && pg.group === 'energy' ? shownRows(pg).filter((r) => r.unit).map((r) => [r.unit, rowAsks(r.unit, r)])
                    : pg && pg.unit && !pg.unit.sig && !pg.hero ? shownRows(pg).map((r) => [r.unit || pg.unit, rowAsks(r.unit || pg.unit, r)]) : [];
            // Do not compete with healthy CDS subscriptions for the same readings.
            const overview = pg && (pg.dashboard || pg.group === 'engine' && pg.hero);
            if (overview && !sigDemo()) {
                const at = Date.now(), u = engineUnit();
                const needBackup = (id, age) => {
                    const sample = signalPick(SIG.ITEMS[id]);
                    return !sample || !G32.fresh(sample.x, at, age) || SIG.value(SIG.ITEMS[id], sample.s, sample.x.v).bad;
                };
                const rpm = needBackup('rpm', 1000), coolant = needBackup('coolant', 10000);
                if (pg.dashboard && dashActive() && (rpm || coolant)) {
                    shown.push([u, rowsOf(u).filter(r => r.kind === 'obd' && maybe(u,r) &&
                        ((rpm && r.key === 'OBD 0C') || (coolant && r.key === 'OBD 05')))]);
                }
                shown.forEach(pair => {
                    pair[1] = pair[1].filter(r => (r.key !== 'OBD 0C' || rpm) && (r.key !== 'OBD 05' || coolant));
                });
            }
            // Only the identified B57 engine overview requests boost. Fuel is shared by the pump.
            // readRow checks the support bitmap again before transmission.
            if (!sigDemo()) {
                const u = engineUnit();
                const direct = pg && pg.group === 'engine' && pg.hero && B57.matches(u) && dashActive();
                if (direct && maybe(u, B57.boostRow) && !B57.reading(u,0x70,Date.now()).unsupported) {
                    const ambient = rowsOf(u).find(r => r.key === 'OBD 33');
                    if (ambient && maybe(u, ambient)) {
                        shown.push([u, [ambient], 5000]);
                        shown.push([u, [B57.boostRow], 1500]);
                    }
                }
                const backup = flow.lph(Date.now()) === null && fuelShown() && (fg || widgetOn());
                if (u.index && !B57.matches(u) && (backup || tripsNeedDme())) {
                    const d = dmeFuel();
                    if (d) shown.push([d.u, d.rows, 1000]);
                }
            }
            const todo = [], seen = {}, age = fg ? 250 : 500;
            shown.forEach(([u, rows, every]) => {
                if (u.silent) return;
                rows.forEach((row) => {
                    if (row.kind === 'obd' && !obdSupported(u, row) &&
                        ((!u.obdRetry && u.obd) || Date.now() < u.obdRetry)) return;
                    const id = u.addr + ':' + row.key;
                    if (seen[id]) return;
                    seen[id] = 1;
                    const r = u.res[row.key];
                    if (row.kind === 'b57') {
                        if (!B57.matches(u) || !B57.due(u.b57 && u.b57[row.key], Date.now())) return;
                    } else {
                        const normal = overview && row.kind === 'obd' ? G32.obdInterval(row.key) : age;
                        const delay = state(r) === 'absent' ? 30000 : r && !r.ok ? 5000 : every || normal;
                        if (r && G32.fresh(r, Date.now(), delay)) return;
                    }
                    todo.push({ u, row });
                });
            });
            if (!todo.length) return null;
            liveNext = (liveNext + 1) % todo.length;
            const first = todo[liveNext], rows = [first.row];
            for (let k = 1; k < todo.length && rows.length < MAX_DIDS && batchable(first.u, first.row); k++) {
                const x = todo[(liveNext + k) % todo.length];
                if (x.u === first.u && batchable(x.u, x.row)) rows.push(x.row);
            }
            return { u: first.u, rows };
        }
        function sweepJob() {
            if (!sweep) return null;
            const u = sweep.u;
            if (u.silent) { endSweep('stopped: ' + unitName(u) + ' stopped answering (ignition on?)'); return null; }
            while (sweep.i < sweep.rows.length) {
                const row = sweep.rows[sweep.i++];
                if (row.kind === 'obd' && u.obd && !obdSupported(u, row)) continue;
                return { u, row, sweep: true };
            }
            endSweep('');
            return null;
        }
        function save(u) {
            try {
                const res = {};
                Object.keys(u.res).forEach((k) => { const r = u.res[k]; res[k] = r.ok ? { ok: 1, b: r.b, t: r.t } : r.nrc !== undefined ? { nrc: r.nrc, t: r.t } : { why: r.why, t: r.t }; });
                fs.writeFileSync(scanFile(u), JSON.stringify({ at: Date.now(), addr: u.addr, index: u.index, variant: u.variant, sgbd: u.sgbd, demo: !!u.demo, obd: u.obd, res }));
            } catch (e) { log.warn('save scan: ' + e); }
        }
        function startSweep(u) {
            const seen = {}, rows = rowsOf(u).filter((row) => { if (seen[row.key]) return false; seen[row.key] = 1; return true; });
            sweep = { u, rows, i: 0, at: Date.now() };
            u.silent = false; link.wake(u.addr);
            log.info('read all: ' + unitName(u) + ' (' + (u.sgbd || 'no catalog') + '), ' + rows.length + ' identifiers');
            u.msg = ''; changed();
        }
        function endSweep(why) {
            if (!sweep) return;
            const u = sweep.u, n = sweep.rows.filter((r) => state(u.res[r.key]) === 'ok').length;
            log.info('read all ' + unitName(u) + ': ' + (why || 'done') + ', ' + n + ' answer, ' + Math.round((Date.now() - sweep.at) / 1000) + ' s');
            u.msg = why ? 'Read all ' + why : 'Read all done: ' + n + ' of ' + sweep.rows.length + ' answer';
            save(u);
            sweep = null;
            buttons(); changed();
        }

        // how fast it reads, every 30 s while shown (to the log, data/live_data.log)
        let statLast = { sent: 0, ms: 0, timed: 0, reads: 0, busy: 0, miss: 0, refused: 0 };
        setInterval(() => {
            const intervals = cadence.flush();
            if (intervals) log.info('visible samples count/mean-ms/max-ms: ' + intervals);
            const st = link.stats, sent = st.sent - statLast.sent, timed = st.timed - statLast.timed, reads = readCount - statLast.reads, bz = link.busy - statLast.busy;
            const miss = st.missed - statLast.miss, refused = refusedCount - statLast.refused;
            if (sent || reads) {
                log.info('reading: ' + sent + ' requests, ' + reads + ' values in 30 s' + (timed ? ', replies in ' + Math.round((st.ms - statLast.ms) / timed) + ' ms on average' : '')
                    + (bz ? ', transport busy ' + bz + ' times' : '') + (refused ? ' (' + refused + ' given up)' : '') + (miss ? ', ' + miss + ' without an answer' : ''));
            }
            statLast = { sent: st.sent, ms: st.ms, timed: st.timed, reads: readCount, busy: link.busy, miss: st.missed, refused: refusedCount };
        }, 30000);

        // Only while the overview is visible, in the same serial pump as engine and unit reads.
        const dashActive = () => ui.isVisible('MAIN') && (current().dashboard || (current().group === 'engine' && current().hero)) && !busy && !sweep &&
            !useDemo() && phase === 'done' && (carState == null ? engineOn() : [7, 8, 10].includes(carState));
        async function readDashboard(task) {
            let reply;
            try {
                reply = await link.read(task.addr, task.did, 1500);
            } catch (e) {
                dashDiag.accept(task, null, Date.now());
                throw e;
            }
            const active = dashActive();
            dashDiag.accept(task, active ? reply : undefined, Date.now());
            if (active && reply !== undefined) {
                if (reply && reply[0] === 0x62) cadence.feed(hex(task.did, 4), Date.now());
                const u = units.find(x => x.addr === task.addr);
                if (u && link.silent(task.addr)) u.silent = true;
                readCount++;
                changed();
            }
        }
        // One job, regardless of how many views consume the rate. An AUTOSTART
        // with hidden MAIN must not depend on a functional scan of all ECUs.
        function wantsFuel() {
            if (busy || sweep || !fuelRunning()) return false;
            const pg = ui.isVisible('MAIN') && current();
            return tripsOn() || (pg && (pg.dashboard || pg.group === 'engine' && pg.hero)) || fuelShown();
        }
        async function readFuel(u, epoch) {
            const current = () => epoch === fuelEpoch && u === engineUnit() && wantsFuel();
            if (!u.index) {
                identifyAt = Date.now();
                const reply = await link.read(0x12, 0xf150, 1500);
                if (!current() || !reply) return;
                if (!B57.fuelIdentity(reply)) {
                    // A positively identified different engine retains the existing OBD path.
                    if (reply.length === 6 && reply[0] === 0x62 && reply[1] === 0xf1 && reply[2] === 0x50) {
                        const id = hex((reply[3] << 16) | (reply[4] << 8) | reply[5], 6);
                        if (id !== '0F1FE8') { soloDme = makeUnit(0x12, id, false); relayout(); }
                    }
                    return;
                }
                const identified = makeUnit(0x12, '0F1FE8', false);
                if (!B57.matches(identified)) return;
                soloDme = identified;
                log.info('fuel: D83BX7C0 confirmed by F150');
                relayout();
                return;
            }
            const row = B57.fuelRow;
            let reply;
            try { reply = await link.read(u.addr, row.e.id, 1500); }
            catch (e) {
                if (current()) {
                    if (!u.b57) u.b57 = {};
                    u.b57[row.key] = B57.sample(row, null, Date.now());
                    changed();
                }
                throw e;
            }
            if (!current() || reply === undefined) return;
            const now = Date.now(), sample = B57.sample(row, reply, now);
            if (sample.ok && !u.loggedFuel) {
                log.info('DDE 4456: first valid fuel rate ' + sample.n.toFixed(2) + ' l/h');
                u.loggedFuel = true;
            }
            if (!u.b57) u.b57 = {};
            u.b57[row.key] = sample;
            if (link.silent(u.addr)) u.silent = true;
            if (sample.ok && ui.isVisible('MAIN')) cadence.feed(row.key, now);
            readCount++;
            changed();
        }
        function fuelDue(u) {
            if (u.silent || u.demo || link.available === false || !wantsFuel()) return false;
            if (!u.index) return u === soloDme && !units.length && link.available &&
                (identifyAt === null || Date.now() < identifyAt || Date.now() - identifyAt >= 15000);
            return B57.matches(u) && B57.due(u.b57 && u.b57[B57.fuelRow.key], Date.now(), 1000, 3000);
        }
        // One request at a time, including hidden trip recording.
        let jobs = 0, dashboardBurst = 0;
        (async function pump() {
            for (;;) {
                let job = null;
                try {
                    const fg = ui.isVisible('MAIN');
                    if (!paused && (fg || widgetOn() || tripsNeedDme()) && !busy) {
                        jobs++;
                        const engine = engineUnit();
                        if (fuelDue(engine)) { await readFuel(engine, fuelEpoch); continue; }
                        if (fg && dashActive()) {
                            if (dashboardBurst >= 2 && current().group === 'engine') job = liveJob(true);
                            const task = !job && dashDiag.next(units, Date.now());
                            if (task) { dashboardBurst++; await readDashboard(task); continue; }
                        }
                        dashboardBurst = 0;
                        // Read all goes first, with the values in sight in between every few; else the widget's and the trip computer's only
                        if (!job) job = fg ? (jobs % 4 && sweepJob()) || liveJob(true) || sweepJob() : liveJob(false);
                    }
                    if (!job) { await sleep(40); continue; }
                    if (job.rows) await readRows(job.u, job.rows); else await readRow(job.u, job.row);
                    if (!fg) await sleep(150);
                    if (job.sweep && sweep && sweep.i % 200 === 0) save(job.u);
                } catch (e) {
                    // the transport still busy after its retries (another app has it): counted, tried again soon
                    if (/transport refused/.test(e && e.message)) { refusedCount++; await sleep(100); continue; }
                    log.warn('read ' + (job ? hex(job.u.addr) + ' ' + (job.rows || [job.row]).map((r) => r.key).join(',') : '') + ': ' + e);
                    await sleep(500);
                }
            }
        })();

        /* ---------- Scan units ---------- */
        const scanDelays = [1500, 3000, 6000];
        let autoTimer = null, attempts = 0, scanEpoch = 0;
        function resetAuto() {
            if (autoTimer !== null) clearTimeout(autoTimer);
            autoTimer = null;
            attempts = 0;
            scanEpoch++;
        }
        function maybeAuto() {
            if (busy || sweep || autoTimer !== null || units.length || attempts >= scanDelays.length ||
                !settings.get('autoScan') || !ui.isVisible('MAIN')) return;
            // TASU can become available after the queue timeout on a cold start.
            // Wait locally for up to 12 seconds without taking a queue ticket.
            let checksLeft = 24;
            autoTimer = setTimeout(function whenReady() {
                autoTimer = null;
                if (busy || sweep || units.length || !settings.get('autoScan') || !ui.isVisible('MAIN')) return;
                if (!useDemo() && !link.available) {
                    if (checksLeft-- > 0) autoTimer = setTimeout(whenReady, 500);
                    else { log.warn('auto scan: TASU unavailable'); changed(); }
                    return;
                }
                attempts++;
                log.info('auto scan ' + attempts + '/' + scanDelays.length);
                runScan(true);
            }, scanDelays[attempts]);
            changed();
        }
        function scanUnits() {
            if (busy) return;
            resetAuto();
            return runScan(false);
        }
        async function runScan(auto) {
            if (busy) return;
            const epoch = scanEpoch;
            const currentScan = () => epoch === scanEpoch && ui.isVisible('MAIN');
            let retry = false;
            busy = true; phase = 'scanning'; msg = 'Asking every control unit...';
            resetFuel();
            identifyAt = null;
            dashDiag.reset();
            if (sweep) endSweep('stopped');
            link.cancel(); link.wake();
            buttons(); changed();
            try {
                const demo = useDemo();
                let found = new Map();
                if (demo) {
                    for (const [a, idx] of DEMO.UNITS) { await sleep(120); found.set(a, idx); msg = 'Asking every control unit... ' + found.size; changed(); }
                } else {
                    found = (await link.discover()) || new Map();
                    if (!found.size && !auto && currentScan()) {
                        // nothing to the request to all units: ask the addresses a car has, one by one
                        log.info('22 F1 50 to all units: no answer - asking each address');
                        const addrs = Object.keys(ECU).map(Number);
                        for (let i = 0; i < addrs.length && currentScan(); i++) {
                            msg = 'Asking control unit ' + (i + 1) + ' of ' + addrs.length + '...'; changed();
                            const r = await link.read(addrs[i], 0xF150, 1200);
                            if (r) found.set(addrs[i], r[0] === 0x62 && r.length >= 6 ? hex(((r[3] << 16) | (r[4] << 8) | r[5]) >>> 0, 6) : '');
                        }
                        link.wake();
                    }
                }
                if (!currentScan() || demo !== useDemo()) return;
                if (auto && !found.size) {
                    retry = true;
                    phase = 'error'; msg = 'Блоки не ответили';
                    log.warn('auto scan: no units');
                    return;
                }
                units = Array.from(found.keys()).sort((a, b) => a - b).map((a) => makeUnit(a, found.get(a), demo));
                soloDme = null;
                demoUnits = demo;
                units.forEach((u) => { u.silent = false; log.info('unit ' + hex(u.addr) + ': SGBD index ' + (u.index || 'none') + ' -> ' + (u.variant || 'unknown type') + (u.sgbd ? ', catalog ' + u.sgbd + (u.closest ? ' (closest)' : '') + (catalog(u.sgbd).builtin ? ' (built in)' : '') : '')); });
                try { fs.writeFileSync(UNITS_FILE, JSON.stringify({ at: Date.now(), demo, units: units.map((u) => ({ addr: u.addr, index: u.index, variant: u.variant })) })); } catch (e) { log.warn('save units: ' + e); }
                msg = units.length ? units.length + ' ' + plural(units.length, 'control units answered', 'control units answered') : 'No control unit answered - ignition on?';
                phase = 'done';
            } catch (e) {
                if (!currentScan()) return;
                retry = auto && /^G32_QUEUE_(TIMEOUT|BUSY|OFFLINE|REVOKED|EAGAIN|ECONNREFUSED|ENOENT)$/.test(e && e.message);
                log.warn('scan units: ' + e);
                phase = 'error'; msg = 'Scan failed: ' + e.message;
            } finally {
                busy = false; cursor = 0;
                if (epoch !== scanEpoch) { phase = units.length ? 'done' : 'idle'; msg = ''; }
                if (retry || epoch !== scanEpoch) maybeAuto();
                relayout(); buttons();
            }
        }

        /* ---------- the knob, where the kit doesn't run the screen (Browse) ---------- */
        let browsing = false, touched = 0, knobPos = null, pressed = false, pushed = null, gateT = 0, knobSeen = false;
        const PUSHES = { NORD_KURZ_GEDRUECKT: 'N', NORD_LANG_GEDRUECKT: 'N', OST_KURZ_GEDRUECKT: 'E', OST_LANG_GEDRUECKT: 'E',
            SUED_KURZ_GEDRUECKT: 'S', SUED_LANG_GEDRUECKT: 'S', WEST_KURZ_GEDRUECKT: 'W', WEST_LANG_GEDRUECKT: 'W' };
        const PUSH_NUM = { 1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S', 10: 'W', 11: 'W' };
        function browse(on) {
            if (browsing === on) return;
            browsing = on; touched = Date.now(); knobPos = null;
            if (!on && inline) { if (inline.title === 'Fuel price') inline.back(); dropInline(); }      // (the price is kept)
            if (ctx.controller) ctx.controller.grab(on);
            log.info(on ? 'browsing with the knob' : 'browsing ended');
            buttons(); changed();
        }
        function move(d) {
            if (inline) { inline.move(d); changed(); return; }
            const pg = current();
            if (pg.group === 'hunter') { hunterTab.move(pg.p, d > 0 ? 1 : -1); changed(); return; }
            if (pg.screen) { cursor = Math.max(0, Math.min(SCR.layout(pg.screen.layout).slots.length - 1, cursor + d)); changed(); return; }
            if (pg.group === 'units' && !pg.unit) {
                const l = pages(), same = (x) => x.group === 'units' && !x.unit;
                const count = (p) => Math.max(0, Math.min(CARDS, units.length - p.p * CARDS));
                cursor += d;
                while (cursor >= count(current()) && page < l.length - 1 && same(l[page + 1])) { cursor -= Math.max(1, count(current())); page++; }
                while (cursor < 0 && page > 0 && same(l[page - 1])) { page--; cursor += Math.max(1, count(current())); }
                cursor = Math.max(0, Math.min(Math.max(0, count(current()) - 1), cursor));
                changed(); return;
            }
            if (!pg.unit && pg.group !== 'trips' && pg.group !== 'energy') return;
            if (pg.group === 'trips') { turnPage(d > 0 ? 1 : -1); return; }
            // a list: row by row, on into the group's next / previous page
            const l = pages(), same = (x) => x.group === pg.group && x.unit === pg.unit;
            cursor += d;
            while (cursor >= listRows(current()).length && page < l.length - 1 && same(l[page + 1])) { cursor -= Math.max(1, listRows(current()).length); page++; }
            while (cursor < 0 && page > 0 && same(l[page - 1])) { page--; cursor += Math.max(1, listRows(current()).length); }
            cursor = Math.max(0, Math.min(listRows(current()).length - 1, cursor));
            changed();
        }
        function press() {
            if (inline) { inlineDone(inline.press()); return; }
            const pg = current();
            if (pg.dashboard) { turnPage(1); return; }
            if (pg.group === 'hunter') { hunterTab.press(pg.p); changed(); return; }
            if (pg.screen) { openGauge(cursor); return; }                                          // a gauge: choose its value
            if (pg.group === 'units' && !pg.unit) { const u = orderedUnits()[pg.p * CARDS + cursor]; if (u) goUnit(u); return; }
            if (pg.group === 'trips' && pg.p === 1) openPrice();
            // on one of this drive's totals: they start again
            if (pg.group === 'engine') { const r = listRows(pg)[cursor]; if (r && r.useful && isTotal(r.useful)) driveReset('by hand', true); }
        }
        function push(dir) {
            if (inline) { if (dir === 'W') inlineDone(inline.back()); return; }
            const l = pages();
            if (dir === 'N' || dir === 'S') { page = (page + (dir === 'S' ? 1 : l.length - 1)) % l.length; cursor = 0; buttons(); changed(); return; }
            // left / right: the next / previous tab
            const keys = tabKeys.length ? tabKeys : ['gauges'], i = keys.indexOf(groupOf(current()));
            openTab((i + (dir === 'E' ? 1 : keys.length - 1)) % keys.length, true);
        }
        function knob(v) {
            if (!v || !browsing || !ui.isVisible('MAIN')) return;
            const p = v.frontRotaryEncoderPushButton, dfl = v.frontRotaryEncoderDeflection, pos = v.frontRotaryEncoderOperation;
            if (p === 'SIGNAL_UNGUELTIG' || p === 15) return;
            if (!knobSeen) { knobSeen = true; log.info('knob: live'); }
            touched = Date.now();
            if (typeof pos === 'number') {
                if (knobPos !== null) {
                    const d = ((pos - knobPos + 32768) & 0xffff) - 32768;
                    if (d && Math.abs(d) <= 64) move(d);
                }
                knobPos = pos;
            }
            const isPressed = p === 1 || p === 2 || p === 'DREHGEBER_KURZ_GEDRUECKT' || p === 'DREHGEBER_LANG_GEDRUECKT';
            if (isPressed && !pressed) press();
            pressed = isPressed;
            const dir = typeof dfl === 'number' ? PUSH_NUM[dfl] : PUSHES[dfl];
            if (dir && dir !== pushed) push(dir);
            pushed = dir || null;
        }
        if (ctx.controller && ctx.controller.onInput) ctx.controller.onInput((v) => { gateT = Date.now(); knob(v); });
        // without the controller gate the car's own controller messages still come (the HMI acts on them too)
        ctx.signals.watch('de.bmw.infotainment.controlelements.FrontCCU', '1', {
            statusRotaryEncoderState: (v) => { if (Date.now() - gateT > 1000) knob(v); },
        }, log).then((s) => log.info('controller ' + (s.error ? 'error: ' + s.error : 'subscribed')));
        setInterval(() => { if (browsing && (Date.now() - touched > IDLE_MS || !ui.isVisible('MAIN'))) browse(false); }, 1000);

        /* ---------- the bar's buttons (where the kit runs the screen, the page has them instead) ---------- */
        const readAll = (u) => { if (sweep && sweep.u === u) endSweep('stopped'); else startSweep(u); buttons(); };
        /** Keep the recorder alive behind other pages, without duplicate Hunter watches. */
        function syncReaders() {
            const pg = ui.isVisible && ui.isVisible('MAIN') && current();
            const hunter = !!pg && pg.group === 'hunter' && hunterTab.on();
            const record = tripsOn() && !useDemo() && native();
            if (!record) {
                history.save(true);
                history.data.pending=null;
            }
            if (!hunter) hunterTab.sync(false);
            board.sync(record && (hunter ? 'hunter' : true));
            if (hunter) hunterTab.sync(true);
        }
        function buttons() {
            syncReaders();
            if (!ui.isVisible('MAIN')) return;
            const pg = current();
            ui.text('BTN_ACTION', inline ? 'Done' : pg.dashboard ? 'Следующая страница' : pg.group === 'hunter' ? hunterTab.actionLabel(pg.p) : pg.screen ? 'Layout: ' + SCR.layout(pg.screen.layout).name
                : pg.group === 'trips' ? (tc.price ? 'Fuel price: ' + tc.price.toFixed(2) + ' ' + currency() : 'Set the fuel price')
                    : pg.group === 'units' && pg.unit ? (sweep && sweep.u === pg.unit ? 'Stop reading' : 'Read all') : busy ? 'Scanning...' : 'Scan units');
            ui.text('BTN_BROWSE', browsing ? 'Stop browsing' : 'Browse');
        }
        ui.onClick('BTN_ACTION', () => {
            const pg = current();
            if (inline) { inlineDone(inline.back()); return; }
            if (pg.dashboard) { turnPage(1); return; }
            if (pg.group === 'hunter') { hunterTab.action(pg.p); buttons(); changed(); return; }
            if (pg.screen) { setLayout(pg.screen, SCR.nextLayout(pg.screen.layout)); return; }        // the next layout; its values stay (by position)
            if (pg.group === 'trips') { openPrice(); return; }
            if (pg.group === 'units' && pg.unit) { readAll(pg.unit); return; }
            scanUnits();
        });
        ui.onClick('BTN_PAGE', () => { dropInline(); page = (page + 1) % pages().length; cursor = 0; buttons(); changed(); });
        ui.onClick('BTN_BROWSE', () => browse(!browsing));
        if (ctx.hideButton) ['BTN_ACTION', 'BTN_BROWSE'].forEach((b) => ctx.hideButton(b));

        /* ---------- drawing ---------- */
        const fit = (cv, s, size, max, opt) => fitText(cv, s, size, max, opt);
        let gliding = false;              // a list still gliding to where it was scrolled: draw the next frame too
        const browseNote = (s) => (browsing ? s : null);

        function drawUnits(cv, t, pg) {
            const extra = cv.extra || 0;
            const list = orderedUnits();
            const start = pg ? pg.p * CARDS : 0, slice = list.slice(start, start + CARDS);

            // Frameless editorial header matching 02-params-05-units.png
            cv.text('ПРЯМОЕ ЧТЕНИЕ ЖИВЫХ КАНАЛОВ ПО БЛОКАМ BMW G32', 44, 78, 14, K.C.champagne, { font: 'bold', spacing: 0.9, literal: true });
            const rightTop = busy ? (msg || 'ОПРОС БЛОКОВ...')
                : browsing ? 'ШАЙБА: ВЫБОР · НАЖАТИЕ: ОТКРЫТЬ'
                : list.length ? 'ОБНАРУЖЕНО ЭБУ · ' + list.length + ' · СТР. ' + ((pg ? pg.p : 0) + 1) + '/' + (pg ? pg.n : 1)
                : autoTimer !== null ? 'АВТОМАТИЧЕСКИЙ ОПРОС' : 'НАЖМИТЕ «СКАНИРОВАТЬ БЛОКИ»';
            cv.text(fit(cv, rightTop, 13, 520, { font: 'bold' }), 1554, 78, 13, phase === 'error' ? K.C.ruby : K.C.muted, { align: 'right', font: 'bold', spacing: 0.6, literal: true });

            if (!list.length) {
                const mid = 264 + Math.round(extra * 0.4);
                const hint = autoTimer !== null ? (attempts ? 'Повторный опрос · попытка ' + (attempts + 1) + ' из ' + scanDelays.length : 'Ожидание автоматического опроса')
                    : 'Отсканируйте блоки автомобиля (зажигание включено)';
                cv.text(busy ? 'Сканирование блоков...' : hint, 800, mid, 26, K.C.dim, { align: 'center', literal: true });
                cv.text('Только чтение: идентификация и живые значения, ничего не изменяется.', 800, mid + 38, 18, K.C.muted, { align: 'center', literal: true });
                K.btn(cv, t, 680, mid + 66, 240, 40, busy ? 'Scanning...' : 'Scan units', scanUnits, { key: 'scan', busy, primary: true, size: 17 });
                K.fiberStrip(cv, extra);
                return;
            }

            // Open 3x3 frameless tiles (NO rounded box borders — left accent bar + bottom hairline only)
            const cols = 3, gx = 44, gapX = 34, gapY = 26;
            const cw = Math.floor((1512 - gapX * (cols - 1)) / cols);
            const ch = 104;
            const topY = 104 + Math.round(extra * 0.1);
            slice.forEach((u, i) => {
                const colIdx = i % cols, rowIdx = Math.floor(i / cols);
                const x = gx + colIdx * (cw + gapX);
                const y = topY + rowIdx * (ch + gapY);
                const on = (browsing && i === cursor) || (!browsing && i === 0 && pg && pg.p === 0);
                const active = !u.silent;
                const statusCol = active ? K.C.emerald : K.C.muted;

                if (on && cv.gradientRect) {
                    cv.gradientRect(x, y, cw, ch, [[0, withAlpha(K.C.deepBlue, 0.42)], [1, withAlpha(K.C.royal, 0.08)]]);
                } else if (on) {
                    cv.fillRect(x, y, cw, ch, withAlpha(K.C.deepBlue, 0.25));
                }
                if (on) cv.fillRect(x, y, 4, ch, K.C.ice);
                cv.fillRect(x, y + ch - 1, cw, 1, on ? K.C.ice : withAlpha('#8bd4ff', 0.16));

                const idLine = '0x' + hex(u.addr) + ' · ' + (u.variant || (ECU[u.addr] ? ECU[u.addr].split(' ')[0] : 'ECU')) + (u.index && details() ? ' · ' + u.index : '');
                cv.text(fit(cv, idLine, 14, cw - 150, { font: 'bold' }), x + 18, y + 32, 14, K.C.ice, { font: 'bold', spacing: 0.4, literal: true });

                const cat = u.sgbd ? catalog(u.sgbd) : null;
                const nChan = cat && cat.meta && cat.meta.order ? cat.meta.order.length : 0;
                const statusTxt = !active ? 'НЕТ ОТВЕТА' : nChan ? ('В КАТАЛОГЕ · ' + nChan) : 'ОБНАРУЖЕН';
                cv.text(statusTxt, x + cw - 10, y + 32, 13, statusCol, { align: 'right', font: 'bold', spacing: 0.4, literal: true });

                cv.text(fit(cv, unitTitleRu(u), 24, cw - 28), x + 18, y + 72, 24, active ? K.C.white : K.C.muted, { literal: true });
                if (cv.own) cv.target(x, y, cw, ch, () => goUnit(u), 'unit:' + u.addr);
            });

            // Clean minimal footer bar: Scan + Previous/Next pagination (all 33 ECUs reachable!)
            const fy = 468 + Math.round(extra * 0.65);
            let bx = 44;
            bx += K.btn(cv, t, bx, fy, 0, 32, busy ? 'Scanning...' : 'Scan units', scanUnits, { key: 'scan', busy, size: 15 }) + 10;
            if (pg && pg.n > 1) {
                bx += K.btn(cv, t, bx, fy, 0, 32, 'Previous', () => turnPage(-1), { key: 'units-prev', busy: pg.p === 0, size: 15 }) + 10;
                bx += K.btn(cv, t, bx, fy, 0, 32, 'Next', () => turnPage(1), { key: 'units-next', busy: pg.p === pg.n - 1, size: 15 }) + 10;
            }
            if (busy) {
                const w = 260, x = 1554 - w, f = (Date.now() / 1200) % 1;
                cv.roundRect(x, fy + 12, w, 6, 3, K.C.track);
                cv.roundRect(x + f * (w - 80), fy + 12, 80, 6, 3, K.C.ice);
            } else {
                const range = (start + 1) + '–' + (start + slice.length) + ' из ' + list.length + ' ЭБУ';
                cv.text(range + ' · нажмите на блок для входа', 1554, fy + 21, 13, K.C.muted, { align: 'right', literal: true });
            }
            K.fiberStrip(cv, extra);
        }

        /** a unit's page: its identification, (engine) its OBD-II data, every identifier of its catalog */
        function drawUnit(cv, t, pg) {
            const u = pg.unit, all = view(u), rows = listRows(pg);
            const c = catalog(u.sgbd);
            const title = unitName(u) + (u.variant ? '  ·  ' + u.variant : '');
            let note = u.msg, progress = null;
            if (sweep && sweep.u === u) { progress = sweep.i / sweep.rows.length; note = 'Reading ' + sweep.i + ' / ' + sweep.rows.length; } else if (!note) {
                const ok = all.filter((r) => state(u.res[r.key]) === 'ok').length;
                note = (scrolls ? '' : (pg.p * ROWS + 1) + '-' + Math.min(all.length, pg.p * ROWS + ROWS) + ' ' + translate('of') + ' ' + all.length + '  ·  ') + ok + ' ' + translate('of') + ' ' + all.length + ' ' + translate('read');
                if (details() && c) note += '  ·  catalog ' + c.sgbd + (c.builtin ? ' (built in)' : '') + (u.closest ? ', the closest' : '');
                if (u.silent) note += '  ·  not answering';
            }
            gliding = PAGES.listPanel(cv, t, G, fit, {
                title, note: browseNote('knob: scroll  ·  push up / down: page') || note, progress, details: details(),
                buttons: [{ label: 'All units', run: () => openTab(tabKeys.indexOf('units')), key: 'units' },
                    { label: sweep && sweep.u === u ? 'Stop reading' : 'Read all', run: () => readAll(u), key: 'readall' }],
                rows: rows.map((row) => {
                    const s = state(u.res[row.key]), v = baseValue(u, row);
                    return { name: nameOf(u, row), source: sourceOf(row), text: v.text, dim: v.dim, warn: v.warn, dimName: s === 'absent' || !obdSupported(u, row) };
                }),
                scroll: scrolls ? scrollOf(pg) : null, key: listKey(pg), cursor: browsing ? cursor : -1,
                empty: 'Nothing to show (Settings: Unit pages show)',
            }) || gliding;
        }

        /** Engine: the engine unit's values worth a look */
        function drawEngine(cv, t, pg) {
            const u = engineUnit(), all = engineView(), rows = listRows(pg);
            const items = all.filter((r) => !r.header && !r.sig && r.kind !== 'b57');
            const ok = items.filter((r) => { const x = r.unit || u; return r.useful ? usefulRows(x, r.useful).every((y) => state(x.res[y.key]) === 'ok') : state(x.res[r.key]) === 'ok'; }).length;
            const counts = items.some((r) => r.useful && isTotal(r.useful));
            const note = browseNote('knob: scroll  ·  push up / down: page' + (counts ? '  ·  press on a "this drive" total: reset' : '')) || (u.silent ? 'The engine unit isn\'t answering (ignition on?)'
                : (scrolls || items.length <= ROWS ? '' : translate('page') + ' ' + (pg.p + 1) + ' ' + translate('of') + ' ' + pg.n + '  ·  ') + ok + ' ' + translate('of') + ' ' + items.length + ' ' + translate('values read'));
            gliding = PAGES.listPanel(cv, t, G, fit, {
                title: u.demo ? 'Engine' : B57.matches(u) ? 'B57 · DDE + OBD-II' : 'Двигатель · OBD-II',
                note: u.silent || u.demo || browsing ? note : B57.matches(u) ? '0F1FE8 · D83BX7C0 · только чтение'
                    : u.index ? 'Другой блок · только OBD-II' : 'Для определения DDE откройте «Блоки» · «Сканировать блоки»',
                noteColor: u.silent ? t.warn : null, details: details(),
                buttons: counts ? [{ label: 'Reset drive totals', run: () => driveReset('by hand', true), key: 'drivereset' }] : null,
                rows: rows.map((row) => {
                    if (row.header) return row;
                    if (row.kind === 'b57') return Object.assign({ name: row.name, source: 'DDE ' + row.key },
                        B57.display(row, u.b57 && u.b57[row.key], Date.now(), unitText));
                    if (row.sig) {
                        const it = SIG.ITEMS[row.sig];
                        return Object.assign({ name: row.name.split(' · ')[0], source: sigSource(it), sourceWarn: !!it.q }, sigText(it));
                    }
                    const ru = row.unit || u;
                    // (bank 2's rows are under their own headers: their names as they are)
                    if (row.useful) { const v = usefulValue(ru, row.useful); return { name: row.unit ? row.useful.item.name : bankName(u, row.useful.item), source: (row.unit ? '13:' : '') + usefulSource(ru, row.useful), text: v.text, dim: v.dim, warn: v.warn }; }
                    const v = baseValue(u, row);
                    return { name: nameOf(u, row), source: sourceOf(row), text: v.text, dim: v.dim, warn: v.warn };
                }),
                scroll: scrolls ? scrollOf(pg) : null, key: listKey(pg), cursor: browsing ? cursor : -1,
                empty: u.demo ? 'Loading...' : 'Нет доступных показаний OBD-II',
            }) || gliding;
        }

        function drawEnergy(cv, t, pg) {
            const all = energyView(), rows = listRows(pg);
            const items = all.filter((r) => r.useful);
            const ok = items.filter((r) => usefulRows(r.unit, r.useful).every((x) => state(r.unit.res[x.key]) === 'ok')).length;
            const note = browseNote('knob: scroll  ·  push up / down: page')
                || (scrolls || items.length <= ROWS ? '' : translate('page') + ' ' + (pg.p + 1) + ' ' + translate('of') + ' ' + pg.n + '  ·  ')
                    + ok + ' ' + translate('of') + ' ' + items.length + ' ' + translate('values read');
            gliding = PAGES.listPanel(cv, t, G, fit, {
                title: 'Energy', note, details: details(),
                rows: rows.map((row) => {
                    if (row.header) return row;
                    if (row.note) return { name: row.name, text: row.text, dim: true };
                    const v = usefulValue(row.unit, row.useful);
                    return { name: row.useful.item.name, source: usefulSource(row.unit, row.useful), text: v.text, dim: v.dim, warn: v.warn };
                }),
                scroll: scrolls ? scrollOf(pg) : null, key: listKey(pg), cursor: browsing ? cursor : -1,
                empty: 'No battery or converter values are available',
            }) || gliding;
        }

        function drawSignals(cv, t, pg) {
            const all = sigView(), items = all.filter((r) => r.sig), rows = listRows(pg);
            const n = items.filter((r) => { const v = sigValue(r.sig); return v && !v.bad && !v.stale; }).length;
            const note = browseNote('knob: scroll  ·  push up / down: page') || (!sigSubs && !sigDemo() ? 'connecting...'
                : (scrolls ? '' : translate('page') + ' ' + (pg.p + 1) + ' ' + translate('of') + ' ' + pg.n + '  ·  ') + n + ' ' + translate('of') + ' ' + items.length + ' ' + translate('with a value'));
            gliding = PAGES.listPanel(cv, t, G, fit, {
                title: 'Car signals', note, details: details(),
                rows: rows.map((row) => {
                    if (row.header) return row;
                    const it = row.sig, v = sigText(it);
                    return { name: it.name, source: sigSource(it), sourceWarn: !!(it.q || it.raw), text: v.text, dim: v.dim };
                }),
                scroll: scrolls ? scrollOf(pg) : null, key: listKey(pg), cursor: browsing ? cursor : -1,
                empty: 'Nothing has come from the car yet',
            }) || gliding;
        }

        /** Page 1: BMW trip, history and archive. Page 2: BMW totals and fuel price. */
        /** buttons right of a panel's title; y: the panel's top (each panel's own row, not the first one's) */
        function titleButtons(cv, t, title, list, y) {
            let bx = 42 + cv.textWidth(title, 26, { font: 'bold' }) + 28;
            const by = (y === undefined ? 52 : y) + 10;
            list.forEach((b) => { bx += G.button(cv, t, bx, by, 0, 38, b.label, b.run, b) + 12; });
        }
        /** a trip computer readout ({ value, unit, decimals } in the car's units) in the shown unit */
        const readoutIn = (c) => {
            if (typeof c.value !== 'number') return c.unit ? Object.assign({}, c, { unit: shownUnit(c.unit) }) : c;
            const v = U.shown({ n: c.value, u: c.unit, d: c.decimals });
            return Object.assign({}, c, { value: v.n, unit: v.u, decimals: v.d });
        };
        function drawTrips(cv, t, pg) {
            const now = Date.now(), cu = currency();
            if (pg.p === 1) { drawTotals(cv, t, now, cu); return; }
            const b = board.read(now, useDemo() ? {} : sigLast, tc.price);
            const money = cu === 'RUB' ? 'руб.' : cu;
            // Separate periods: the board computer may have started before
            // this app. Never apply the local rate to the BMW odometer.
            const engine = engineUnit();
            if (!useDemo() && B57.matches(engine)) {
                const rate = currentDde(engine,now);
                const tr = tc.cur, measured = tr && tr.dde;
                const show = (n,u,d) => DASH.fuelText(U,n,u,d);
                cv.text('DDE 4456',44,68,16,K.C.ice,{font:'bold',literal:true});
                cv.text(show(rate.n,'l/h',2),160,69,23,K.C.white,{font:'num',literal:true});
                const speed = realValue('speed');
                const instant = speed && speed.n >= 5 ? rate.n * 100 / speed.n : null;
                cv.text(show(instant,'l/100 km',1),316,69,23,K.C.emerald,{font:'num',literal:true});
                if (measured) {
                    const parts = ['По замерам DDE',show(measured.l,'l',2)];
                    if (!measured.speedGap) {
                        parts.push(show(measured.km,'km',1));
                        const avg = TRIPS.per100(measured.km,measured.l);
                        if (avg !== null) parts.push(show(avg,'l/100 km',1));
                    }
                    if (tc.price) parts.push((tc.price*measured.l).toFixed(cu==='RUB'?0:2).replace('.',',')+' '+money);
                    if (tr.noFuelMs || measured.speedGap) parts.push('есть пропуски');
                    cv.text(parts.join('  ·  '),552,67,17,K.C.champagne,{literal:true});
                }
            }
            const unitsMap = { km: 'км', 'km/h': 'км/ч', 'l/100 km': 'л/100 км', l: 'л' };
            const cells = [
                { label: 'Путь', eye: 'ТЕКУЩИЙ ПУТЬ', value: b.km, unit: 'km', decimals: b.precise ? 1 : 0, col: K.C.ice },
                { label: 'Длительность', eye: 'ВРЕМЯ В ПУТИ', text: b.duration, col: K.C.white },
                { label: 'Средняя скорость', eye: 'СРЕДНЯЯ СКОРОСТЬ', value: b.speed, unit: 'km/h', decimals: 1, col: K.C.emerald },
                { label: 'Средний расход БК', eye: 'СРЕДНИЙ РАСХОД', value: b.avg, unit: 'l/100 km', decimals: 1, col: K.C.champagne },
                { label: 'Топливо · расчёт', eye: 'ТОПЛИВО · РАСЧЁТ', value: b.litres, unit: 'l', decimals: 2, col: K.C.ice },
                { label: 'Стоимость · расчёт', eye: 'СТОИМОСТЬ · РАСЧЁТ', value: b.cost, unit: money, decimals: cu === 'RUB' ? 0 : 2, col: K.C.white }
            ].map(readoutIn);

            // Pure open obsidian KPI row with slanted glowing left blades (matches 02-params-04-trips.png)
            cells.forEach((c, i) => {
                const x = 44 + i * 252;
                const text = c.text || (Number.isFinite(c.value) ? c.value.toFixed(c.decimals).replace('.', ',') : null);
                const unit = text && c.unit ? unitsMap[c.unit] || c.unit : '';
                K.blade(cv, x, 92, 66, text ? c.col : K.C.muted, 3.5);
                const tx = x + 22;
                const size = text ? Math.min(44, Math.floor((202 - cv.textWidth(unit, 16)) * 44 /
                    Math.max(1, cv.textWidth(text, 44, { font: 'num' })))) : 44;
                G.readout(cv, Object.assign({}, t, { text: text ? c.col : K.C.muted, dim: K.C.dim }), tx, 90, {
                    label: c.label, labelSize: 13, text, unit, size
                });
            });

            // Subtle compact status + Totals button + fuel price line
            K.btn(cv, t, 1412, 178, 142, 30, 'Totals', () => turnPage(1), { key: 'totals', size: 15 });
            const msg = useDemo() ? 'В деморежиме штатные данные недоступны' :
                b.conflict ? 'Периоды БК и приборки расходятся. Путь и расчёты скрыты.' :
                b.clusterOnly ? 'Данные приборки. Нет свежих средних значений БК.' :
                !b.hasBoard ? 'Ожидание данных бортового компьютера BMW' :
                b.km === null ? 'Ожидание пути за тот же период' :
                b.avg === null || b.speed === null ? 'Часть средних значений БК недоступна' :
                (b.start ? 'Старт: ' + b.start + ' · ' : '') + (tc.price ? 'Цена топлива ' + tc.price.toFixed(2).replace('.', ',') + ' ' + money + '/л' : 'Задайте цену топлива в итогах');
            if (msg) cv.text(msg, 44, 198, 14, b.conflict ? K.C.amber : K.C.muted, { literal: true });
            const recording = injection.status();
            if (recording) cv.text(recording, 1050, 198, 14, K.C.muted, { literal: true });
            const odoObj = sigValue(SIG.ITEMS.odo);
            const odo = odoObj && !odoObj.bad && !odoObj.stale && !odoObj.raw && Number.isFinite(odoObj.n) ? odoObj.n : null;
            drawHistory(cv, t, G, titleButtons, history.data, cu, changed, odo, U);
            K.fiberStrip(cv, cv.extra || 0);
        }
        function drawTotals(cv, t, now, cu) {
            const extra = cv.extra || 0;
            const title = 'ИТОГИ ПОЕЗДОК BMW';
            K.surface(cv, 24, 48, 1552, 302, 6);
            K.blade(cv, 42, 62, 24, K.C.ice, 4);
            cv.text(title, 58, 83, 22, K.C.white, { font: 'bold', spacing: 0.3, literal: true });
            const bx = 58 + cv.textWidth(title, 22, { font: 'bold', literal: true }) + 24;
            K.btn(cv, t, bx, 56, 0, 34, 'Поездка BMW', () => turnPage(-1), { key: 'trips', size: 17 });
            cv.text('До 30 завершённых поездок и текущая', 1554, 82, 18, K.C.champagne, { align: 'right', literal: true });
            K.hairline(cv, 42, 98, 1516, false);

            const money = cu === 'RUB' ? 'руб.' : cu;
            const totals = HISTORY.totals(history.data, now, cu,
                tripsOn() && !useDemo() && native() ? board.record(now, sigLast, tc.price) : null);
            const fmt = (n, d) => Number.isFinite(n) ? n.toFixed(d).replace('.', ',') : '—';
            const value = (n, u, d) => {
                if (!Number.isFinite(n)) return '—';
                const v = U.shown({ n, u, d });
                return fmt(v.n, v.d);
            };
            const row = (label, x) => [label, String(x.n), value(x.km, 'km', 1), value(x.litres, 'l', 2),
                value(x.avg, 'l/100 km', 1), fmt(x.cost, cu === 'RUB' ? 0 : 2)];
            const rows = [
                row(totals.savedOnly ? 'Текущая · нет данных' : 'Текущая поездка', totals.current),
                row('Последние 5 завершённых', totals.last),
                row('Сегодня', totals.today),
                row('За 7 дней', totals.week),
                row('За 30 дней', totals.month),
                row('Все сохранённые', totals.all)
            ];
            const unit = u => ({ km: 'км', l: 'л', 'l/100 km': 'л/100 км' })[shownUnit(u)] || shownUnit(u);
            const cols = [{ label: 'Период', w: 380 }, { label: 'Поездки', w: 150, align: 'right' },
                { label: 'Путь, ' + unit('km'), w: 220, align: 'right' },
                { label: 'Топливо, ' + unit('l'), w: 226, align: 'right' },
                { label: 'Расход, ' + unit('l/100 km'), w: 242, align: 'right' },
                { label: 'Стоимость, ' + money, w: 286, align: 'right' }];
            G.table(cv, Object.assign({}, t, { dim: K.C.champagne, text: K.C.white }), 48, 108, 1504, cols, rows, { rowH: 34, size: 23, headerSize: 15 });

            K.surface(cv, 24, 364, 1552, 140 + extra, 6);
            K.blade(cv, 42, 378, 22, K.C.emerald, 4);
            cv.text('ЦЕНА ТОПЛИВА', 58, 398, 20, K.C.white, { font: 'bold', spacing: 0.3, literal: true });
            const pbx = 58 + cv.textWidth('ЦЕНА ТОПЛИВА', 20, { font: 'bold', literal: true }) + 24;
            K.btn(cv, t, pbx, 372, 0, 34, 'Изменить', openPrice, { key: 'price', primary: true, size: 17 });
            K.hairline(cv, 42, 412, 1516, false);
            G.readout(cv, Object.assign({}, t, { text: K.C.white, dim: K.C.dim }), 48, 424, {
                text: tc.price ? fmt(tc.price, 2) : 'Не задана',
                unit: tc.price ? money + '/л' : '', size: 54
            });
            K.vline(cv, 496, 422, 68);
            cv.text(totals.savedOnly ? 'Итоги включают последнюю запись. Свежих данных поездки нет.' :
                'Поездки учитываются по дате начала. Архив приложения исключён.', 524, 434, 19, K.C.dim, { literal: true });
            cv.text('Расход за период рассчитан по сумме литров и общему пути.', 524, 464, 19, K.C.dim, { literal: true });
            cv.text(HISTORY.saneTime(now) ? 'Цена сохраняется для каждой поездки. Прочерк означает, что данных недостаточно.' :
                'Проверьте дату МГУ. Расчёт итогов приостановлен.', 524, 494, 19, HISTORY.saneTime(now) ? K.C.muted : K.C.amber, { literal: true });
            K.fiberStrip(cv, extra);
        }

        /** a screen of your own: its gauges (the one chosen marked while browsing) */
        function drawScreen(cv, t, pg) {
            const sc = pg.screen, hint = browsing ? 30 : 0, L = SCR.layout(sc.layout);
            SCR.draw(cv, t, G, L, slotsOf(sc).map(slotData), { x: 24, y: 52, w: 1552, h: 460 - hint }, false, browsing ? cursor : -1, fit);
            // a gauge tapped or pressed: the choice of its value
            if (cv.own) SCR.boxes(L, 24, 52, 1552, 460 - hint, false).forEach((b, i) => cv.target(b.x, b.y, b.w, b.h, () => openGauge(i), 'gauge:' + i));
            if (browsing) cv.text('knob: choose a gauge  ·  press: its value and the layout  ·  push up / down: page', 800, 506, 20, t.dim, { align: 'center' });
        }

        let drawn = -1, drawnAt = 0, btnPage = null, tabKeys = [];
        const groupOf = (x) => x.group;
        /** the next (d 1) or previous (-1) page of the group shown, round (Units: its unit's pages) */
        // the header tab a page is under: Energy's pages follow the Engine's
        const tabOf = (g) => (g === 'energy' ? 'engine' : g);
        function turnPage(d) {
            const l = pages(), pg = current(), idx = [];
            l.forEach((x, j) => { if (tabOf(x.group) === tabOf(pg.group) && (pg.group !== 'units' || x.unit === pg.unit)) idx.push(j); });
            if (idx.length < 2) return;
            page = idx[(idx.indexOf(page) + d + idx.length) % idx.length]; cursor = 0;
            buttons(); changed();
        }
        /** header tab i: its first page; the tab shown: its next page (Units on a unit's page: back to the list) */
        function openTab(i, fromKnob) {
            const key = tabKeys[i], pg = current(), l = pages();
            if (!key) return;
            dropInline();
            if (tabOf(pg.group) === key && !fromKnob) {
                if (key === 'units' && pg.unit) { page = l.findIndex((x) => x.group === 'units' && !x.unit); cursor = 0; buttons(); changed(); return; }
                turnPage(1); return;
            }
            const j = l.findIndex((x) => x.group === key);
            if (j >= 0) { page = j; cursor = 0; buttons(); changed(); }
        }
        if (ctx.onTab) ctx.onTab((i) => { try { openTab(i); } catch (e) { log.warn('tab: ' + e); } });
        // a finger dragged on a list or the controller turned on it (cv.scroll): the list moves
        if (ctx.onScroll) ctx.onScroll((dy) => {
            const pg = current();
            if (!pg.unit && pg.group !== 'energy') return false;
            const s = scrollOf(pg), y = G.clamp(s.y + dy, 0, s.max), moved = y !== s.y;
            s.y = y;
            if (moved) changed();
            return moved;
        });
        if (ctx.onLayout) ctx.onLayout(() => changed());
        let glideUntil = 0, imgAdapterLogged = false, firstFrame = true;
        // The offline PNG preview has no RHMI or visibility events.
        const preview = !ctx.app && !ui.rhmi && !ctx.signals.hasNative;
        async function render(force) {
            if (!preview && !ui.isVisible('MAIN')) return;
            // Let moving instruments settle. Idle screens still refresh freshness, peaks and traces.
            const pg0 = current();
            const clock = Date.now();
            if (pg0.screen && !inline && (clock < drawnAt || drawn !== version || force)) glideUntil = clock + 700;
            if (!force && drawn === version && !busy && !gliding && !(pg0.screen && !inline && clock < glideUntil) && clock >= drawnAt && clock - drawnAt < 1000 && !(pg0.group === 'hunter' && hunterTab.animated(pg0.p)) && !(sweep && pg0.unit === sweep.u)) return;
            drawnAt = Date.now();
            drawn = version;
            gliding = false;
            const t = Object.assign({}, ctx.theme(), { bg: K.C.bg });
            if (cockpitRender.prepare(ctx.display) && !imgAdapterLogged) {
                imgAdapterLogged = true;
                log.info('cockpit-render: MI_IMAGE adapter active');
            }
            const cv = ctx.canvas(W, H).clear(t.bg);
            if (!!cv.own !== scrolls) {
                // the kit runs the screen now, or no longer: lists scroll or are paged; the same list stays shown
                const g = pg0.group, u = pg0.unit;
                scrolls = !!cv.own; pagesCache = null;
                page = Math.max(0, pages().findIndex((x) => x.group === g && x.unit === u && x.screen === pg0.screen));
                cursor = 0;
            }
            const pg = current();
            if (pg !== btnPage) { btnPage = pg; buttons(); }       // the buttons of the page now (also after the knob changed it)
            if (inline) inline.draw(cv, t);
            else if (pg.dashboard) DASH.draw(cv, t, G, dashboardData());
            else if (pg.screen) drawScreen(cv, t, pg);
            else if (pg.group === 'trips') drawTrips(cv, t, pg);
            else if (pg.group === 'signals' && pg.hero) VIEWS.drawSignalsHero(cv, t, G, signalsHeroData(), () => turnPage(1));
            else if (pg.group === 'signals') drawSignals(cv, t, pg);
            else if (pg.group === 'energy') drawEnergy(cv, t, pg);
            else if (pg.group === 'engine' && pg.hero) VIEWS.drawEngineHero(cv, t, G, engineHeroData(), () => turnPage(1), () => { const i = pages().findIndex((x) => x.group === 'energy'); if (i >= 0) { page = i; cursor = 0; buttons(); changed(); } });
            else if (pg.group === 'engine') drawEngine(cv, t, pg);
            else if (pg.group === 'hunter') hunterTab.draw(cv, t, pg.p);
            else if (pg.unit) drawUnit(cv, t, pg);
            else drawUnits(cv, t, pg);
            const pp = (x) => (x.n > 1 ? ' ' + (x.p + 1) + '/' + x.n : '');
            const ppTab = (x) => { const l = pages().filter((y) => tabOf(y.group) === tabOf(x.group)); return l.length > 1 ? ' ' + (l.indexOf(x) + 1) + '/' + l.length : ''; };
            // [this page's tab?, label, key]
            const tabs = [[pg.group === 'gauges', pg.screen || pg.dashboard ? (pg.blank ? 'New screen' : 'Gauges' + pp(pg)) : 'Gauges', 'gauges']];
            if (tripsOn()) tabs.push([pg.group === 'trips', 'Trips', 'trips']);
            tabs.push([pg.group === 'signals', 'Signals' + (pg.group === 'signals' ? pp(pg) : ''), 'signals'],
                [tabOf(pg.group) === 'engine', 'Engine' + (tabOf(pg.group) === 'engine' ? ppTab(pg) : ''), 'engine'],
                [pg.group === 'units', pg.group === 'units' && pg.unit ? unitName(pg.unit).split(' ')[0] + pp(pg) : 'Units' + (pg.group === 'units' && !pg.unit ? pp(pg) : ''), 'units']);
            if (hunterTab.on()) tabs.push([pg.group === 'hunter', 'Hunter' + (pg.group === 'hunter' ? pp(pg) : ''), 'hunter']);
            tabKeys = tabs.map((x) => x[2]);
            const isDemo = (x) => (x.isSig ? !(x.sig && x.sig.tc) && sigDemo() : !!(x.unit && x.unit.demo));      // the trip computer's: always the car's
            const demoNow = pg.group === 'trips' ? false : pg.group === 'hunter' ? hunterTab.demo() : pg.screen ? screenItems(pg.screen).some(isDemo) : pg.group === 'signals' || pg.dashboard ? sigDemo()
                : pg.group === 'energy' ? energyView().some((r) => r.unit && r.unit.demo)
                : pg.unit ? !!pg.unit.demo : demoUnits || (!units.length && useDemo());
            G.frame(cv, t, tabs.map((x) => x[1]), Math.max(0, tabs.findIndex((x) => x[0])),
                [demoNow && { text: 'DEMO' }, browsing && { text: 'KNOB', color: 'accent' }]);
            await ui.image('MAIN_GFX', cv);
            if (firstFrame) { firstFrame = false; log.info('first frame done'); }
        }

        /* ---------- home-screen widget: the screen Settings names ---------- */
        // big widget: a picture of its gauges (the HMI crops about 5 % of each edge, app.json startWidget.safe
        // keeps clear of that); small one: its values as the layout's text lines (it shows no picture)
        const wrec = {}, wcan = {}, wtext = {}, wlast = {};
        const wvalue = (d) => (G.isNum(d.n) ? SCR.numText(d) + (d.u ? ' ' + d.u : '') : d.text);
        function widgetCells(inst, sc) {
            const on = !inst.big, list = on && sc ? slotsOf(sc).map(slotData).filter((d) => !d.empty) : [];
            // one short line per text cell (each shows about 20 characters)
            const line = (d) => { if (!d) return ''; const v = wvalue(d); return SCR.short(d.name).slice(0, Math.max(4, 21 - v.length)) + ' ' + v; };
            const first = list[0], frac = first && !first.noFraction && G.isNum(first.n) ? G.clamp((first.n - first.sc.min) / (first.sc.max - first.sc.min), 0, 1) : null;
            const cells = {
                Title: [on ? translate('Live Data') : '', 'Text'],
                TextRecordings: [on ? (sc ? line(list[0]) : 'Make a screen in the app') : '', 'Text'],
                TextCam: [on ? line(list[1]) : '', 'Text'],
                TimeElapsed: [on ? line(list[2]) : '', 'Text'],
                TimeRemaining: [on ? line(list[3]) : '', 'Text'],
                ProgressbarVisible: [on && frac !== null, 'Bool'],
                // the layout's progress bar takes a share 0..1 (a percentage showed it full at any value)
                Progress: [on && frac !== null ? Math.round(frac * 100) / 100 : 0, 'Float'],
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
            // one out of sight: again every few seconds only (in case the HMI's "shown" never comes)
            if (!inst.visible && Date.now() - (wlast[inst.spawnId] || 0) < 3000) return null;
            wlast[inst.spawnId] = Date.now();
            const sc = widgetScreen();
            widgetCells(inst, sc);
            if (!inst.big) return null;
            const sw = ctx.spec.startWidget || {}, [w, h] = sw.size || [384, 256], key = w + 'x' + h;
            const scale = sw.scale || 1, rec = (wrec[key] || (wrec[key] = new Recorder(w, h, { textScale: scale }))).reset(), t = ctx.theme();
            const box = SCR.widgetBox(w, h, sw.safe, settings.get('widgetFit'));      // clear of the edges the HMI crops and fades
            if (sc) SCR.draw(rec, t, G, SCR.layout(sc.layout), slotsOf(sc).map(slotData), box, true, -1, fit);
            else {
                const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
                rec.text(translate('Live Data'), cx, cy - 6, 30, t.text, { align: 'center', font: 'bold' });
                rec.text(fit(rec, screens.length ? 'No Gauges ' + settings.get('widget') + ' (Settings)' : 'Make a screen in the app first', 16, box.w), cx, cy + 24, 16, t.text, { align: 'center' });
            }
            const cv = (wcan[key] || (wcan[key] = new ScaledCanvas(w, h, scale))).clear([0, 0, 0, 0]);
            play(rec.words(), cv);
            return cv.canvas;
        }
        if (ctx.widget) {
            ctx.widget.loop(() => settings.get('widgetFps') || 8, renderWidget);
            ctx.widget.onChange((why) => { if (why === 'resized' || why === 'placed') Object.keys(wtext).forEach((k) => delete wtext[k]); });
            // a tap opens the app (kit/mgu.js): on the widget's screen
            ctx.widget.onTap(() => {
                const i = pages().findIndex((x) => x.screen && x.screen === widgetScreen());
                if (i >= 0) { page = i; cursor = 0; dropInline(); changed(); }
            });
        }

        var loop = ctx.loop('MAIN', 4, () => render(false));
        const redraw = () => { changed(); setTimeout(changed, 600); };
        ui.onVisible((name, on) => {
            if (name !== 'MAIN') return;
            if (on) { maybeAuto(); redraw(); buttons(); } else { resetAuto(); history.save(true); if (tc.ver !== tcSaved) saveTrips(); link.cancel(); browse(false); syncReaders(); }
        });
        if (ui.onFocus) ui.onFocus((name, on) => { if (name === 'MAIN' && on) redraw(); });
        if (ui.isVisible('MAIN')) maybeAuto();
        settings.onChange((key) => {
            if (key === 'demo' || key === 'trips') { resetFuel(); identifyAt = null; }
            if (key === 'currency') { tc.setCurrency(currency()); saveTrips(); }
            if (key === 'demo') {
                resetAuto();
                link.cancel();
                dashDiag.reset();
                if (sweep) endSweep('stopped');
                units = []; soloDme = soloSlave = null; demoUnits = useDemo();
                ranges.clear(); peaks.clear(); traces.clear();
                phase = 'idle'; msg = ''; page = 0;
            }
            if (key === 'autoScan') resetAuto();
            if (key === 'autoScan' || key === 'demo') maybeAuto();
            // the ranges, peaks and traces so far are in the unit shown before
            if (UNITS.KEYS.indexOf(key) >= 0) { ranges.clear(); peaks.clear(); traces.clear(); }
            if (key === 'hunter' || key === 'advanced' || key === 'demo' || key === 'trips') { pagesCache = null; syncReaders(); }
            relayout();
        });
        // Subscribe immediately even on AUTOSTART. The loop will deliver the
        // first frame when MAIN actually opens, including widget entry.
        syncReaders();
        if (preview || ui.isVisible('MAIN')) render(true).catch((e) => log.warn('first render: ' + e));
    },
});
