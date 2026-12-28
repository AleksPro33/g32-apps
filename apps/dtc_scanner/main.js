'use strict';
/**
 * Fault Scanner - reads the fault memory of every control unit over the head
 * unit's diagnostic transport (TASU, see diag.js) and can clear it.
 *
 *   Scan  : UDS 19 02 <mask> to all ECUs (0xDF), like BMW's own teleservice
 *           job READ_PRIMARY_DTCS; optional info memory 19 17 <mask> 01.
 *   Clear : UDS 14 FF FF FF to all control units at once, then to each unit with faults that did not confirm
 *           (press twice to confirm), then scans again.
 *   Check Control: the active messages from CheckControlMaster, named via the
 *           cluster's KombiInterface_2 lists.
 *   Health report (Settings > Health report as QR): the faults, Check Control, the 12 V battery's charge, the oil and
 *           coolant and the service items (KombiInterface_2 cbsDataServiceList, as the Service app reads them) on
 *           one plain-text report for a phone camera; read while the page shows, like Check Control.
 *
 *   Fault details (a fault tapped, or Fault details): what the unit kept about it (context.js): the standard status
 *           bits in words, its snapshot records (19 03 / 19 04) and extended data (19 06), read for that fault
 *           alone when it is opened. Read only; the bytes are shown as the unit sent them (no tables for their names).
 *   Bus page: how fast each unit answers our requests (NRC 78 waits counted) and how many we send a second.
 *   Developer report (Settings > Developer report as QR, devreport.js, #239): every unit of the last scan with its SGBD
 *           index and software version (22 F1 89), the matched B57 profile's four DIDs with
 *           their answer or NRC, and the faults, as JSON lines in the QR log's codes (kit/tools/qrlog_decode.py reads them
 *           back). Read once on request, only while the sheet shows, 22 alone; a VIN in an answer is masked.
 *   Plausibility (plausibility.js, three pages: Checks, History, How it works): values that have to agree, watched
 *           while the page shows (like Check Control): speed against rpm on the learned gears, oil against coolant, the forward g against
 *           the speed change, the outside temperature, and whether rpm, speed and g keep arriving on time. OK, ODD,
 *           LATE or NO DATA per check, with why in plain words. Only signals the car sends the head unit anyway,
 *           nothing asked of a control unit; Settings > Plausibility checks off stops those watches. Learned gears
 *           and found events are kept in plausibility.json.
 *
 * Pages: faults (6 per page) -> Check Control -> control units that answered -> Bus -> Plausibility (3). Where the kit runs the
 * screen, all the faults are on one page and each list scrolls (a finger, or the controller turned on it).
 * Fault codes are BMW hex codes (as BMW's diagnostic tools show them); the head unit has no
 * text database for them, so look them up by code + control unit.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { withAlpha } = require('./kit/canvas');
const G = require('./kit/gauges');
const { fitText } = require('./kit/text-layout');
const { diagnosticText } = require('./diagnostic-text');
const RU = require('./driver-ru');
const { t: translateUI, getLanguage } = require('./kit/i18n');
const russian = () => getLanguage() === 'ru';
const { Diag, parseDtcReply, statusInfo, hex, NRC } = require('./kit/diag');
const DEMO = require('./demo');
const coverage = require('./coverage');
const statusLabel = (d) => {
    const b = d.status;
    if (d.mem === 'info') return b & 1 ? 'Инфо · активна' : 'Инфо';
    if (b & 1) return 'Активна';
    if (b & 128) return 'Индикатор';
    if (b & 4) return 'Ожидает';
    return b & 8 ? 'Сохранена' : 'История';
};
const CTX = require('./context');
const DEV = require('./devreport');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { Sanity } = require('./plausibility');
const PV = require('./plausibility_view');
const Blind = require('./blind-monitor');
const MirrorView = require('./blind-view');

const W = 1600, H = 520, PER_PAGE = 6;
const TAIL = 7;                  // Check Control, Control units, Bus, Plausibility x3, Blind spots
const GO = '#2fd27a';

// diagnostic addresses -> control unit (unknown ones show as "ECU 0x..")
const { ECU } = require('./kit/ecus');
const { qrLogSheet } = require('./kit/qrlog');
// Fault texts, first match wins:
//  1. dtc_texts.js   this car's own coding tool export (kit/tools/dtc_texts.py; not in git)
//  2. known_texts.js a few hand-written ones (in git)
//  3. dtc_db/        a fault text database imported with kit/tools/dtc_texts.py --db (not in git: it is
//                    BMW's). Each unit's SGBD index (UDS 22 F1 50, what BMW's diagnostic tools identify it by)
//                    picks its texts: sgbd_index.json "<address> <index>" -> texts/<SGBD>.json;
//                    dtc_texts.json there holds "<address>:<code>" ones; unit_names.json names the unit.
//  4. dtc_db/code_texts.json  a fault code list (kit/tools/dtc_texts.py --codes) for faults with no
//                    text above: "<code>": text (any unit) or { "<address>": text } (those units only).
//  5. dtc_db/tables/ fault text tables (kit/tools/dtc_tables.py; BMW's, not in git), split so only the
//                    units that report faults are read: variant/<sgbd>.json the text for exactly that
//                    unit type, addr/<address>.json the text all types at that address agree on (both
//                    before 3.), codes.json code-only texts and ambiguous.json "<code>": how many
//                    different texts a code has (when nothing else knows it).
// The build packs dtc_db/ into one compressed file, dtc_db.pack (kit/runtime/pack.js): ~19 MB of
// texts take ~3.5 MB, and a lookup inflates only the few KB that hold its code.
const DB = require('./kit/pack').open(path.join(__dirname, 'dtc_db'));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return {}; } };
const req = (m) => { try { return require(m); } catch (e) { return {}; } };
const OWN = Object.assign({}, req('./known_texts'), req('./dtc_texts'));
const text = (key) => OWN[key] || DB.get('dtc_texts.json', key);
const SGBD = DB.json('sgbd_index.json');
const UNIT_NAMES = DB.json('unit_names.json');
const HAS_DB = Object.keys(SGBD).length > 0;
let ids = {};                     // "12" -> "0F26E8" (unit's SGBD index); '' = asked, gave none
const variant = (a) => {
    const v = ids[hex(a)] ? SGBD[hex(a) + ' ' + ids[hex(a)]] : null;
    return v && /^[A-Za-z0-9_]+$/.test(v) ? v : null;
};
// Normalize legacy German names, but preserve Unicode from translated/OEM text.
const ascii = (s) => String(s).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[\x00-\x1f\x7f]/g, '');
// a summary where the texts for a unit family differ in wording but agree on the fault
// (not an exact BMW text)
const FAMILY = {
    '23:D1C604': 'Assist sensors: Unexpected Ethernet communication/link',
    '61:03178A': 'Telematics: Mobile network connection limited',
};
// marks a text that may belong to another unit type (see describe)
const OTHER = 'Other unit type: ';
function describe(addr, rawCode) {
    const code = String(rawCode).trim().toUpperCase().replace(/^0X/, '').padStart(6, '0');
    const key = hex(addr) + ':' + code;
    const own = text(key);
    if (own) return ascii(own);
    const v = variant(addr);
    const variantOwn = v && OWN[hex(addr) + ':' + v + ':' + code];
    if (variantOwn) return ascii(variantOwn);
    // exactly this unit type's text, else the one all unit types at this address agree on
    const iv = (v && DB.get('tables/variant/' + v.toLowerCase() + '.json', code)) || DB.get('tables/addr/' + hex(addr) + '.json', code);
    if (iv) return ascii(iv);
    const vt = v && DB.get('texts/' + v + '.json', code);
    if (vt) return ascii(vt);
    const c = DB.get('code_texts.json', code);
    const at = (c && typeof c === 'object' && c[hex(addr)]) || FAMILY[key];   // tied to this address
    if (at) return ascii(at);
    // Code-only texts ("*:<code>", code_texts "<code>": text, codes.json) can belong to a different
    // unit type. With the variant known it is still the best guess the database has; with it unknown
    // the same code at this address can be a whole other fault (#234: 440021 at 0x44 read as the
    // dsm_72 parking lock text), so it is shown only as another unit type's text, never as fact.
    const ct = text('*:' + code) || (typeof c === 'string' && c) || DB.get('tables/codes.json', code);
    if (ct) return v ? ascii(ct) : OTHER + ascii(ct);
    // several different texts and the unit type unknown: say so rather than guess
    const n = DB.get('tables/ambiguous.json', code);
    return n > 0 ? n + ' possible texts (depends on unit type)' : null;
}
// a unit the database identified is named by what it is (same on every model); else the address table.
// ECU gives some names to more than one address (0x43 and 0x44 are both "FLM headlight"), so for an
// unidentified unit such a name is only a guess and says so (#234).
const SHARED = {};
Object.keys(ECU).forEach((a) => { SHARED[ECU[a]] = (SHARED[ECU[a]] || 0) + 1; });
const ecuName = (a) => {
    const v = variant(a);
    if (russian()) return RU.unit(hex(a), v, SHARED[ECU[a]] > 1);
    if (v && UNIT_NAMES[v]) return ascii(UNIT_NAMES[v]);
    if (ECU[a]) return SHARED[ECU[a]] > 1 && !v ? ECU[a] + ' (0x' + hex(a) + '?)' : ECU[a];
    return v || ('ECU 0x' + hex(a));
};
// The list, expanded card and both plain QR reports must agree, including old scans.
function explanation(addr, code) {
    const raw = describe(addr, code);
    const other = raw && raw.startsWith(OTHER);
    const source = other ? raw.slice(OTHER.length) : raw;
    const translated = source && diagnosticText(source);
    if (!russian()) return translated ? (other ? translateUI(OTHER) : '') + translated : translateUI('No text for this code in the database');
    if (!source) return RU.UNKNOWN;
    if (/^\d+ possible texts /.test(source)) return 'Есть несколько значений кода. Нужно уточнить тип блока';
    const key = hex(addr) + ':' + String(code).toUpperCase().replace(/^0X/, '').padStart(6, '0');
    const text = RU.fault(key, source, translated);
    return other ? 'Для другого типа блока — ' + text : text;
}
function warning(m) {
    const text = m.name && diagnosticText(m.name);
    return russian() ? RU.message(m, text) : text || translateUI('Message ') + m.id;
}
// for kit/tools/test_dtc_texts.js: the text lookup without a car
module.exports = { describe, ecuName, explanation, warning, setIds: (o) => { ids = o; } };

mgu.run({
    deferHiddenRhmi: true,
    localStatusOnly: true,
    // This local scanner does not consume BMW provisioning. Keep the SDK warning
    // intact; the kit can classify the first empty section after appStatus succeeds.
    localSdkNotices: true,
    background(bg) { return require('./blind-background').create(bg); },
    async start(ctx) {
        const { ui, settings, log } = ctx;
        // The separate interactive diagnostic link is opened when the page is first
        // shown, the Check Control watches run only while it shows (watching the cluster's interface disturbed
        // another app), and a scan left half way stops after the request under way
        let diag = null, diagReady = null, away = true;
        const buttonText = (key, value) => {
            if (!away && ui.isVisible('MAIN')) return ui.text(key, value);
        };
        const timing = new CTX.Timing();
        // The proxy can be created before TASU publishes availability. Wait locally,
        // without acquiring a queue grant or retrying any command.
        async function waitForLink(link, wanted) {
            for (let i=0; i<25 && !link.error && link.available === false && wanted(); i++)
                await new Promise(resolve=>setTimeout(resolve,100));
            return link;
        }
        function getDiag() {
            if (!diag) diag = new Diag(ctx.signals,log);
            if (!diagReady) diagReady = diag.init().then(d => {
                if (d.error) { diagReady = null; throw Error(d.error); }
                d.interactive = true;
                timing.watch(d);
                changed();
                return d;
            }, err => { diagReady = null; throw err; });
            return diagReady.then(async d => {
                if (d.p) {
                    await waitForLink(d, () => !away && !useDemo());
                    if (d.available === false) throw Error('TASU offline');
                }
                return d;
            });
        }

        /* ---------- state ---------- */
        const FILE = path.join(ctx.dataDir, 'last_scan.json');
        let scan = null;              // { at, demo, ecus: [{ addr, dtcs: [{code,status,mem}], nrc }] }
        try { scan = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* none yet */ }
        // the scan before the last one, to say what is new and what has gone since (a demo scan only against a demo one)
        const PREV = path.join(ctx.dataDir, 'prev_scan.json');
        let prev = null;
        try { prev = JSON.parse(fs.readFileSync(PREV, 'utf8')); } catch (e) { /* none yet */ }
        const useDemo = () => coverage.demo(settings.get('demo'));
        if (scan && (scan.demo || !Array.isArray(scan.ecus) || !Number.isFinite(scan.at))) scan = null;
        let lastReal = scan, demoPrev = null, demoScans = 0;
        if (useDemo()) scan = null;
        const fkey = (addr, d) => addr + ':' + String(d.code).toUpperCase() + ':' + (d.mem || 'fault');
        /**
         * What changed since the scan before: { at, fresh: Set of keys, gone: [{ addr, code, status, mem }] }, or null when
         * there is no scan before of the same kind. Only units that answered both times count: a unit that was silent
         * before has no "new" faults, and one silent now has none "gone".
         */
        function compare() {
            const before = scan && scan.demo ? demoPrev : prev;
            if (!scan || !before || !!before.demo !== !!scan.demo || !Array.isArray(before.ecus) ||
                (!scan.demo && (!before.mask || before.mask !== scan.mask))) return null;
            const both = new Set(before.ecus.filter(e => coverage.comparable(e,
                scan.ecus.find(n => n.addr === e.addr), scan.mask || 255)).map(e => e.addr));
            if (!both.size) return null;
            const was = new Set(), now = new Set(), gone = [];
            before.ecus.forEach((e) => e.dtcs.forEach((d) => was.add(fkey(e.addr, d))));
            scan.ecus.forEach((e) => e.dtcs.forEach((d) => now.add(fkey(e.addr, d))));
            const fresh = new Set();
            scan.ecus.forEach((e) => { if (both.has(e.addr)) e.dtcs.forEach((d) => { if (d.mem === 'fault' && !was.has(fkey(e.addr, d))) fresh.add(fkey(e.addr, d)); }); });
            before.ecus.forEach((e) => { if (both.has(e.addr)) e.dtcs.forEach((d) => { if (d.mem === 'fault' && !now.has(fkey(e.addr, d))) gone.push(Object.assign({ addr: e.addr }, d)); }); });
            return { at: before.at, fresh, gone };
        }
        let diffCache = null, diffFor = null;
        const diff = () => { if (diffFor !== scan) { diffFor = scan; diffCache = compare(); } return diffCache; };
        const isNew = (d) => { const c = diff(); return !!(c && c.fresh.has(fkey(d.addr, d))); };
        const IDS = path.join(ctx.dataDir, 'ecu_ids.json');
        ids = readJson(IDS);
        let phase = 'idle', msg = '', replies = 0, busy = false, version = 0;
        let demoMode = useDemo();
        let mirrors;
        const changed = () => {
            if (!busy && demoMode !== useDemo()) resetMode();
            if (mirrors) syncMirrors();
            version++; loop && loop.kick();
        };

        /* ---------- Check Control ---------- */
        const cc = new (require('./check-control').CheckControl)();
        const ccView = () => scan && scan.demo ? {source: 'master', rows: DEMO.cc} : cc.view(Date.now());
        function ccReport(view, ru) {
            const names = view.rows.map(m => ru ? warning(m) : m.name || 'Message ' + m.id).join('\n');
            if (view.source === 'unknown') return ru ? 'Предупреждения — нет данных' : 'Warnings: unknown';
            if (view.source === 'master') return (ru ? 'Активные предупреждения — ' : 'Active warnings: ') + (names || (ru ? 'нет' : 'none'));
            const kind = view.source === 'list' ? (ru ? 'Список приборки' : 'Instrument cluster list')
                : (ru ? 'Последнее сообщение приборки' : 'Last instrument cluster message');
            return kind + (ru ? ' · активность неизвестна — ' : ' · active status unknown: ') + (names || (ru ? 'список пуст' : 'empty list'));
        }
        // for the health report: the 12 V charge (%), oil and coolant (deg C), the service items { name, colour, way, date }
        const health = {};
        function sample(key,value) { health[key] = {value, at:Date.now()}; }
        function currentHealth() {
            const values = {}, now = Date.now();
            for (const key of ['soc12','oil','coolant','service']) {
                const s = health[key];
                values[key] = s && now >= s.at && now - s.at <= 30000 ? s.value : null;
            }
            return values;
        }
        const CBS_COLOURS = { DEFAULT: 0, RED: 1, YELLOW: 2, GREEN: 3, ORANGE: 4 };
        const findKey = (v, key) => {
            if (!v || typeof v !== 'object') return null;
            if (key in v) return v;
            for (const k of Object.keys(v)) { const r = findKey(v[k], key); if (r) return r; }
            return null;
        };
        const plain = (x) => String(x === undefined || x === null ? '' : x).replace(/[\x00-\x1f\x7f]/g, '').trim();
        const cbs = (v) => {
            const arr = Array.isArray(v) ? v : (v && (v.cbsDataServiceList || v.value)) || [];
            if (!Array.isArray(arr)) return sample('service',null);
            sample('service',arr.map((e) => {
                const it = findKey(e, 'cBSIdentifier') || {}, c = it.cBSColor;
                return { id: it.cBSIdentifier, name: plain(it.cBSServcieName || it.cBSServiceName), colour: typeof c === 'number' ? c : CBS_COLOURS[String(c)] || 0,
                    way: plain(it.cBSServiceWay), date: plain(it.cBSServiceDate) };
            }).filter((e) => e.id !== undefined && e.name));
        };
        const cds = {
            statusBattery2: (v) => { const c = v && v.conditionBatteryChargingCondition; sample('soc12',Number.isFinite(c) && c >= 0 && c <= 100 ? c : null); },
            statusEngineTemperature: (v) => {
                const o = v && v.temperatureEngineOilDrive, c = v && v.temperatureEngineDrive;
                const decode = n => Number.isInteger(n) && n >= 0 && n < 255 ? n - 48 : null;
                sample('oil',decode(o));
                sample('coolant',decode(c));
            },
        };
        /* ---------- Plausibility: values that have to agree (plausibility.js), checked while the app runs ---------- */
        const PL_FILE = path.join(ctx.dataDir, 'plausibility.json');
        const plSaved = readJson(PL_FILE);
        const plLive = new Sanity({ gears: plSaved.gears, events: plSaved.events });
        let plDemoRun = null, plSubs = null, plTimer = null;
        const plPut = (name, v) => plLive.feed(name, v, Date.now());
        const plSc = (raw, f, o, bad) => (typeof raw === 'number' && raw !== bad ? raw * f + o : null);
        const plDemo = useDemo;
        const plCurrent = () => (plDemo() ? (plDemoRun = plDemoRun || makePlausibilityDemo(Date.now())) : plLive);
        const plSave = () => {
            if (!plLive.dirty) return;
            plLive.dirty = false; plLive.savedAt = Date.now();
            try { fs.writeFileSync(PL_FILE, JSON.stringify(plLive.save())); } catch (e) { log.warn('plausibility save: ' + e); }
        };
        /**
         * The Plausibility watches and its 200 ms checks on (the page showing, with Settings > Plausibility checks on, the
         * default) or shut down (the page left, or the setting off). shown() and the setting call it, like listen().
         */
        function plListen(on) {
            if (on && !plSubs) {
                const w = (iface, h) => Promise.resolve(ctx.signals.watch(iface, '1', h, log)).catch((e) => { log.warn('plausibility: ' + iface + ': ' + (e && e.message || e)); return null; });
                plSubs = Promise.all([
                    w('de.bmw.infotainment.vehicle.CDS', {
                        statusEngineSpeed2: (x) => plPut('rpm', plSc(x && x.actualValueRPMEngineCrankshaft, 0.25, 0, 65535)),
                        statusEngineTemperature: (x) => { plPut('oil', plSc(x && x.temperatureEngineOilDrive, 1, -48, 255)); plPut('coolant', plSc(x && x.temperatureEngineDrive, 1, -48, 255)); },
                    }),
                    w('de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (x) => plPut('speed', plSc(x && x.speedVehicleCentreOfGravity, 0.015625, 0, 65535)) }),
                    w('de.bmw.infotainment.vehicle.CDS2', {
                        statusLongitudinalAccelerationMassCenter: (x) => { const a = plSc(x && x.longitudinalAccelerationCentreOfGravity, 0.002, -65, 65535); plPut('gLong', a === null ? null : a / 9.80665); },
                    }),
                    w('de.bmw.infrastructure.EnvironmentalInformation', { ExteriorTemperature: (x) => plPut('outside', plSc(x && x.temperatureExterior, 0.5, -40, 255)) }),
                ]);
                // the checks 5 times a second while watching (a gear learned or an event found: saved, at most every 30 s)
                plTimer = setInterval(() => {
                    const now = Date.now();
                    if (plDemo()) { plCurrent().advance(now); return; }
                    plLive.tick(now);
                    if (plLive.dirty && (!plLive.savedAt || now - plLive.savedAt > 30000)) plSave();
                }, 200);
                if (plTimer.unref) plTimer.unref();
                log.info('plausibility: watching');
            } else if (!on && plSubs) {
                const s = plSubs; plSubs = null;
                clearInterval(plTimer); plTimer = null;
                s.then((l) => Promise.all(l.map((x) => x && x.shutdown && x.shutdown()))).catch(() => {});
                plLive.pause();
                plSave();
                log.info('plausibility: watches shut down');
            }
        }
        const plWanted = () => !away && settings.get('plausibility') !== false;

        let subs = null, listenerId = 0;
        /** The Check Control watches on (the page showing) or shut down (it isn't). */
        function listen(on) {
            if (on && !subs) {
                const generation = ++listenerId;
                cc.reset();
                const watch = (iface, handlers, reset) => {
                    let blocked = false;
                    const guarded = {};
                    Object.keys(handlers).forEach(key => {
                        guarded[key] = value => {
                            if (!blocked && generation === listenerId && !away) handlers[key](value);
                        };
                    });
                    return ctx.signals.watch(iface,'1',guarded,log,{
                        latestOnly:true, pollMs:15000,
                        onService(state) {
                            if (generation !== listenerId) return;
                            if (state === 'online') blocked = false;
                            if (state === 'offline' || state === 'error') { blocked = true; reset(); changed(); }
                        }
                    });
                };
                subs = Promise.all([
                    watch('de.bmw.infotainment.checkcontrol.CheckControlMaster', {
                        basicList: value => { cc.masterList(value, Date.now()); changed(); }
                    }, () => { cc.master = null; }),
                    watch('de.bmw.infotainment.KombiInterface_2', {
                        ccList: value => { cc.instrumentList(value, Date.now(), russian()); changed(); },
                        newCCMessage: value => { cc.instrumentEvent(value, Date.now(), russian()); changed(); },
                        cbsDataServiceList: cbs
                    }, () => { cc.list = null; cc.message = null; delete health.service; }),
                    watch('de.bmw.infotainment.vehicle.CDS',cds,
                        () => { delete health.soc12; delete health.oil; delete health.coolant; }),
                ]);
                log.info('page shown: Check Control watched');
            } else if (!on && subs) {
                listenerId++; cc.reset();
                Object.keys(health).forEach(key=>delete health[key]);
                const s = subs; subs = null;
                s.then((l) => Promise.all(l.map((w) => w && w.shutdown && w.shutdown()))).catch(() => {});
                log.info('page left: Check Control watches shut down');
            }
        }

        /* ---------- scan / clear ---------- */
        async function doScan() {
            if (busy || away || stopped) return;
            scannedOnOpen = true;
            cancelAuto();
            disarm();
            dev.reset(null);
            const simulated = useDemo();
            detail = null; only = null; ctxCache.clear(); scroll.faults.y = scroll.ecus.y = 0;
            busy = true; phase = 'scanning'; replies = 0; msg = ''; changed();
            buttonText('BTN_SCAN', 'Scanning...');
            try {
                if (simulated) {
                    for (let i = 1; i <= DEMO.ecus.length; i++) { await new Promise((r) => setTimeout(r, 180)); replies = i; changed(); }
                    if (!useDemo()) return;
                    if (scan && scan.demo) demoPrev = scan;
                    scan = { at: Date.now(), demo: true, ecus: JSON.parse(JSON.stringify(DEMO.ecus)) };
                    scan.ecus.forEach((e) => { e.faultOK = true; });
                    if (++demoScans % 2 === 0) { const e = scan.ecus.find((x) => x.dtcs.length > 1); if (e) e.dtcs.pop(); }
                } else {
                    await getDiag();
                    if (away || useDemo()) throw Error('scan interrupted');
                    const mask = settings.get('scope') === 'all' ? 0xFF : 0x0C;
                    const byEcu = new Map();
                    const read = async (params, mem) => {
                        const res = await diag.functional(0x19, params, { onReply: (e, n) => { replies = Math.max(replies, n); changed(); } });
                        res.forEach((uds, addr) => {
                            const p = parseDtcReply(uds, params);
                            const e = byEcu.get(addr) || { addr, dtcs: [], nrc: null, faultOK: false };
                            const ok = coverage.complete(uds, params, p);
                            if (ok) p.dtcs.forEach(d => e.dtcs.push({code:d.code, status:d.status & p.available, mem, available:p.available}));
                            if (mem === 'fault') {
                                e.faultOK = ok; e.nrc = p.nrc; e.available = p.available;
                                e.unsupported = p.available != null && !(p.available & mask);
                            } else {
                                e.infoOK = ok; e.infoNrc = p.nrc; e.infoAvailable = p.available;
                            }
                            byEcu.set(addr, e);
                        });
                    };
                    await read([0x02, mask], 'fault');
                    if (!byEcu.size) throw Error('no replies');
                    // the info memory is extra: if it can't be read, keep the fault memory scan
                    const infoRequested = !!settings.get('info');
                    let infoFailed = false;
                    if (infoRequested && !away) {
                        msg = 'Reading info memory...'; changed();
                        try { await read([0x17, mask, 0x01], 'info'); } catch (e) { infoFailed = true; log.warn('info memory: ' + e); }
                    }
                    if (useDemo()) return;
                    const ecus = Array.from(byEcu.values());
                    const expected = coverage.known(lastReal,ids);
                    scan = {at:Date.now(), demo:false, mask, ecus, expected, infoRequested, infoFailed};
                    if (infoRequested && coverage.units(scan).some(e=>!e.infoOK)) scan.infoFailed = true;
                    if (!scan.ecus.some(coverage.read)) throw Error('no readable fault memory');
                    if (lastReal) {
                        prev = lastReal;
                        try { fs.writeFileSync(PREV, JSON.stringify(prev)); } catch (e) { log.warn('save previous scan: ' + e); }
                    }
                    lastReal = scan;
                    try { fs.writeFileSync(FILE, JSON.stringify(scan)); } catch (e) { log.warn('save scan: ' + e); }
                    if (!away) await identify(scan.ecus.map((e) => e.addr));
                    else log.info('scan: page left, info memory and unit names skipped');
                }
                scan.ecus.sort((a, b) => b.dtcs.length - a.dtcs.length || a.addr - b.addr);
                const n = scan.ecus.reduce((s, e) => s + e.dtcs.length, 0);
                const c = diff();
                log.info('scan: ' + scan.ecus.length + ' control units, ' + n + ' faults' + (c ? ', ' + c.fresh.size + ' new and ' + c.gone.length + ' gone since ' + when(c.at) : ''));
                msg = scan.infoFailed ? 'Инфопамять прочитана не полностью' : '';
                phase = 'done';
                return scan;
            } catch (e) {
                log.warn('scan failed: ' + e);
                phase = 'error'; msg = '';
            } finally {
                const keepMirrors = page === pageCount() - 1;
                busy = false; page = keepMirrors ? pageCount() - 1 : 0;
                if (demoMode !== useDemo()) resetMode();
                buttonText('BTN_SCAN', 'Scan again');
                changed();
            }
        }

        /**
         * Ask every unit that answered the scan for its SGBD index once (22 F1 50), so the database can
         * give its faults a text and the unit its name; kept in data/ecu_ids.json (also the list of this
         * car's unit types). Read-only; a unit that refuses is not asked again, one that stays silent is.
         */
        async function identify(addrs) {
            const todo = HAS_DB ? addrs.filter((a) => ids[hex(a)] === undefined) : [];
            if (!todo.length) return;
            let i = 0;
            for (const a of todo) {
                if (away) break;
                msg = 'Identifying control units... ' + (++i) + '/' + todo.length; changed();
                try {
                    const r = await diag.physical(a, 0x22, [0xF1, 0x50], 3000,
                        (u) => (u[0] === 0x62 && u[1] === 0xF1 && u[2] === 0x50) || (u[0] === 0x7F && u[1] === 0x22), {hardTimeoutMs:15000});
                    if (!r) { log.info('unit ' + hex(a) + ': no answer to 22 F1 50 (asked again next scan)'); continue; }
                    ids[hex(a)] = r[0] === 0x62 && r.length >= 6 ? hex(((r[3] << 16) | (r[4] << 8) | r[5]) >>> 0, 6) : '';
                    log.info('unit ' + hex(a) + ': SGBD index ' + (ids[hex(a)] || 'none') + (variant(a) ? ' -> ' + variant(a) : ''));
                } catch (e) { log.warn('identify ' + hex(a) + ': ' + e); }
            }
            try { fs.writeFileSync(IDS, JSON.stringify(ids)); } catch (e) { log.warn('save ids: ' + e); }
            msg = '';
        }

        /**
         * Clear one unit's fault memory (14 FF FF FF), its replies only (other apps may talk to it too). No
         * answer: asked once more. Refused for its session or conditions (engine and e-motor units: 7F 14 22,
         * 7E, 7F, 31, 33): asked again in the extended session (10 03), then back to the default one (10 01).
         * Resolves with { ok, why } (why: the refusal, for the page and the log).
         */
        const RETRY_NRC = [0x22, 0x31, 0x33, 0x7E, 0x7F];
        async function clearUnit(addr) {
            const ask = () => diag.physical(addr, 0x14, [0xFF, 0xFF, 0xFF], 8000, (u) => u[0] === 0x54 || (u[0] === 0x7F && u[1] === 0x14));
            const session = (n) => diag.physical(addr, 0x10, [n], 3000, (u) => (u[0] === 0x50 && u[1] === n) || (u[0] === 0x7F && u[1] === 0x10));
            let r = await ask();
            if (!r) r = await ask();
            if (r && r[0] === 0x7F && RETRY_NRC.indexOf(r[2]) >= 0) {
                const first = r;
                const ext = await session(0x03);
                if (ext && ext[0] === 0x50) {
                    try { r = (await ask()) || first; }
                    finally { await session(0x01); }
                }
                log.info('clear ' + hex(addr) + ': refused (' + (NRC[first[2]] || hex(first[2])) + ') - extended session: ' + (ext ? (ext[0] === 0x50 ? 'yes' : 'refused') : 'no answer') + ', then ' + (r[0] === 0x54 ? 'cleared' : 'still refused'));
            }
            if (r && r[0] === 0x54) return { ok: true };
            const why = !r ? 'нет ответа' : r[0] === 0x7F ? coverage.refusal(r[2]) : 'неожиданный ответ';
            log.warn('clear ' + hex(addr) + ': ' + why);
            return { ok: false, why };
        }

        let clearArmed = null, verificationText = '', verificationScan = null;
        const clearLabel = () => { changed(); return buttonText('BTN_CLEAR', clearArmed ? 'Yes, clear' : 'Clear all'); };
        function disarm() {
            if (!clearArmed) return;
            clearTimeout(clearArmed); clearArmed = null;
            buttonText('BTN_CLEAR','Clear all');
        }
        async function doClear() {
            if (busy || away || stopped) return;
            if (!scan || phase !== 'done' || useDemo() !== !!scan.demo) {
                disarm(); msg = 'Перед сбросом выполните новое сканирование'; changed(); return;
            }
            const before = scan;
            const targets = before.ecus.filter(e => coverage.read(e) && e.dtcs.some(d=>d.mem==='fault'));
            if (!targets.length) { msg = scan ? 'Нет ошибок для сброса' : 'Сначала выполните сканирование'; changed(); return; }
            if (!clearArmed) {
                clearArmed = setTimeout(() => { clearArmed = null; msg = ''; clearLabel(); }, 5000);
                msg = 'Сброс ошибок во всех блоках. Подтвердите в течение 5 с'; changed();
                return clearLabel();
            }
            clearTimeout(clearArmed); clearArmed = null; clearLabel();
            busy = true; phase = 'clearing'; changed();
            dev.reset(null);
            try {
                if (!before.demo) await getDiag();
                if (away || scan !== before || !!before.demo !== useDemo()) throw Error('clear cancelled');
            } catch (e) {
                busy = false; phase = 'error'; msg = 'Сброс не начат. Проверьте связь';
                log.warn('clear: '+e); changed(); return;
            }
            let ok = 0;
            const failed = [], cleared = [];
            // first to every unit at once (functional, as the workshop tester clears): the engine, e-motor and brake
            // units refuse the physical request (7F 14 22) with the engine off but take this one
            let all = new Map();
            if (!scan.demo) {
                msg = 'Сброс ошибок во всех блоках…'; changed();
                try { all = await diag.functional(0x14, [0xFF, 0xFF, 0xFF], { idleMs: 5000 }); } catch (err) { log.warn('clear all: ' + err); }
                log.info('clear all: ' + Array.from(all.values()).filter((u) => u[0] === 0x54).length + ' units cleared');
            }
            for (const e of targets) {
                const r = all.get(e.addr);
                if (r && r[0] === 0x54) { ok++; cleared.push(e.addr); continue; }
                msg = 'Сброс ошибок · ' + ecuName(e.addr) + '...'; changed();
                if (scan.demo) { await new Promise((r) => setTimeout(r, 400)); ok++; cleared.push(e.addr); continue; }
                if (away || useDemo()) { failed.push(hex(e.addr)); continue; }
                try {
                    const res = await clearUnit(e.addr);
                    if (res.ok) { ok++; cleared.push(e.addr); } else failed.push(ecuName(e.addr) + ': ' + res.why);
                } catch (err) { log.warn('clear ' + hex(e.addr) + ': ' + err); failed.push(ecuName(e.addr) + ' — сбой связи'); }
            }
            log.info('cleared ' + ok + '/' + targets.length + (failed.length ? ' - not: ' + failed.join('; ') : ''));
            if (scan.demo) DEMO.ecus.forEach((e) => { e.dtcs = e.dtcs.filter((d) => d.mem !== 'fault' || (d.status & 1)); });
            // Keep the lock across the settling interval. Only the return value of THIS
            // scan may establish a recurrence. An old cached page is never evidence.
            await new Promise(resolve => setTimeout(resolve,1500));
            busy = false;
            if (away || before !== scan || !!before.demo !== useDemo()) {
                phase='idle'; msg='Повторное чтение не выполнено'; changed(); return;
            }
            const after = await doScan();
            if (before.demo || useDemo()) return;
            const result = (ok ? 'Сброс подтверждён в ' : 'Сброс не подтверждён · ') + ok + '/' + targets.length;
            const parts = [];
            if (failed.length) parts.push('Нет подтверждения сброса: ' + failed.join(', '));
            if (!after) parts.unshift(result + ' · повторное чтение не удалось');
            else {
                const v = coverage.verification(before,after,cleared);
                if (v.missing.length) parts.push('нет проверки блоков ' + v.missing.join(', '));
                if (v.repeated.length) parts.push('повтор кодов ' + v.repeated.join(', '));
                if (v.different.length) parts.push('другие коды ' + v.different.join(', '));
                if (!parts.length) parts.push(result + ' · прежние коды не повторились');
                if (after.infoFailed) parts.push('Инфопамять прочитана не полностью');
            }
            msg = parts.join(' · ');
            verificationText = msg; verificationScan = scan;
            log.info('clear verification: '+msg);
            changed();
        }

        /* ---------- drawing ---------- */
        let page = 0;
        let perPage = PER_PAGE;          // faults on a page: one more where the screen has room below the page (render)
        let scrolls = false;             // where the kit runs the screen: one Faults page, each list scrolled (render)
        let gliding = false;             // a list still gliding to where it was scrolled: draw the next frame too
        const scroll = { faults: { y: 0, max: 0 }, cc: { y: 0, max: 0 }, ecus: { y: 0, max: 0 } };
        let only = null;                 // a control unit tapped on the Control units page: the Faults page lists its faults alone
        const faults = () => (scan ? [].concat(...scan.ecus.map((e) => e.dtcs.map((d) => Object.assign({ addr: e.addr }, d)))) : []);
        const listed = () => (only === null ? faults() : faults().filter((d) => d.addr === only));
        /**
         * The last scan as plain text, for Settings > Faults as QR: a phone camera reads the codes as they are, so the
         * list can go to a workshop or a forum without SSH or a decoder. Each unit that answered with faults, then its
         * faults (code, status, text where known). No VIN: the scan doesn't hold one.
         */
        function faultText() {
            if (!scan) return russian() ? 'Сканирование ещё не проводилось' : 'Fault Scanner: no scan yet';
            const p = (n) => String(n).padStart(2, '0'), d = new Date(scan.at);
            const date = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
            const all = faults(), units = scan.ecus.filter((e) => e.dtcs.length).sort((a, b) => a.addr - b.addr);
            const s = coverage.summary(scan);
            const out = russian() ? ['Проверка ' + date + (scan.demo ? ' (демо)' : ''), scanLabel(),
                'Записей ' + all.length + ', блоков с кодами ' + units.length + '. Прочитано ' + s.read + ', без данных ' + s.unknown] : ['Scan ' + date + (scan.demo ? ' (demo data)' : ''), scanLabel(),
                all.length + ' records in ' + units.length + ' units, fault memory read: ' + s.read + ', unknown: ' + s.unknown];
            if (!scan.demo) {
                if (verificationText && verificationScan === scan) out.push(verificationText);
                const rows = coverage.units(scan);
                const missing = rows.filter(e=>!coverage.read(e));
                if (missing.length) {
                    out.push((russian()?'Нет ответа или чтения: ':'Unread: ')+missing.map(e=>hex(e.addr)).join(' '));
                    missing.filter(e=>!e.missing).forEach(e=>out.push(hex(e.addr)+' '+coverage.state(e)));
                }
                if (scan.infoRequested) {
                    const unseen = rows.filter(e=>!e.infoOK);
                    out.push('Инфопамять · прочитано '+(rows.length-unseen.length)+'/'+rows.length);
                    if (unseen.length) out.push('Нет данных: '+unseen.map(e=>hex(e.addr)).join(' '));
                    unseen.filter(e=>e.infoNrc != null).forEach(e=>out.push(hex(e.addr)+' '+coverage.refusal(e.infoNrc)));
                }
            }
            units.forEach((e) => {
                out.push('', ecuName(e.addr) + ' (0x' + hex(e.addr) + ')');
                e.dtcs.forEach((f) => {
                    if (russian()) {
                        out.push(f.code + ' ' + statusLabel(f) + (isNew(Object.assign({addr: e.addr}, f)) ? ' · новая' : '') + ' — ' + explanation(e.addr, f.code));
                        return;
                    }
                    const desc = describe(e.addr, f.code);
                    out.push(f.code + ' ' + statusInfo(f.status).label + (f.mem === 'info' ? ' INFO' : '') + (isNew(Object.assign({ addr: e.addr }, f)) ? ' NEW' : '') + (desc ? ' ' + desc : ''));
                });
            });
            const c = diff();
            if (c && c.gone.length) {
                out.push('', (russian() ? 'Не повторились после проверки ' : 'Gone since the scan of ') + when(c.at));
                c.gone.forEach((g) => out.push(ecuName(g.addr) + ' (0x' + hex(g.addr) + '): ' + g.code + (g.mem === 'info' ? ' INFO' : '')));
            }
            return out.join('\n');
        }
        /** The health report's head: everything but the fault list, which follows it (faultText). */
        function healthText() {
            const demo = !!(scan && scan.demo), p = (n) => String(n).padStart(2, '0'), d = new Date();
            const h = demo ? { soc12: 84, oil: 96, coolant: 91, service: [{ name: 'Engine oil', colour: 3, way: '12 300 km', date: '09/2027' }, { name: 'Brake fluid', colour: 2, way: '', date: '03/2027' }] } : currentHealth();
            if (russian()) {
                const lines = ['Состояние автомобиля · ' + when(d.getTime()) + (demo ? ' (демо)' : '')];
                const s = scan && coverage.summary(scan);
                if (s) lines.push(s.read ? 'Кодов в памяти ' + s.stored + ', активных при чтении ' + s.active : 'Память ошибок не прочитана');
                lines.push(ccReport(ccView(), true));
                lines.push('Заряд аккумулятора 12 В — ' + (h.soc12 === null ? 'нет данных' : h.soc12 + ' %'));
                const temp = (v) => v === null ? 'нет данных' : Math.round(v) + ' °C';
                lines.push('Масло двигателя — ' + temp(h.oil) + ', антифриз — ' + temp(h.coolant));
                lines.push(h.service && h.service.length ? 'Обслуживание' : 'Обслуживание — нет данных');
                (h.service || []).forEach((item) => {
                    const state = ['', 'срок наступил', 'скоро', 'в норме', 'скоро'][item.colour];
                    const data = [item.way, item.date].map((x) => x.replace(/km/gi, 'км').replace(/miles?/gi, 'миль')).filter((x) => x && !/[a-z]/i.test(x));
                    lines.push([RU.message(item, diagnosticText(item.name), true), state].concat(data).filter(Boolean).join(' · '));
                });
                return lines.join('\n') + '\n\n' + faultText();
            }
            const out = ['Health report ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + (demo ? ' (demo data)' : '')];
            const s = scan && coverage.summary(scan), c = diff();
            out.push(!s ? 'Faults: no scan yet' : !s.read ? 'Fault memory unavailable' :
                'Faults: ' + s.stored + ' stored, ' + s.active + ' active at scan. Units read: ' + s.read + ', unknown: ' + s.unknown
                + ' (' + scanLabel() + ')' + (c ? ', ' + c.fresh.size + ' new and ' + c.gone.length + ' gone since ' + when(c.at) : ''));
            out.push(ccReport(ccView(), false));
            out.push('12 V battery: ' + (h.soc12 === null ? 'not sent yet' : h.soc12 + ' % charged'));
            out.push('Engine: oil ' + (h.oil === null ? '--' : Math.round(h.oil) + ' C') + ', coolant ' + (h.coolant === null ? '--' : Math.round(h.coolant) + ' C'));
            if (!h.service) out.push('Service: not sent yet');
            else {
                out.push('Service:');
                const st = ['', 'due now', 'due soon', 'OK', 'due soon'];
                h.service.forEach((i) => out.push('  ' + i.name + ': ' + (st[i.colour] || '-') + [i.way, i.date].filter(Boolean).map((x) => ', ' + x).join('')));
            }
            return out.join('\n') + '\n\n' + faultText();
        }
        if (ctx.settingsRow) {
            ctx.settingsRow({
                label: russian() ? 'Состояние автомобиля в QR-коде' : 'Health report as QR', value: russian() ? 'Ошибки, аккумулятор, двигатель и обслуживание' : 'Faults, battery, engine and service, for a phone camera',
                open: () => qrLogSheet({ title: russian() ? 'Состояние автомобиля' : 'Health report', plain: true, text: healthText, app: russian() ? 'Ошибки' : 'Fault Scanner', version: ctx.spec.version,
                    help: russian() ? ['Откройте сканер на минуту,', 'чтобы автомобиль успел передать данные.', 'Снимите каждую страницу телефоном.'] : ['A car report to share: open the', 'Fault Scanner page for a minute first,', 'so the car has sent its values.'] }),
            });
        }
        if (ctx.settingsRow) {
            ctx.settingsRow({
                label: russian() ? 'Ошибки в QR-коде' : 'Faults as QR', value: russian() ? 'Последняя проверка для чтения телефоном' : 'The last scan, for a phone camera',
                open: () => qrLogSheet({ title: russian() ? 'Ошибки в QR-коде' : 'Faults as QR', plain: true, text: faultText, app: russian() ? 'Ошибки' : 'Fault Scanner', version: ctx.spec.version,
                    help: russian() ? ['Наведите камеру телефона на QR-код.', 'Для каждой страницы нужен отдельный снимок.'] : ['Point the phone camera at the code:', 'it reads as plain text, no app needed.', 'Several pages: one photo each.'] }),
            });
        }
        // Settings > Developer report as QR (#239, devreport.js): what this car answers, read once while the sheet shows
        let devDrawn = 0;
        // its own read-only link (kit/readonly-diag.js: 22 alone, paced), opened the first time the report reads
        let devLink = null;
        const getDevLink = () => {
            if (!devLink) devLink = new ReadOnlyDiag(ctx.signals,log,{hardTimeoutMs:15000});
            return devLink.init().then(d=>waitForLink(d,()=>Date.now()-devDrawn<3000));
        };
        const dev = new DEV.DevReport({ getLink: getDevLink, ids, variant, name: ecuName, app: 'Fault Scanner',
            version: ctx.spec ? ctx.spec.version : '', open: () => Date.now() - devDrawn < 3000, log });
        if (ctx.settingsRow) {
            ctx.settingsRow({
                label: russian() ? 'Технический отчёт в QR-коде' : 'Developer report as QR', value: russian() ? 'Данные блоков для разработчика' : 'Units, engine values and faults, for developers',
                open: () => {
                    devDrawn = Date.now();
                    dev.o.ids = ids;
                    dev.start(!busy && phase !== 'error' && demoMode === useDemo() ? scan : null);
                    syncMirrors();
                    // (qrlog reads opts.help on every frame: the first line follows the reading; Refresh shows what was read)
                    const opts = { title: russian() ? 'Технический отчёт' : 'Developer report', text: () => dev.lines().join('\n'), app: 'Fault Scanner', version: ctx.spec.version };
                    const help = () => russian() ? [
                        !dev.scan ? 'Сначала выполните сканирование' : dev.scan.demo ? 'Демонстрационные данные' :
                            dev.stopped ? 'Чтение прервано' : dev.done && !dev.complete ? 'Часть данных недоступна. Нажмите «Обновить»' : dev.done ? 'Чтение завершено. Нажмите «Обновить»' : 'Идёт чтение, оставьте экран открытым',
                        'Сфотографируйте каждую страницу.', 'Для расшифровки нужен qrlog_decode.py.'] : [dev.progress(), 'A photo of every page, then', 'kit/tools/qrlog_decode.py.'];
                    opts.help = help();
                    const sheet = qrLogSheet(opts);
                    const draw = sheet.draw.bind(sheet);
                    sheet.draw = (r, t) => { devDrawn = Date.now(); opts.help = help(); return draw(r, t); };
                    return sheet;
                },
            });
        }
        // The last page is always the blind spot monitor, including on the paged HMI.
        const pageCount = () => (scrolls ? 1 : Math.max(1, Math.ceil(listed().length / perPage))) + TAIL;
        const mirrorScroll = {y:0, max:0};
        let mirrorIndex = 0;
        let mirrorFilter = 0;
        const filterMirrors = i => { mirrorFilter = i; mirrorScroll.y = mirrorIndex = 0; changed(); };
        const onMirrors = () => page === pageCount() - 1;
        const mirrorEnabled = () => !away && !busy && !useDemo() && !demoMode && onMirrors();
        const syncMirrors = () => {
            if (mirrors.sync) mirrors.sync();
            else if (!mirrorEnabled()) mirrors.stop();
        };
        mirrors = ctx.background || Blind.monitor(ctx.dataDir, mirrorEnabled);
        if (mirrors.attach) mirrors.attach({visible:mirrorEnabled, busy:() => busy || dev.busy || phase === 'clearing'});
        const NOSCROLL = { y: 0, max: 0 };
        const shownList = () => { const fp = pageCount() - TAIL; return page < fp ? scroll.faults : page === fp ? scroll.cc : page === fp + 1 ? scroll.ecus : onMirrors() ? mirrorScroll : NOSCROLL; };
        // a finger dragged on the page or the controller turned on it (cv.scroll): the list shown moves
        ctx.onScroll((dy) => {
            const s = shownList(), y = G.clamp(s.y + dy, 0, s.max), moved = y !== s.y;
            s.y = y;
            if (moved) changed();
            return moved;
        });
        const showOnly = (addr) => { only = addr; page = 0; scroll.faults.y = 0; changed(); };
        const when = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); };
        function scanLabel() {
            if (!scan) return phase === 'error' ? 'Сбой чтения' : '';
            const scope = scan.mask ? ' · ' + (scan.mask === 255 ? 'История FF' : 'Фильтр 0C') : '';
            const source = scan.demo ? 'Демо' : phase === 'error' ? (scan === lastReal ? 'Сбой · прошлый' : 'Сбой чтения')
                : phase === 'idle' || phase === 'scanning' ? 'Прошлый скан' : 'Скан';
            return source + ' ' + when(scan.at) + scope;
        }

        /** txt cut with "..." to at most max px wide */
        function fit(cv, txt, size, max, opt) {
            return fitText(cv, txt, size, max, opt);
        }

        /** Tile i of the four across the top: 16 apart, the last one ending where the list's panel does (1576). */
        function tile(cv, t, i, label, value, sub, col) {
            const w = (1552 - 3 * 16) / 4, x = 24 + i * (w + 16);
            G.panel(cv, t, x, 44, w, 115, label);
            const size = value.length > 3 ? 44 : 60;
            cv.text(value, x + 18, 142, size, col, { font: 'num' });
            const room = w - 48 - cv.textWidth(value, size, { font: 'num' });
            if (sub && room > 80) cv.text(fit(cv, sub, 21, room), x + w - 18, 142, 21, t.dim, { align: 'right' });
        }

        /** G20-style frame: tab bar with the page names along the top (fault pages share one tab). */
        function header(cv, t) {
            const fp = pageCount() - TAIL, sel = page < fp ? 0 : page <= fp + 2 ? page - fp + 1 : onMirrors() ? 5 : 4;
            const pl = sel === 4 ? page - fp - 3 : -1;
            const demoBadge = pl >= 0 ? plDemo() : (scan && scan.demo || (!scan && useDemo()));
            G.frame(cv, t, ['Ошибки' + (fp > 1 ? '  ' + (Math.min(page, fp - 1) + 1) + '/' + fp : ''), 'Check Control', 'Блоки', 'Шина',
                'Сверка' + (pl >= 0 ? '  ' + (pl + 1) + '/3' : ''), 'Контроль слепых зон'], sel, [demoBadge && { text: (russian() ? 'ДЕМО' : 'DEMO') }]);
        }

        function tiles(cv, t) {
            const s = scan && coverage.summary(scan), ready = s && s.read;
            const tint = !ready || phase !== 'done' ? t.dim : s.unknown ? t.warn : GO;
            tile(cv, t, 0, phase === 'error' && scan && scan === lastReal ? 'Прошлый скан' : 'Блоки прочитаны', s ? String(s.read) : '--',
                !s ? '' : s.unknown ? 'без данных ' + s.unknown : 'из ' + s.read, s && s.unknown ? t.warn : t.text);
            tile(cv, t, 1, 'Коды в памяти', ready ? String(s.stored) : '--', s && s.info ? '+ инфо ' + s.info : 'основная', ready && s.stored ? t.warn : tint);
            tile(cv, t, 2, 'Из них активны', ready ? String(s.active) : '--', 'при чтении', ready && s.active ? t.crit : tint);
            const alerts = ccView(), primary = alerts.source === 'master';
            const title = primary || alerts.source === 'unknown' ? 'Check Control' : 'Сообщения приборки';
            tile(cv, t, 3, title, primary || alerts.source === 'list' ? String(alerts.rows.length) : '--',
                primary ? 'активных' : alerts.source === 'unknown' ? 'нет данных' : alerts.source === 'list' ? 'в списке' : 'последнее',
                primary ? (alerts.rows.length ? t.warn : GO) : t.dim);
        }

        function listPanel(cv, t, title, buttons) {
            const p = G.panel(cv, t, 24, 176, 1552, 336, title);
            // the page's buttons right after its title, centred on it (where the kit runs the screen; else the bar's)
            let bx = 42 + cv.textWidth(String(title), 26, { font: 'bold' }) + 28;
            (buttons || []).forEach((b) => { bx += G.button(cv, t, bx, 189, 0, 40, b.label, b.run, b) + 12; });
            const c = diff();
            let right = scanLabel();
            if (phase === 'done' && c) right += ' · новых ' + c.fresh.size + ' · ушло ' + c.gone.length;
            if (msg) right = phase === 'scanning' ? right : msg + (right ? ' · ' + right : '');
            if (phase === 'scanning' || phase === 'clearing') {
                const w = 300, x = 1552 - w, f = ((Date.now() / 1200) % 1);
                cv.roundRect(x, 195, w, 8, 4, t.track);
                cv.roundRect(x + f * (w - 80), 195, 80, 8, 4, t.accent);
                if (phase === 'scanning' && !right) right = 'Чтение · ответов ' + replies;
                if (x - bx > 120) cv.text(fit(cv, right, 21, x - bx - 24), x - 20, 212, 21, t.text, { align: 'right' });
            } else if (right) {
                // (cut to the room the title and its buttons leave; the log has it whole)
                if (1552 - bx > 120) cv.text(fit(cv, right, 21, 1552 - bx - 24), 1552, 212, 21, phase === 'error' || /Нет подтверждения|нет проверки|повтор кодов/.test(msg) ? t.crit : t.dim, { align: 'right' });
            }
            return p;
        }

        /**
         * A list in panel p scrolled by s (scroll.<list>): its content from y top (unscrolled) to `bottom` px
         * further down, cut to the panel from y clipTop. draw(sy, from, to) draws it moved up by sy, the rows
         * between from and to only. Where nothing scrolls (no renderer to run the screen) the list draws as it
         * is: paged.
         */
        function scrolled(cv, t, p, s, key, clipTop, top, bottom, draw) {
            if (!scrolls) { draw(0); return; }
            const end = p.y + p.h - 12;                  // the list's last row ends 12 over the panel's bottom
            s.max = Math.max(0, top + bottom - end);
            s.y = G.clamp(s.y, 0, s.max);
            const sy = G.scrollPosition('dtcScroll:' + key, s);
            if (sy !== s.y) gliding = true;
            cv.clip(p.x, clipTop, p.w, p.y + p.h - 4 - clipTop);
            draw(sy, clipTop, p.y + p.h - 4);
            cv.noclip();
            if (!s.max) return;
            // where the list is: a bar at the panel's right edge
            const vis = end - clipTop, bh = Math.max(40, vis * vis / (vis + s.max));
            const bar = { x: p.x + p.w - 11, y: clipTop + (vis - bh) * sy / s.max, w: 6, h: bh };
            cv.roundRect(bar.x, bar.y, bar.w, bar.h, 3, withAlpha(t.text, 0.3));
            // the controller: the title's buttons first, then the list (its bar red while it is on it)
            cv.scroll = { y: clipTop, bar };
        }

        function drawFaults(cv, t) {
            const f = listed(), pages = scrolls ? 1 : Math.max(1, Math.ceil(f.length / perPage));
            const busy = phase === 'scanning' || phase === 'clearing';
            const p = listPanel(cv, t, (only === null ? 'Ошибки' : 'Блок ' + hex(only)) + (pages > 1 ? '  ' + (page + 1) + '/' + pages : ''), [
                { label: phase === 'scanning' ? 'Scanning...' : scan ? 'Scan again' : 'Scan now', run: () => doScan(), key: 'scan', busy },
                { label: clearArmed ? 'Yes, clear' : 'Clear all', run: () => doClear(), key: 'clear', busy: busy || phase !== 'done' || !faults().some(d=>d.mem==='fault'), color: clearArmed ? t.crit : null },
                only !== null && { label: 'All units', run: () => showOnly(null), key: 'all' },
            ].filter(Boolean));
            const mid = Math.round((p.y + p.h - G.BOTTOM) / 2);     // the messages stay centred in a taller panel
            if (!scan) {
                cv.text(phase === 'error' ? 'Нет данных. Проверьте связь с автомобилем' : phase === 'scanning' ? 'Идёт чтение' : 'Запустите сканирование при включённом зажигании', 800, 369 + mid, 32, t.dim, { align: 'center' });
                return;
            }
            if (!f.length && phase !== 'scanning') {
                const s = coverage.summary(scan);
                const checked = only === null ? s.read : coverage.read(scan.ecus.find((e) => e.addr === only));
                cv.text(checked ? 'В прочитанных данных по фильтру кодов нет' : 'Память ошибок не прочитана', 800, 347 + mid, 31, t.text, { align: 'center', font: 'bold' });
                if (s.unknown) cv.text('Есть непрочитанные блоки. Подробности на вкладке «Блоки»', 800, 405 + mid, 25, t.warn, { align: 'center' });
                return;
            }
            const rows = scrolls ? f : f.slice(page * perPage, page * perPage + perPage);
            scrolled(cv, t, p, scroll.faults, 'faults', 233, 239, rows.length * 46 - 12, (sy, from, to) => rows.forEach((d, i) => {
                const y = 239 + i * 46 - sy;    // (room under the title's buttons: 10 px, as over them)
                if (y + 41 < from || y > to) return;
                const s = statusInfo(d.status), col = d.mem === 'info' ? t.dim : t[s.sev] || t.dim;
                if (isNew(d)) cv.roundRect(36, y, 6, 34, 3, t.warn);            // new since the scan before
                // tapped: what the unit kept about this fault (its details page)
                const ty = Math.max(y - 4, from || y - 4), th = Math.min(y + 40, to || y + 40) - ty;
                if (cv.own && th >= 20) cv.target(36, ty, 1528, th, () => openDetail(d), 'fault' + d.addr + d.code + d.mem, 6);
                cv.roundRect(48, y, 170, 34, 6, withAlpha(col, 0.22));
                cv.text(phase === 'error' && scan === lastReal ? 'Прошлый скан' : statusLabel(d), 133, y + 25, 20, col, { align: 'center', font: 'bold', spacing: 0.3 });
                cv.text(d.code, 246, y + 28, 32, t.text, { font: 'bold', spacing: 0.3 });
                cv.text(fit(cv, ecuName(d.addr), 26, 680 - 420 - 16), 420, y + 27, 26, t.text);
                const txt = explanation(d.addr, d.code);
                const diagnosticOptions = { literal: true };
                if (txt) cv.text(fit(cv, txt, 22, 1552 - 680, diagnosticOptions), 680, y + 27, 22, t.text, diagnosticOptions);
                if (i < rows.length - 1) cv.fillRect(48, y + 40, 1504, 1, withAlpha(t.tick, 0.25));
            }));
        }

        function drawCC(cv, t) {
            const view = ccView(), l = view.rows;
            const source = view.source === 'list' ? 'Список приборки · активность неизвестна'
                : view.source === 'message' ? 'Последнее сообщение приборки · активность неизвестна' : 'Check Control messages';
            const p = listPanel(cv, t, source), dy = p.y + p.h - G.BOTTOM;
            if (!l.length) {
                const empty = view.source === 'master' ? 'Активных предупреждений нет'
                    : view.source === 'list' ? 'Приборка передала пустой список' : 'Нет данных о предупреждениях';
                cv.text(empty, 800, 369 + Math.round(dy / 2), 30, t.dim, { align: 'center' });
                return;
            }
            const COL = { RED: t.crit, YELLOW: t.warn, ORANGE: t.warn, GREEN: GO, WHITE: t.text };
            const rows = scrolls ? l : l.slice(0, perPage);
            scrolled(cv, t, p, scroll.cc, 'cc', 229, 231, rows.length * 47 - 7, (sy, from, to) => rows.forEach((m, i) => {
                const y = 231 + i * 47 - sy;
                if (y + 41 < from || y > to) return;
                cv.circle(66, y + 18, 9, COL[m.color] || t.dim);
                const opts = { font: 'bold', literal: true };
                cv.text(fit(cv, warning(m), 26, !Number.isInteger(m.ecu) ? 1450 : 1010, opts), 92, y + 27, 26, t.text, opts);
                if (Number.isInteger(m.ecu)) cv.text(fit(cv, ecuName(m.ecu), 22, 420), 1552, y + 27, 22, t.dim, { align: 'right' });
                if (i < rows.length - 1) cv.fillRect(48, y + 40, 1504, 1, withAlpha(t.tick, 0.25));
            }));
            if (l.length > rows.length) cv.text('Ещё ' + (l.length - rows.length), 1552, 506 + dy, 22, t.dim, { align: 'right' });
        }

        function drawEcus(cv, t) {
            const p = listPanel(cv, t, 'Блоки · коды основной памяти'), dy = p.y + p.h - G.BOTTOM;
            const l = scan ? coverage.units(scan) : [];
            if (!scrolls) l.sort((a,b)=>Number(coverage.read(a))-Number(coverage.read(b)));
            if (!l.length) { cv.text(scan ? 'No control unit answered' : 'Scan first', 800, 369 + Math.round(dy / 2), 30, t.dim, { align: 'center' }); return; }
            const cols = 5, cw = 296, ch = !scrolls && l.length > 25 ? 39 : 55;
            // a taller panel: another row of units where one fits whole; the grid stays compact (scrolled: all of them)
            const shown = l;
            scrolled(cv, t, p, scroll.ecus, 'ecus', 229, 233, Math.ceil(shown.length / cols) * ch - 6, (sy, from, to) => shown.forEach((e, i) => {
                const x = 48 + (i % cols) * (cw + 8), y = 233 + Math.floor(i / cols) * ch - sy;
                if (y + ch < from || y > to) return;
                const act = e.dtcs.some((d) => d.mem === 'fault' && (d.status & 1));
                const n = e.dtcs.filter((d) => d.mem === 'fault').length;
                const ok = coverage.read(e), col = !ok ? t.warn : act ? t.crit : n ? t.warn : phase === 'done' ? GO : t.dim;
                cv.roundRect(x, y, cw, ch - 6, 6, withAlpha(col, 0.12));
                cv.fillRect(x, y, 5, ch - 6, col);
                const name = hex(e.addr) + '  ' + (russian() ? ecuName(e.addr) : e.label || ecuName(e.addr));
                if (ch === 39) {
                    const value = coverage.state(e);
                    const width = Math.min(196,cv.textWidth(value,16,{font:'bold'}));
                    cv.text(fit(cv,name,16,cw-width-42),x+12,y+23,16,t.text);
                    cv.text(fit(cv,value,16,width+2,{font:'bold'}),x+cw-12,y+23,16,col,{align:'right',font:'bold'});
                    return;
                }
                cv.text(fit(cv, name, 20, ok ? cw - 92 : cw - 36, {font: 'bold'}), x + 15, y + (ok ? 32 : 21), 20, t.text, {font: 'bold'});
                cv.text(coverage.state(e), x + cw - 14, y + (ok ? 32 : 43), ok ? 21 : 18, col, {align: 'right', font: 'bold'});
                // tapped (or pressed with the controller): the Faults page with this unit's faults alone
                // (scrolled: the part of the tile in the panel, if it shows enough of it)
                const ty = Math.max(y, from), th = Math.min(y + ch - 6, to) - ty;
                if ((ok || e.dtcs.length) && cv.own && th >= 20) cv.target(x, ty, cw, th, () => showOnly(e.addr), 'ecu' + e.addr, 6);
            }));
        }

        /* ---------- fault details (context.js) ---------- */
        let detail = null;               // { addr, code, mem, status, ctx: readContext result | null, reading, error }
        const ctxCache = new Map();      // fault key -> its context (read once a session; Read again asks anew)
        const dkey = d => fkey(d.addr,d);
        async function readDetail(d, again) {
            const k = dkey(d);
            if (d.mem === 'info') {
                detail.error = 'Для инфопамяти подробности недоступны'; changed(); return;
            }
            if (!again && ctxCache.has(k)) { detail.ctx = ctxCache.get(k); changed(); return; }
            if (scan && scan.demo) { detail.ctx = CTX.demoContext(d.code); ctxCache.set(k, detail.ctx); changed(); return; }
            if (busy) { detail.error = 'Дождитесь окончания сканирования'; changed(); return; }
            busy = true;
            detail.reading = true; detail.error = ''; detail.ctx = null; ctxCache.delete(k); changed();
            try {
                await getDiag();
                const c = await CTX.readContext(diag, d.addr, d.code);
                ctxCache.set(k, c);
                if (detail && dkey(detail) === k) detail.ctx = c;
                log.info('fault ' + hex(d.addr) + ':' + d.code + ' context: ' + (c.ids ? c.ids.length : 'no') + ' snapshot records, '
                    + c.snapshots.length + ' read, extended ' + (c.extended ? c.extended.data.length + ' bytes' : 'none'));
            } catch (e) {
                log.warn('fault context: ' + e);
                if (detail && dkey(detail) === k) detail.error = 'Не удалось прочитать данные блока';
            }
            busy = false;
            if (detail && dkey(detail) === k) detail.reading = false;
            changed();
        }
        function openDetail(d) {
            detail = { addr: d.addr, code: d.code, mem: d.mem, status: d.status, available:d.available, ctx: null, reading: false, error: '' };
            changed();
            readDetail(d, false);
        }

        const bytesHex = (b) => b.map((x) => hex(x)).join(' ');
        /** Bytes as lines of n, for a panel. */
        const hexLines = (b, n) => { const out = []; for (let i = 0; i < b.length; i += n) out.push(bytesHex(b.slice(i, i + n))); return out; };

        function drawDetail(cv, t) {
            const d = detail, s = statusInfo(d.status), col = t[s.sev] || t.dim, c = d.ctx;
            // the fault: code, its unit, its text, and Back / Read again where the kit runs the screen
            G.panel(cv, t, 24, 44, 1552, 120, null);
            cv.roundRect(48, 62, 170, 34, 6, withAlpha(col, 0.22));
            cv.text(statusLabel(d), 133, 87, 20, col, { align: 'center', font: 'bold', spacing: 0.3 });
            cv.text(d.code, 240, 92, 38, t.text, { font: 'bold', spacing: 0.3 });
            cv.text(fit(cv, ecuName(d.addr) + '  (0x' + hex(d.addr) + ')', 24, 560), 420, 90, 24, t.text);
            const txt = explanation(d.addr, d.code);
            const literal = { literal: true };
            let first = fit(cv, txt, 21, 1000, literal);
            const extra = russian() && RU.detail(hex(d.addr) + ':' + d.code, txt);
            if (extra) {
                cv.text(first, 48, 121, 21, t.text, literal);
                cv.text(fit(cv, extra, 19, 1000, literal), 48, 148, 19, t.dim, literal);
            } else if (first === txt) cv.text(first, 48, 140, 21, t.text, literal);
            else {
                first = first.slice(0, -3).replace(/\s+\S*$/, '') || first.slice(0, -3);
                cv.text(first, 48, 121, 21, t.text, literal);
                cv.text(fit(cv, txt.slice(first.length).trim(), 21, 1000, literal), 48, 148, 21, t.text, literal);
            }
            cv.text(fit(cv, scanLabel(), 18, 477), 1552, 140, 18, phase === 'error' ? t.warn : t.dim, {align: 'right'});
            let bx = 1552;
            [{ label: 'Back', run: () => { detail = null; changed(); }, key: 'dback' },
                { label: d.reading ? (russian() ? 'Чтение…' : 'Reading...') : 'Read again', run: () => readDetail(d, true), key: 'dagain', busy: d.reading || d.mem === 'info' || (scan && scan.demo) }]
                .forEach((b) => { const w = cv.own ? Math.max(40 * 2.4, cv.textWidth(b.label, 40 * 0.36, { font: 'bold', spacing: 0.3 }) + 40 * 0.9) : 0; bx -= w; G.button(cv, t, bx, 60, w, 40, b.label, b.run, b); bx -= 12; });
            if (!cv.own) cv.text((russian() ? '«Подробнее» — следующая ошибка. «Дальше» — назад' : 'Fault details: the next fault.  Next page: back'), 1552, 92, 18, t.dim, { align: 'right' });

            // the status byte, bit by bit (standard, so it can be said in words)
            G.panel(cv, t, 24, 176, 500, 336, (russian() ? 'Что зафиксировал блок' : 'Status, in words'));
            CTX.statusBits(d.status).forEach((b, i) => {
                const y = 250 + i * 33;
                const supported = d.available == null || !!(d.available & (1 << i));
                if (!supported) b.on = false;
                cv.circle(56, y - 7, 8, b.on ? (i === 0 || i === 7 ? t.crit : i === 3 || i === 2 ? t.warn : t.accent) : withAlpha(t.dim, 0.35));
                cv.text(russian() ? RU.bits[i] : b.name, 74, y, 19, b.on ? t.text : t.dim, { font: b.on ? 'bold' : 'label' });
                cv.text(!supported ? '—' : russian() ? (b.on ? 'Да' : 'Нет') : fit(cv, b.words, 15, 210), 508, y, 15, t.dim, { align: 'right' });
            });

            // snapshot records: what was measured when the fault was stored
            const sp = G.panel(cv, t, 540, 176, 560, 336, (russian() ? 'Данные при записи кода' : 'Snapshot records'));
            const busyText = d.reading ? (russian() ? 'Чтение · ' : 'Reading from ') + ecuName(d.addr) + '...' : d.error || '';
            if (!c) {
                cv.text(busyText || 'Not read yet', 564, 262, 20, d.error ? t.crit : t.dim);
            } else {
                const ids = c.ids, nrc = c.refused.snapshots;
                const head = russian() ? (ids === null ? (nrc !== undefined ? coverage.refusal(nrc) : c.silent.length ? 'Блок не ответил на запрос данных' : 'Нет списка записей')
                    : !ids.length ? 'Условия при появлении ошибки не записаны' : 'Записей ' + ids.length + ' · прочитано ' + c.snapshots.length)
                    : ids === null ? (nrc !== undefined ? 'The unit does not give snapshots (' + (NRC[nrc] || 'NRC ' + hex(nrc)) + ')' : c.silent.length ? 'No answer to the snapshot list' : 'No snapshot list')
                    : !ids.length ? 'No snapshot stored for this fault' : ids.length + ' record' + (ids.length > 1 ? 's' : '') + ' (' + c.snapshots.length + ' read)';
                cv.text(head, 564, 248, 19, t.text, { font: 'bold' });
                const ch = CTX.chartable(c.snapshots), rowsEnd = ch ? 384 : 500;
                c.snapshots.slice(0, Math.floor((rowsEnd - 274) / 30)).forEach((r, i) => {
                    const y = 282 + i * 30, n = CTX.asNumber(r.data);
                    cv.text('Record ' + (r.record === null ? '?' : r.record), 564, y, 18, t.text, { font: 'bold' });
                    cv.text(r.did === null ? (russian() ? 'пусто' : 'empty') : 'ID ' + hex(r.did, 4) + (r.count > 1 ? ' +' + (r.count - 1) : ''), 680, y, 17, t.dim);
                    cv.text(fit(cv, bytesHex(r.data) || '-', 17, 230), 800, y, 17, t.text);
                    if (n !== null) cv.text('= ' + n, 1084, y, 17, t.accent, { align: 'right', font: 'bold' });
                });
                if (ch) {
                    const xs = ch.points.map((p) => p[0]), ys = ch.points.map((p) => p[1]);
                    const lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), pad = Math.max(1, (hi - lo) * 0.2);
                    G.chart(cv, t, 556, 400, 532, 104, { xMin: Math.min.apply(null, xs), xMax: Math.max(Math.max.apply(null, xs), Math.min.apply(null, xs) + 1), xStep: 1,
                        yMin: Math.floor(lo - pad), yMax: Math.ceil(hi + pad), xFmt: (v) => '#' + v, padLeft: 56,
                        series: [{ pts: ch.points, color: t.accent, width: 3 }] });
                    cv.text('ID ' + hex(ch.did, 4) + (russian() ? ' · значение по записям' : ' as a number, record by record'), 1084, 396, 15, t.dim, { align: 'right' });
                }
            }

            // extended data: kept as the unit sent it
            G.panel(cv, t, 1116, 176, 460, 336, (russian() ? 'Дополнительные данные' : 'Extended data'));
            if (!c) cv.text(d.reading ? (russian() ? 'Чтение…' : 'Reading...') : '', 1140, 262, 20, t.dim);
            else {
                const e = c.extended, nrc = c.refused.extended;
                if (!e) cv.text(russian() ? (nrc !== undefined ? coverage.refusal(nrc) : 'Нет ответа') : nrc !== undefined ? 'Not given (' + (NRC[nrc] || 'NRC ' + hex(nrc)) + ')' : 'No answer', 1140, 248, 19, t.dim);
                else {
                    cv.text(e.data.length + (russian() ? ' байт' : ' bytes'), 1140, 248, 19, t.text, { font: 'bold' });
                    hexLines(e.data, 8).slice(0, 5).forEach((l, i) => cv.text(l, 1140, 284 + i * 28, 18, t.text, { font: 'num' }));
                }
                (russian() ? ['Здесь блок может хранить пробег и счётчики.', 'Значение отдельных байтов зависит от блока.', 'Приложение показывает их без расшифровки.'] : ['Counters and mileage live here on', 'most units; which byte is which is', 'in BMW\'s tables, not in this app.']).forEach((l, i) => cv.text(l, 1140, 430 + i * 24, 16, t.dim));
            }
        }

        /* ---------- Bus: how fast the units answer us ---------- */
        function drawBus(cv, t) {
            const demo = (scan && scan.demo) || (!scan && useDemo());
            const tm = demo ? (drawBus.demo || (drawBus.demo = CTX.demoTiming((scan ? scan.ecus : DEMO.ecus).map((e) => e.addr)))) : timing;
            const l = tm.list(), ps = tm.perSecond();
            const p = G.panel(cv, t, 24, 44, 1000, 468, (russian() ? 'Время ответа блоков' : 'How fast each unit answers us'));
            if (!l.length) {
                (russian() ? ['Время ответа ещё не измерялось.', '', 'Запустите сканирование и вернитесь на эту вкладку.'] : ['No answers timed yet.', '', 'Each scan, fault detail or name lookup is timed:', 'scan once and come back here.'])
                    .forEach((x, i) => cv.text(x, 48, 130 + i * 32, 21, i ? t.dim : t.text, { font: i ? 'label' : 'bold' }));
            } else {
                const top = l.slice(0, 9), mx = Math.max.apply(null, top.map((u) => u.max)) || 1, x0 = 330, bw = 520;
                cv.text((russian() ? 'Среднее' : 'Average'), x0, 114, 14, t.dim, { font: 'bold', spacing: 0.3 });
                cv.text((russian() ? 'Самый долгий ответ' : 'slowest'), x0 + bw, 114, 14, t.dim, { align: 'right' });
                cv.text((russian() ? 'Последний' : 'Last'), 990, 114, 14, t.dim, { align: 'right', font: 'bold', spacing: 0.3 });
                top.forEach((u, i) => {
                    const y = 148 + i * 38, col = u.avg > 1000 ? t.crit : u.avg > 250 ? t.warn : GO;
                    const nm = fit(cv, ecuName(u.addr), 19, u.pending ? 190 : 270);
                    cv.text(nm, 48, y + 6, 19, t.text);
                    if (u.pending) cv.text((russian() ? 'пауз ' + u.pending : u.pending + 'x wait'), 56 + cv.textWidth(nm, 19), y + 6, 15, t.warn);
                    cv.roundRect(x0, y - 8, bw, 14, 7, t.track);
                    cv.roundRect(x0, y - 8, Math.max(10, bw * u.avg / mx), 14, 7, col);
                    cv.fillRect(Math.round(x0 + bw * u.max / mx) - 1, y - 12, 3, 22, withAlpha(t.text, 0.7));
                    cv.text(Math.round(u.avg) + (russian() ? ' мс' : ' ms'), x0 + bw + 14, y + 6, 18, t.text, { font: 'num' });
                    cv.text(u.last === null ? '--' : String(Math.round(u.last)), 990, y + 6, 17, t.dim, { align: 'right' });
                });
                cv.text((russian() ? 'Полоса — среднее время ответа, белая отметка — самое долгое. Паузы — блок запросил время на ответ.' : 'Bar: the average answer time. White tick: the slowest. "wait": the unit said it needs longer (NRC 78).'), 48, 500, 16, t.dim);
            }
            G.panel(cv, t, 1040, 44, 536, 250, (russian() ? 'Запросов в секунду' : 'Our requests a second'));
            const peak = Math.max(4, Math.max.apply(null, ps));
            G.chart(cv, t, 1052, 104, 512, 180, { xMin: -60, xMax: 0, yMin: 0, yMax: Math.ceil(peak / 2) * 2, xFmt: (v) => (v ? v + (russian() ? ' с' : ' s') : (russian() ? 'сейчас' : 'now')),
                series: [{ pts: ps.map((n, i) => [i - 59, n]), color: t.accent, width: 2.5, fill: 0.18 }] });
            cv.text(ps.reduce((a, b) => a + b, 0) + (russian() ? ' за минуту' : ' in the last minute'), 1556, 82, 16, t.dim, { align: 'right' });
            G.panel(cv, t, 1040, 310, 536, 202, (russian() ? 'Что показывает график' : 'What this shows'));
            (russian() ? ['Здесь показано, как быстро блоки отвечают', 'на запросы приложения. Общую нагрузку', 'на сеть автомобиля приложение не видит.', '', 'Эта вкладка сама не отправляет запросов.'] : ['Only how this app\'s own requests are answered:', 'from the moment one goes out until the unit', 'replies. The real load on the car\'s buses is', 'not visible to apps, so it is not shown here.', 'Nothing here sends anything by itself.'])
                .forEach((x, i) => cv.text(x, 1064, 384 + i * 26, 17, i === 4 ? t.text : t.dim));
        }

        let drawn = -1, mirrorDrawAt = 0, drawnCc = -1;
        let firstFrame = true;
        async function render(force) {
            if (away || !ui.isVisible('MAIN') || !canDraw()) return;
            const live = page >= pageCount() - TAIL + 3;
            if (onMirrors()) {
                if (mirrorEnabled()) mirrors.tick(diag);
                const now = Date.now();
                if (!force && !gliding && version === drawn && now >= mirrorDrawAt && now - mirrorDrawAt < 200) return;
                mirrorDrawAt = now;
            }
            const ccFresh = cc.freshness(Date.now());
            if (!force && !live && drawnCc === ccFresh && drawn === version && !gliding && phase !== 'scanning' && phase !== 'clearing') return;
            drawnCc = ccFresh;
            drawn = version;
            gliding = false;
            const t = ctx.theme();
            const cv = ctx.canvas(W, H).clear(t.bg);
            const fp0 = pageCount() - TAIL;
            scrolls = !!cv.own;
            perPage = PER_PAGE + Math.floor((G.pageBottom(cv) - G.BOTTOM) / 47);     // rows of 47 px (drawCC; drawFaults' are 46)
            const fp = pageCount() - TAIL;
            // fewer or more fault pages now (the room below the page came or went): Check Control and Control
            // units stay the pages shown
            if (fp !== fp0) page = page >= fp0 ? fp + page - fp0 : Math.min(page, fp - 1);
            page = Math.min(page, pageCount() - 1);
            if (detail && page < fp) drawDetail(cv, t);
            else if (onMirrors()) {
                MirrorView.draw(cv,t,mirrors,{scan:lastReal, busy, demo:useDemo(), when, scrolled, scroll:mirrorScroll,
                    index:mirrorIndex, filter:scrolls ? mirrorFilter : 0, select:filterMirrors});
            }
            else if (page >= fp + 3) { const p = plCurrent(), d = plDemo(); PV.draw(cv, t, page - fp - 3, p, { now: d ? p.now : Date.now(), demo: d }); }
            else if (page === fp + 2) drawBus(cv, t);
            else {
                tiles(cv, t);
                if (page < fp) drawFaults(cv, t); else if (page === fp) drawCC(cv, t); else drawEcus(cv, t);
            }
            if (detail && detail.reading) gliding = true;
            header(cv, t);
            await ui.image('MAIN_GFX', cv);
            if (firstFrame) { firstFrame = false; log.info('first frame done'); }
        }

        ui.onClick('BTN_SCAN', () => { doScan(); });
        ui.onClick('BTN_CLEAR', () => { doClear(); });
        // on the Faults page where the kit runs the screen (a fault tapped opens its details)
        ctx.hideButton('BTN_SCAN');
        ctx.hideButton('BTN_CLEAR');
        ctx.hideButton('BTN_DETAIL');
        ctx.onLayout(changed);           // (it draws only on changes: a new layout is one)
        ui.onClick('BTN_PAGE', () => { detail = null; page = (page + 1) % pageCount(); changed(); });
        // tabs: Faults (opened again: its next page of faults), Check Control, Control units, Bus, Plausibility
        // (opened again: its next page)
        ctx.onTab((i) => {
            const fp = pageCount() - TAIL;
            if (i === 0 && detail) detail = null;                 // Faults again: back to the list
            else if (i === 0 && page < fp) page = (page + 1) % fp;
            else if (i === 4) page = page >= fp + 3 && !onMirrors() ? fp + 3 + (page - fp - 2) % 3 : fp + 3;
            else if (i === 5) { page = fp + 6; mirrorScroll.y = mirrorIndex = 0; }
            else page = i === 0 ? 0 : fp + i - 1;
            if (i !== 0) detail = null;
            changed();
        });
        ui.onClick('BTN_DETAIL', () => {
            if (onMirrors()) { mirrorIndex++; changed(); return; }
            // the first fault on the page, then the next one each press; on another page: the Faults page's first
            const fp = pageCount() - TAIL, l = listed();
            if (!l.length) { msg = scan ? 'Нет записей для просмотра' : 'Scan first'; changed(); return; }
            if (page >= fp) page = 0;
            const i = detail ? (l.findIndex((d) => d.addr === detail.addr && d.code === detail.code && d.mem === detail.mem) + 1) % l.length : (scrolls ? 0 : page * perPage);
            openDetail(l[Math.min(i, l.length - 1)]);
        });

        let scannedOnOpen = false, autoTimer = null, stopped = false;
        const canDraw = ctx.app && ctx.app.on && ctx.onPanic && ui.rhmi
            ? require('./foreground').attach(ctx, undefined, cancelAuto) : () => true;
        var loop = ctx.loop('MAIN', 2, () => render(false));
        function cancelAuto() {
            if (autoTimer !== null) clearTimeout(autoTimer);
            autoTimer = null;
        }
        const wantsAuto = () => !away && !stopped && !scannedOnOpen && !busy && ui.isVisible('MAIN') && settings.get('autoScan');
        const maybeAuto = () => {
            if (!wantsAuto()) return cancelAuto();
            if (autoTimer !== null) return;
            autoTimer = setTimeout(() => {
                autoTimer = null;
                if (wantsAuto()) doScan();
            }, 1500);
        };
        if (ctx.onPanic) ctx.onPanic(on => { stopped = on; if (on) { cancelAuto(); disarm(); } });
        // back from Settings or an HMI popup: draw again at once, and once more when the renderer's surface
        // is up - this app only draws when something changed, so the screen would otherwise stay empty
        // until the next change (e.g. Next page)
        const redraw = () => { changed(); setTimeout(changed, 600); };
        const shown = (on) => {
            away = !on;
            if (!on) { cancelAuto(); disarm(); }
            else {
                buttonText('BTN_SCAN', phase === 'scanning' ? 'Scanning...' : scan ? 'Scan again' : 'Scan now');
                buttonText('BTN_CLEAR', clearArmed ? 'Yes, clear' : 'Clear all');
            }
            listen(on); plListen(plWanted());
            syncMirrors();
            if (!on) mirrors.history.flush();
            if (!on && phase === 'done') { phase = 'idle'; msg = ''; }
            if (on) { getDiag().catch(err=>log.warn('diagnostics: '+err)); maybeAuto(); redraw(); }
        };
        ui.onVisible((name, on) => { if (name === 'MAIN') shown(on); });
        if (ui.onFocus) ui.onFocus((name, on) => { if (name === 'MAIN' && on) redraw(); });
        if (ui.isVisible('MAIN')) shown(true);
        function resetMode() {
            dev.reset(null);
            if (clearArmed) { clearTimeout(clearArmed); clearArmed = null; buttonText('BTN_CLEAR', 'Clear all'); }
            demoMode = useDemo();
            scan = demoMode ? null : lastReal;
            phase = 'idle'; msg = ''; page = 0; only = null; detail = null; ctxCache.clear();
        }
        settings.onChange(() => { plListen(plWanted()); maybeAuto(); changed(); });
        if (!away) render(true).catch((e) => log.warn('first render: ' + e));
    },
});

/* Plausibility demo: 12 minutes of a made-up drive, replayed into a Sanity of its own: six gears, the oil sensor
 * reading 40 C low (ODD), the forward g going quiet for half of every minute (LATE) and one outside temperature
 * jump. Never saved. */
function makePlausibilityDemo(now) {
    const s = new Sanity({});
    s.runMs = 0;
    const K = [118, 72, 50, 38, 30, 25];
    const base = now - 50000;                                           // so that now falls in a quiet part
    let gear = 2, last = null;
    const at = (ms) => {
        const x = ms / 1000;
        const speed = Math.max(0, 75 + 35 * Math.sin(x / 23) + 12 * Math.sin(x / 7));
        while (gear < 5 && speed * K[gear] > 2600) gear++;
        while (gear > 0 && speed * K[gear] < 1300) gear--;
        return { speed, rpm: Math.max(800, speed * K[gear]) };
    };
    const step = (ms) => {
        const d = at(ms), x = ms / 1000;
        s.feed('speed', d.speed, ms);
        s.feed('rpm', d.rpm, ms);
        if (last) {
            const g = (d.speed - last.speed) / 3.6 / ((ms - last.t) / 1000) / 9.80665;
            if ((((ms - base) % 60000) + 60000) % 60000 < 32000) s.feed('gLong', g, ms);        // quiet the rest of each minute
        }
        last = { t: ms, speed: d.speed };
        if (ms % 1000 < 100) {
            s.feed('coolant', 90 + Math.sin(x / 90), ms);
            s.feed('oil', 52 + Math.sin(x / 70), ms);
            // one bad reading 6 minutes ago: the outside temperature jumps 7 C for a second
            s.feed('outside', 4.5 + 0.3 * Math.sin(x / 300) + (Math.abs(ms - (now - 360000)) < 600 ? 7 : 0), ms);
        }
        if (ms % 200 < 100) s.tick(ms);
    };
    let t = now - 12 * 60000;
    t -= t % 100;
    for (; t <= now; t += 100) step(t);
    s.now = now;
    s.advance = (n) => { for (; t <= n; t += 100) step(t); s.now = n; };
    return s;
}
module.exports._makePlausibilityDemo = makePlausibilityDemo;
