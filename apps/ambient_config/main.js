'use strict';
/**
 * Ambient config - any colour on the car's ambient light, animations, and a look for each driving mode.
 *
 * G32 Light: cabin overview and indicator editor over the original controls.
 * Tabs:
 *   Colour         palette, fine hue and white for the whole car, the upper lights or the lower ones, the
 *                  brightness, and the car from above lit as the car is; Original colour gives the light back
 *   Animations     Solid, Breathing, Rainbow, Smooth fade, Colour wave, how fast, shown moving on the car picture;
 *                  Turn signal glow (that side's door lines blink in a chosen colour), Open door red (its line blinking) and
 *                  Hazard red (four upper door strips, timed by BMW when available), each off until switched on
 *   Driving modes  for each driving mode the car has: Choose colour (the Colour and Animations tabs change that mode's
 *                  look until Done), the animation button stepping through them, or Original colour (BMW's); with
 *                  nothing chosen, the Colour tab's colour; welcome sweep, Sport pulse, Redline's shift flash
 *   Favourites     preview a saved look before applying it
 * Effect and speed drafts stay on screen until applied. The lights are driven through the body controller (lights.js); a car
 * whose body controller does not answer keeps BMW's own colours (ambient.js), offered on the Colour tab.
 * It runs from the platform's start (app.json "autostart"): the look and the driving modes work with the app closed.
 * With IterioDev's Comfort tool writing the same lights (others.js: its own ambient colour on), it stands aside (no
 * light writes until that is off or Comfort is gone) and the UI reports the conflict.
 */
const mgu = require('./kit/mgu');
const Studio = require('./studio');
const G = Object.assign({}, require('./kit/gauges'), { panel: Studio.panel });
const Favourites = require('./favourites');
const { LightDiag } = require('./light-diag');
const {conditionOf} = require('./kit/condition');
const { watchPower } = require('./kit/condition');
const { Ambient, SLOTS } = require('./ambient');
const { Lights } = require('./lights');
const { Control, GLOW, FAVS } = require('./control');
const { TurnSync, shiftOf, periodOf } = require('./turn-sync');
const { Others, description: comfortDescription } = require('./others');
const { gateChecks, gateWhy, secondsOf } = require('./strobe');
// the strobe with your own light sequence and Stealth (lamps.js, presets.js, seqview.js: from Exterior Lights, PR #254)
const { Lamps, stealthWhy, playWhy } = require('./lamps');
const Presets = require('./presets');
const Programs = require('./front-programs');
const { drawSequencer, drawStealth } = require('./seqview');
const { Lever, beamOf, pullsOf, holdOf } = require('./lever');
const Parked = require('./lever-speed');
const Effects = require('./effects');
const Modes = require('./modes');
const { drawCarView, MAX_PITCH, MAX_ROLL } = require('./carview');
const S = require('./scenes');

const W = 1600, H = 520;
// Keep the original internal page numbers for hardware hold/strobe guards.
const HOME = -1, TURNS = -2, NIGHT = -3;
const TOP_TABS = ['Салон', 'Стиль', 'Авто', 'Фары'];
const MODE_NAMES = { sport: 'Sport', comfort: 'Comfort', eco: 'Eco Pro', adaptive: 'Adaptive', hybrid: 'Hybrid', electric: 'Electric' };
const QUICK = [['Red', [255, 0, 0]], ['Orange', [255, 100, 0]], ['Amber', [255, 170, 0]], ['Yellow', [255, 235, 0]], ['Green', [0, 255, 60]],
    ['Cyan', [0, 230, 255]], ['Blue', [0, 70, 255]], ['Violet', [120, 60, 255]], ['Pink', [255, 40, 170]], ['White', [255, 255, 255]]];
const Colour = require('./colour');
const TurnView = require('./turn-view');
const TURN_QUICK = QUICK.map(([name,value])=>[name,name==='Green'?GLOW:value]);

const ON_BY_DEFAULT = ['follow', 'flashAlerts'];
const MOVE_DRAW_MS = 250;            // a moving scene's picture: at most 4 a second
const FIND_LATER_MS = 5000;          // lights known from an earlier start: read again once the first colour is out
const FAULT_RECHECK_MS = 30000;      // a light faulty at the search: read again this long after our colour is on
const IDLE_MS = 15 * 60000;          // without the car's own state: not driven nor the app used this long = parked and left
/* The doors (DoorsWindowsRoofMirrors.CentralLockingSystemAndPanelStatus): each door's switch, open = 1 or ..._OFFEN. */
const DOOR_FIELDS = { statusDoorSwitchDRD: 'driver front', statusDoorSwitchPSD: 'passenger front', statusDoorSwitchDRDR: 'driver rear',
    statusDoorSwitchPSDR: 'passenger rear' };
const doorsOf = (v) => Object.keys(DOOR_FIELDS).filter((k) => v && (v[k] === 1 || /_OFFEN$/.test(String(v[k])))).map((k) => DOOR_FIELDS[k]);
const DAY_NIGHT = { KEINE_AENDERUNG: 0, TAG: 1, NACHT: 2, SIGNAL_UNGUELTIG: 3 };

const LOOKS = [['Две короткие','60'],['Две долгие','100'],['Две затяжные','150']];

/* The strobe's options as the Strobe page has them (its buttons' settings), for its Start and the flasher lever. */
function strobeOptions(settings, strobe, fromLever) {
    const cyc = (key, vals, def) => { const v = String(settings.get(key) || def); return vals.indexOf(v) >= 0 ? v : def; };
    const pattern = ['both', 'alternate', 'police'].indexOf(settings.get('strobePattern')) >= 0 ? settings.get('strobePattern') : 'police';
    const o = { lights: strobe && strobe.patterns && settings.get('strobeLights') === 'high' ? 'high' : 'all', pattern,
        rate: settings.get('strobeRate') || 'normal', burst: cyc('policeBurst', ['1', '2', '3', '4'], '2'),
        flashMs: cyc('strobeFlashMs', ['50', '60', '80', '100', '150'], '60'), order: cyc('policeOrder', ['lbr', 'lrb', 'lr'], 'lbr') };
    o.seconds=secondsOf(settings.get('strobeSeconds'));
    o.fromLever=fromLever===true;
    if (strobe && strobe.kind === 'fn') o.every = +cyc('strobeEvery', ['0', '250', '333', '500', '1000'], '0');
    return o;
}

async function background(bg) {
    const { settings, signals, log } = bg;
    const ambient = new Ambient({ settings, signals, log });
    const scan=new (require('./turn-fields').TurnFields)();
    ambient.on('lightSample',value=>scan.observe(5,value,Date.now()));
    await ambient.start();
    const diag = await new LightDiag(signals, log).init();
    diag.interactive = true;
    diag.quiet = true; diag.busyLog = false;
    // the lights found at an earlier start: the colour goes out at once, and the buses are read again after it
    S.setDecor(settings.get('decorWith'));
    // light reads that failed (busy or silent) READ_FAILS times in a row: the body module's write is tried first and the
    // reads are left out, as they hang it on some cars (#197, lights.js "Blind")
    const READ_FAILS = 3;
    // keepColour (no button yet, true in settings.json): breathing in two colours as one brightness write a bus, the
    // colour bytes FF ("no change"); not shown on a car yet, an FF taken as 255 would show white (lin.js brightFrame)
    const lights = new Lights({ diag, log, known: settings.get('lightsKnown'), writeFirst: (Number(settings.get('lightsReadFails')) || 0) >= READ_FAILS,
        keepColour: settings.get('keepColour') === true });
    if (lights.keepColour) log.info('lights: keepColour on: breathing in two colours sets the brightness alone (FF colour bytes)');
    const control = new Control({ settings, lights, ambient, log });
    control.start();
    // with the lights answering, the driving modes' looks replace BMW's colours by mode (ambient.js)
    lights.on('change', () => { ambient.slotsOff = lights.lights.length > 0; });
    lights.on('found', (l) => settings.set('lightsKnown', l));
    // lights that did not answer: asked again every 2 min while the car is in use (parked and left: the car sleeps)
    const again = () => setTimeout(() => { if (control._away) again(); else find(); }, 120000);
    const counted = (l) => {
        const n = Number(settings.get('lightsReadFails')) || 0;
        if (l.length && !lights.blind) { if (n) settings.set('lightsReadFails', 0); }
        else if (!l.length && lights.readFail && !control._away) {
            settings.set('lightsReadFails', n + 1);
            if (n + 1 >= READ_FAILS && !lights.writeFirst) { lights.writeFirst = true; log.info('lights: the reads failed ' + (n + 1) + ' times: the write is tried first from now'); }
        }
        return l;
    };
    const find = () => lights.find().then(counted).then((l) => { if (!l.length) again(); }, (e) => { log.warn('lights: ' + e); again(); });
    setTimeout(find, lights.lights.length ? FIND_LATER_MS : 0);
    // a light read as faulty at the search may only have been off (IterioDev's Comfort 0.6.5: an M8's footwells read
    // "faulty" with the car off and clean later): read once more FAULT_RECHECK_MS after our colour is on, once a start
    let faultCheck = null;
    lights.on('change', () => {
        if (faultCheck || lights.state !== 'ours' || !lights.lights.some((l) => l.fault)) return;
        faultCheck = setTimeout(() => {
            log.info('lights: ' + lights.lights.filter((l) => l.fault).map((l) => l.name).join(', ') + ' reported a fault at the search: read again, the lights on');
            find();
        }, FAULT_RECHECK_MS);
    });
    signals.watch('de.bmw.infotainment.vehicle.Vehicle', '1', {
        statusDayNightChangeOver: (v) => {
            scan.observe(6,v,Date.now());
            const x = v && typeof v === 'object' ? v.dayNightChangeOver : v, c = typeof x === 'string' ? DAY_NIGHT[x] : x;
            if (c === 1 || c === 2) control.night(c === 2);
        },
    }, log).catch((e) => log.warn('day / night: ' + (e && e.message || e)));
    // the car locked and left (parked, standby: nobody in it) gives the lights back and nothing is written, so the car
    // can sleep; living, ignition, driving: ours again. A car that has not said its state: not driven and the app not
    // used for IDLE_MS counts as left
    let stateSeen = false, activeT = Date.now(), carState, headUnitOff = false;
    // away: the car locked and left, or the head unit off (nobody using it, going to sleep) with the ignition off: the
    // lights given back while the diagnostic link still sends (its sleep guard holds everything a minute later)
    const awayNow = () => control.away((carState !== undefined && carState <= 3) || (headUnitOff && !(carState >= 7)));
    watchPower(signals, log, (on) => { headUnitOff = !on; log.info('head unit ' + (on ? 'on' : 'off: the lights given back')); awayNow(); });
    const active = () => { activeT = Date.now(); if (!stateSeen && control._away) control.away(false); };
    // the state from either of the car's two copies (some cars send only the one without a CRC); without one, the
    // partial networks it keeps awake, numbered the same (KOM_PARKEN... = 1-3, no communication = parked)
    const conditionFrom = (v) => {
        const n = conditionOf(v && v.statusConditionVehicle);
        if (n !== undefined) return n;
        const p = v && v.controlBasePartialNetworks;
        if (p === 0 || p === 'KEINE_KOMMUNIKATION') return 1;
        return conditionOf(typeof p === 'string' ? p.replace(/^KOM_/, '') : p);
    };
    const sources = new Set();
    const onCondition = (field) => (v) => {
        const n = conditionFrom(v);
        if (n === undefined) return;
        if (!sources.has(field)) { sources.add(field); log.info('vehicle state: from ' + field + ' (' + n + ')'); }
        stateSeen = true;
        carState = n;
        awayNow();
    };
    signals.watch('de.bmw.infrastructure.VehicleCondition', '1', {
        VehicleCondition: onCondition('VehicleCondition'),
        vehicleConditionNoCrc: onCondition('vehicleConditionNoCrc'),
    }, log).catch((e) => log.warn('vehicle state: ' + (e && e.message || e)));
    // Reuse the speed service proxy for a read-only check of statusLightStatus.
    const vehicle='de.bmw.infotainment.vehicle.Vehicle2';
    const vehicleWatch=signals.watch(vehicle, '1', {
        statusCarSpeed2: (v) => {
            const k = v && v.speedVehicleCentreOfGravity;
            if (typeof k === 'number' && k !== 65535 && k * 0.015625 > 1 && k * 0.015625 < 400) active();
        },
    }, log).catch((e) => log.warn('speed: ' + (e && e.message || e)));
    setInterval(() => {
        if (stateSeen || control._away || Date.now() - activeT <= IDLE_MS) return;
        log.info('vehicle state: none from the car, not driven or used for ' + IDLE_MS / 60000 + ' min: parked');
        control.away(true);
    }, 30000);
    control.sync = new TurnSync(control);
    control.sync.monitor.scan=scan;
    for(const iface of ['de.bmw.infotainment.misc.ComfortFunctionIuK','de.bmw.infotainment.vehicle.Vehicle']){
        control.sync.monitor.config({iface,signals});
    }
    control.sync.watch(signals, log);
    vehicleWatch.then(result=>{
        control.sync.monitor.vehicle.group={signals,iface:vehicle,result,error:result && result.error};
        control.sync.reader.update();
        const monitor=control.sync.monitor, def=monitor.definition(monitor.vehicle);
        if(def && (def.notifier || def.event) && result && result.proxy && signals.on){
            Promise.resolve(signals.on(result.proxy,'statusLightStatus',value=>{
                if(!control._away && !control.sync.reader.closed)
                    monitor.vehicleValue(value,control.sync.clock.now(),false);
            },log)).catch(e=>{monitor.vehicle.failed=String(e).slice(0,200);});
        }
    });
    signals.watch('de.bmw.body.DoorsWindowsRoofMirrors', '1', { CentralLockingSystemAndPanelStatus: (v) => control.doors(doorsOf(v)) }, log)
        .catch((e) => log.warn('doors: ' + (e && e.message || e)));
    settings.onChange((key) => {
        if(key==='turnGlow' || key==='hazardRed')control.sync.reader.update();
        if (key === 'turnGlow' || key === 'hazardRed' || key === 'turnSync' || key === 'turnShift' || key === 'turnPeriod') control.sync.refresh();
        if (key === 'nightDim' || key === 'dayOff') control.night(null);
        if (key === 'decorWith') { S.setDecor(settings.get('decorWith')); lights.redraw(); }
        if (key === 'follow') control.apply();
        if (key === 'turnGlow' || key === 'turnRgb' || key === 'turnFrontOnly' || key === 'doorRed' || key === 'hazardRed' || key === 'drive' || key === 'blinkBoth' || key === 'footwellDoor' || key === 'footwellCar') control.signals();
        if (key === 'doorCar') control.carDoorSetting();
    });
    const others = new Others({ log }).start();
    // IterioDev's Comfort tool writes the same lights while its own ambient colour is on: then ours stand aside (no
    // writes, so the two don't fight and the lights don't jump), and carry on once it is off or gone. Comfort running
    // for the Seats app alone (its ambient off) leaves the lights to us (others.js).
    const besideComfort = () => {
        lights.hold('comfort', others.comfort);
        if (others.comfort) log.warn('lights: paused, Comfort ' + others.status);
    };
    others.on('change', besideComfort);
    besideComfort();
    // the high beam strobe and the light show (strobe.js): only for use on private property, behind its setting,
    // with someone in the car. Screen starts need a fresh zero from lever-speed.js.
    // The independently opted-in lever has its own check.
    const parked = Parked.watch(bg, log, v => {
        if (!control._away) control.parking.speed(v);
    });
    control.parking.watch(signals, log, () => !control._away);
    const checks = () => gateChecks({ setting: settings.get('strobe') === true, stealth: settings.get('stealth') === true, away: control._away, moving: leverMotion(Date.now()) });
    // Stop all (kit/panic.js) from any app: nothing new starts until it ends
    let panicked = false;
    // Both sequence editors require a fresh standstill at every step, including
    // after waiting for the diagnostic channel. The lever's driving option is unrelated.
    const gate = (what) => {
        if (lights._holds && lights._holds.has('turn-probe')) return 'Идёт замер фар';
        if (panicked) return 'Stopped by Stop all';
        if (strobe.restoreWarning) return strobe.restoreWarning;
        return gateWhy(checks(), what);
    };
    // the high beam's channels learned on a headlight unit, kept in the data folder
    const fs = require('fs'), path = require('path');
    const chFile = bg.dataDir ? path.join(bg.dataDir, 'strobe_channels.json') : null;
    let channels = null;
    try { channels = chFile ? JSON.parse(fs.readFileSync(chFile, 'utf8')) : null; } catch (e) { channels = null; }
    // while the strobe runs, the ambient lights stop writing (the gateway takes one request at a time: theirs in
    // between got the strobe's refused)
    const strobe = new Lamps({ diag, log, allowed: gate, channels, hold: (on) => lights.hold('strobe', on),
        leverReady: () => leverReady(Date.now()) });
    strobe.on('learned', (c) => { try { if (chFile) fs.writeFileSync(chFile, JSON.stringify(c)); } catch (e) { log.warn('strobe: ' + e); } });
    // A failed handoff must be visible even when the owner has left the
    // exterior tab. Disable new starts, including the lever, until re-enabled.
    strobe.on('change', () => {
        if (strobe.restoreWarning && settings.get('strobe') === true) settings.set('strobe', false, 'app');
    });
    // the headlight units for Stealth (reads only), only with its setting on
    let headsAsked = false;
    const findHeads = () => {
        if (settings.get('strobe') !== true || settings.get('stealth') !== true || headsAsked) return;
        headsAsked = true;
        strobe.findHeads().catch((e) => { headsAsked = false; log.warn('stealth: ' + e); });
    };
    const findStrobe = () => {
        if (settings.get('strobe') === true && !strobe.kind) strobe.find().then(findHeads, (e) => log.warn('strobe: ' + e));
        else findHeads();
    };
    findStrobe();
    // the flasher lever (lever.js): three quick pulls while parked (also while driving with strobeLeverDriving, for
    // private property) start the strobe as the Strobe page has it, while its Lever start is on (off until switched on),
    // and the lever held while it flashes stops it; the light status read only from then on, 10 times a second (a quick pull
    // is shorter than a slower read)
    const lever = new Lever({ pulls: settings.get('strobeLeverPulls'), hold: settings.get('strobeLeverHold') });
    let leverWatch = null, leverRun = false;
    let lastBeam=null, lastBeamAt=null;
    function leverMotion(t){
        const speed=parked.freshSpeed(t);
        return speed===null?null:speed!==0;
    }
    // The existing Settings toggle and the lever editor use the same live check.
    settings.canEnableRoad=()=>leverMotion(Date.now())===false;
    function leverReady(t) {
        const moving=leverMotion(t);
        return settings.get('strobeLever')===true && moving!==null &&
            (!moving || settings.get('strobeLeverDriving')===true);
    }
    const roadSelected=()=>settings.get('strobeLeverDriving')===true;
    const roadActive=()=>roadSelected() && settings.get('strobeLever')===true && settings.get('strobe')===true;
    let wasSelected=roadSelected(), wasActive=roadActive();
    const leverStatus=()=>({moving:leverMotion(Date.now()),on:lastBeam,
        seen:lastBeam!==null && Date.now()>=lastBeamAt && Date.now()-lastBeamAt<2500});
    const watchLever = () => {
        if (leverWatch || settings.get('strobeLever') !== true) return;
        leverWatch = Promise.resolve(signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
            statusLightStatus: (v) => {
                const t = Date.now(), on = beamOf(v ? v.statusMainBeam_headlightFlasher : null);
                lastBeam=on; lastBeamAt=t;
                // while the lights flash the signal follows them: the lever held stops it (however it was started;
                // stopping needs no checks), and their flashes are no pulls, then or just after
                if (strobe.running) {
                    leverRun = true;
                    if (lever.flashing(on, t)) { log.info('strobe: stopped with the flasher lever held'); strobe.stop(); }
                    return;
                }
                if (leverRun) {
                    // what the lever's reads showed while it flashed: tells a hold the strobe broke off from none (#317)
                    const seen = lever.flashSeen();
                    if (seen) log.info('strobe: flasher lever while it flashed: on in ' + Math.round(seen.on * 100) + '% of ' + seen.reads
                        + ' reads, longest on ' + (seen.onMax / 1000).toFixed(1) + ' s, hold needed ' + (seen.hold / 1000).toFixed(1) + ' s');
                    leverRun = false; lever.flashEnd(t);
                }
                if (!leverReady(t) || !strobe.kind || gate('lever') !== null) {
                    lever.beam(null,t);
                    return;
                }
                if (!lever.beam(on, t) || strobe.running) return;
                lever.cool(t);
                log.info('strobe: started with the flasher lever');
                strobe.start(strobeOptions(settings, strobe, true)).catch((e) => log.warn('strobe: ' + e));
            },
        }, log, { pollMs: 100 })).catch((e) => { leverWatch = null; log.warn('flasher lever: ' + (e && e.message || e)); });
    };
    watchLever();
    settings.onChange((key) => {
        // Native settings and history restores also go through this listener.
        if (key==='strobeLeverDriving' || key==='strobeLever' || key==='strobe') {
            if (((roadSelected() && !wasSelected) || (roadActive() && !wasActive)) && !settings.canEnableRoad()) {
                settings.set('strobeLeverDriving',false,'app');
                log.warn('strobe: road mode requires a fresh stationary speed');
            }
            wasSelected=roadSelected(); wasActive=roadActive();
        }
        if (key === 'strobe') { if (settings.get('strobe') === true) findStrobe(); else strobe.stop(); }
        if (key === 'stealth') { if (settings.get('stealth') === true) findStrobe(); else if (strobe.running === 'stealth') strobe.stop(); }
        if (key === 'strobeLever' || key === 'strobeLeverPulls' || key === 'strobeLeverDriving') lever.beam(null,Date.now());
        if (key === 'strobeLever') watchLever();
        if (key === 'strobeLeverPulls') lever.pulls = pullsOf(settings.get('strobeLeverPulls'));
        if (key === 'strobeLeverHold') lever.hold = holdOf(settings.get('strobeLeverHold'));
    });
    // Stop all: the strobe or light show stops (its own stop gives the lamps back) and the ambient lights hold their
    // writes, as for the Strobe tab, until it ends
    if (bg.onPanic) {
        bg.onPanic((on) => {
            panicked = on;
            if (on) { strobe.stop(); lights.hold('panic', true).catch((e) => log.warn('ambient: hold: ' + e)); } else lights.hold('panic', false);
        });
    }
    // (the car locked and left mid-flash: the gate says no at the next step and the strobe stops)
    const measurement={diag,signals,lights,log,clock:control.sync.clock,parking:control.parking,side:()=>control.sync.side,
        gesture:()=>control.sync.gesture,render:()=>{},enabled:()=>settings.get('turnGlow')===true || settings.get('hazardRed')===true,
        allowed:()=>!panicked && !headUnitOff && !control._away && !others.comfort &&
            !strobe.running && !strobe.restoreWarning && !lights._stopped &&
            (!lights.held || (lights._holds.size===1 && lights._holds.has('turn-probe')))};
    // One recorder shared by autostart and the optional foreground screen.
    const probe=require('./turn-probe').probe(measurement);
    control.sync.onMeasure=probe.trigger;
    probe.arm();
    return { ambient, lights, control, active, others, strobe, checks, leverStatus, measurement, probe, lookAgain: () => lights.find({ force: true }).then(counted) };
}

const nearest = (rgb) => {
    const sat = (Math.max.apply(null, rgb) - Math.min.apply(null, rgb)) / Math.max(1, Math.max.apply(null, rgb));
    if (sat < 0.25) return 'White';
    const h = S.hueOf(rgb);
    let best = QUICK[0], d = 999;
    QUICK.forEach((q) => { if (q[0] === 'White') return; const e = Math.abs(((S.hueOf(q[1]) - h + 540) % 360) - 180); if (e < d) { d = e; best = q; } });
    return best[0];
};


mgu.run({
    localStatusOnly: true,
    localSdkNotices: true,
    waitForActive: true,
    background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const { ambient, lights, control, active, others, strobe, checks, leverStatus, measurement, probe, lookAgain } = ctx.background || await background(ctx);
        const conflict = () => others.comfort && (others.status ? comfortDescription(others.status) : 'Светом управляет Comfort');
        const unknownSpeed = () => control.cabinUntilMoving() && control.parking && control.parking.uncertain();
        const cabinNote = () => unknownSpeed() ? 'Скорость неизвестна · цвет салона сохранён' : 'Цвет салона до начала движения';
        let leverDraft=null;
        let pulsePresets=false;
        const frontPreview=new (require('./strobe-preview').Preview)();
        // Always 4 driving-first top-level tabs: Салон | Стиль | Авто | Фары (+ Service button)
        const tabs = () => TOP_TABS;
        let serviceOpen = false;
        function clearInput() {
            if (drag) clearTimeout(drag.timer);
            drag = null;
            sliding = null;
        }
        function service(show) {
            clearInput();
            modeDraft = null;
            serviceOpen = show;
            if (show) {
                favPrompt = null;
                tourMs = null;
                seqRevision++;
            }
            if (!show && page >= 4) strobeSeen = Date.now();
            pauseCheck();
            return redraw();
        }
        let styleSub = 0; // 0: Цвет, 1: Эффекты
        let autoSub = 2;  // 2: Режимы, TURNS: Сигналы, NIGHT: Ночь
        let frontSub = 5; // 5: Шоу, 4: Стробоскоп, 6: Стоянка
        const topIndexOf = () => {
            if (turnDraft || page === TURNS || page === 2 || page === NIGHT) return 2;
            if (page === 0 || page === 1) return 1;
            if (page >= 4) return 3;
            return 0;
        };
        // editing: null (the driver's own look) or a driving mode whose look the Colour and Animations tabs change
        let page = HOME, part = 'all', dirty = true, editing = null;
        let demoSide = 0, demoStart = 0, demoPhase = 0, glowDraft = false;
        // Signal changes stay in a separate draft until saved.
        let turnDraft = null, frontDraft = false, syncDraft = true, shiftDraft = 0, periodDraft = 0, lastTiming;
        let diagnostic=null, lightDetails=false;
        if(measurement)measurement.render=()=>render();
        if(probe && ui.onVisible)ui.onVisible((name,on)=>{
            if(name==='MAIN' && !on && probe.page)probe.leave();
        });
        const leaveDiagnostic=()=>{
            if(probe)probe.leave();
            if(diagnostic && diagnostic.report)diagnostic.report.cancel();
            if(diagnostic)control.sync.reader.diagnostic(false);
            diagnostic=null;
        };
        const T0 = Date.now();

        const look = () => (editing ? control.modeLook(editing) || control.look() : control.look());
        const setLook = (patch) => (editing ? control.setModeLook(editing, Object.assign(look(), patch)) : control.setLook(patch));
        const isOn = () => (editing ? !!control.modeLook(editing) : control.on());
        // Browsing a profile never changes the driving mode reported by the vehicle.
        let selectedMode=null, modeDraft=null, modeStart=Date.now(), modeMoves=false;
        const done = () => {
            selectedMode=editing; editing=null; page=2; model=false;
            modeStart=Date.now(); clearEffects(); return redraw();
        };
        let effectDraft=null, effectStart=Date.now(), alerts=false, alertTest=null, alertStart=0;
        function clearEffects(){
            effectDraft=null; alerts=false; alertTest=null; effectStart=Date.now();
        }
        const partColour = (l) => (part === 'lower' ? l.lower : l.upper);
        const shown = () => lights.state==='none'||lights.state==='finding'||lights.blind?[]:lights.lights;
        const rhd = () => settings.get('drive') === 'rhd';
        // the car's picture on the Colour and Animations tabs, and how a finger has turned it (carview.js): leaned back
        // (pitch) and turned about its length (roll), the nose always up
        const CAR_BOX = { x: 22, y: 58, w: 465, h: 361 };
        let model = false;
        const showModel = () => model || !Colour.canShowCar(rhd());
        const fallback = () => page === 0 && !editing && lights.state === 'none';
        const carView = { pitch: 0, roll: 0 };
        const carAt = (x,y) => (page===0 || (page===1 && !alerts)) && showModel()
            && x>=CAR_BOX.x && x<CAR_BOX.x+CAR_BOX.w && y>=CAR_BOX.y && y<CAR_BOX.y+CAR_BOX.h;
        // (a tap: the app in use - the car is not left, also for a car that does not say so)
        const redraw = () => { dirty = true; if (active) active(); return render(); };

        const setRgb = (rgb) => {
            if (turnDraft) { turnDraft = rgb.slice(); return render(); }
            const l = look(), b = partColour(l).bright;
            const c = { rgb: rgb.slice(), bright: b || 80 };
            if (part !== 'lower') l.upper = c;
            if (part !== 'upper') l.lower = { rgb: rgb.slice(), bright: l.lower.bright };
            setLook({ upper: l.upper, lower: l.lower });
            return redraw();
        };
        const setBright = (b) => {
            const l = look(), v = Math.max(5, Math.min(100, Math.round(b)));
            if (part !== 'lower') l.upper.bright = v;
            if (part !== 'upper') l.lower.bright = v;
            setLook({ upper: l.upper, lower: l.lower });
            return redraw();
        };
        const stepHue = (d) => setRgb(S.hsv(S.stepHue(S.hueOf(turnDraft || partColour(look()).rgb), d), 1, 1));

        // The 3D colour view also shows the current light overlays.
        const carNow = (l) => (lights.scene ? lights.at(l) : null);

        let manualSide = 0, manualStart = 0;
        function turnPhase() {
            const timing=control.sync;
            if (timing && timing.side) manualSide=0;
            const saved=!!settings.get('turnGlow') && syncDraft===(settings.get('turnSync')!==false);
            const phase=TurnView.phase({
                enabled:glowDraft,sync:syncDraft,shift:shiftDraft,timing,period:periodDraft,
                hazardOn:!!settings.get('turnGlow') || !!settings.get('hazardRed'),
                hazardRgb:settings.get('hazardRed')?[255,0,0]:control.turnColour(),
                hazardLit:control._turnPhase,
                manual:manualSide,elapsed:Date.now()-manualStart,
                applied:saved && syncDraft && periodDraft===periodOf(settings.get('turnPeriod')) && shiftDraft===shiftOf(settings.get('turnShift')) ? control._turnPhase : undefined,
                frame:saved && !syncDraft ? lights._phase : undefined
            });
            if (!phase.test) manualSide=0;
            return phase;
        }

        function closeTurns() {
            leaveDiagnostic();
            if (drag) { clearTimeout(drag.timer); drag=null; }
            manualSide=0;
            turnDraft=null;
            return render();
        }

        let sliding = null;
        function setHomeBright(zone, value) {
            sliding = null;
            const spec = control.look()[zone];
            const bright = Math.max(5, Math.min(100, Math.round(value)));
            if (bright !== spec.bright) {
                spec.bright = bright;
                control.setLook({ [zone]: spec });
            }
            return redraw();
        }

        function openTurns() {
            leaveDiagnostic();
            sliding = null;
            modeDraft = null;
            if (turnDraft) return redraw();
            if (page !== 1 || editing) page = HOME;
            editing = null;
            demoSide = 0;
            pauseCheck();
            manualSide = 0;
            turnDraft = control.turnColour().slice();
            frontDraft = settings.get('turnFrontOnly') === true;
            glowDraft = settings.get('turnGlow') === true;
            syncDraft = settings.get('turnSync') !== false;
            shiftDraft = shiftOf(settings.get('turnShift'));
            periodDraft = periodOf(settings.get('turnPeriod'));
            return redraw();
        }

        function drawHome(cv, t) {
            const target = control.target(), on = control.on();
            const offline = !lights.lights.length || lights.state === 'none' || lights.state === 'finding';
            const status = control.factoryOnly() ? 'Пауза. Для возврата включите свой свет.'
                : others.comfort ? 'Пауза · ' + conflict()
                : offline ? 'Предпросмотр. Нет данных от подсветки.'
                : lights.blind ? 'Для всего салона доступен один цвет'
                : target.why === 'mode' ? (target.look ? 'На схеме — ' : 'Штатный свет BMW в режиме ') +
                    MODE_NAMES[ambient.mode()] + '. Справа — цвет для стоянки'
                : target.why === 'cabin' ? cabinNote()
                : target.why === 'away' ? 'Управление приостановлено'
                : !on ? 'Выбран штатный свет. На схеме ваш сохранённый цвет.'
                : 'Коснитесь салона, чтобы выбрать цвет';
            const cabinLook = control.look();
            if (sliding) cabinLook[sliding.zone].bright = sliding.bright;
            Studio.dashboard(cv, t, {
                look: cabinLook, modelLook: !sliding && target.why === 'mode' && target.look,
                ms: Date.now()-T0, lights: shown(), modeStock: !sliding && target.why==='mode' && !target.look,
                on, rhd: rhd(), status, warn: others.comfort || offline || lights.blind || unknownSpeed(),
                favs: control.favs(),
                applyFav(i) { control.useFav(i); return redraw(); },
                saveCurrent: i => saveFavourite(i),
                manage() { page=3; return previewFav(-1); },
                service: () => service(true),
                adjust(zone, step) { return setHomeBright(zone, control.look()[zone].bright + step); },
                decorLower: settings.get('decorWith') === 'lower',
                rgb: control.turnColour(), enabled: !!settings.get('turnGlow'),
                front: !!settings.get('turnFrontOnly'), sync: settings.get('turnSync') !== false,
                side: demoSide, flash: demoPhase % 2 ? 0 : demoSide,
                // Simulate only on the display. Do not call active(), control.turn or settings.set.
                preview(side) {
                    demoSide = side === demoSide ? 0 : side;
                    demoStart = Date.now(); demoPhase = 0;
                    return render();
                },
                pick(zone) { sliding = null; demoSide = 0; part = zone; styleSub = 0; page = 0; return redraw(); },
                turns: () => { autoSub = TURNS; return openTurns(); },
                toggle() { settings.set('turnGlow', !settings.get('turnGlow'), 'user'); return redraw(); },
                toggleLook() { if (on) control.carColour(); else control.setLook({}); return redraw(); },
                save() { return saveFavourite(); },
            });
        }

        function openCatalog(state){
            if(diagnostic!==state)return;
            if(state.report)state.report.cancel();
            const fixed=!state.report && state.frozen;
            const job=state.report={page:0,more:false,fixed,after:control.sync.clock.now()+(fixed?0:3500)};
            job.cancel=require('./turn-catalog').start(ctx.signals,result=>{
                if(diagnostic!==state || state.report!==job)return;
                job.result=result;
            });
        }

        function diagnosticScreen(cv){
            const state=diagnostic, sync=control.sync;
            state.rendered=sync.clock.now();
            if(state.rhythm)return require('./turn-view').rhythm(cv,sync,()=>{
                if(diagnostic!==state)return;
                leaveDiagnostic();
                return render();
            },probe);
            const job=state.report;
            const update=change=>()=>{
                if(diagnostic!==state || state.report!==job)return;
                change();
                return render();
            };
            if(job){
                return require('./turn-report-view').draw(cv,{
                    state:job,refresh:update(()=>openCatalog(state)),
                    more:update(()=>{job.more=true;job.page=0;}),
                    move:page=>update(()=>{job.page=page;})(),
                    back:update(()=>{
                        if(job.more)job.more=false;
                        else {job.cancel();state.report=null;}
                    })
                });
            }
            state.frame=state.frozen || sync.monitor.snapshot(sync);
            require('./turn-diagnostics').draw(cv,{
                catalog:update(()=>openCatalog(state)),
                subscriptions:state.subscriptions,
                showSubscriptions:update(()=>{state.subscriptions=true;}),
                row:state.row,snapshot:state.frame,frozen:!!state.frozen,history:state.history,
                explore:state.explore,page:state.page||0,path:state.path,
                openFields:mode=>update(()=>{state.explore=mode;state.page=0;state.path=null;})(),
                inspect:path=>update(()=>{state.path=path;})(),
                move:page=>update(()=>{state.page=page;})(),
                access:state.access,
                showAccess:update(()=>{state.access=!state.access;state.history=false;}),
                select:i=>update(()=>{
                    const a=state.frame.rows[i].access;
                    state.row=i;state.history=false;state.access=!!(a.error || a.readError);
                })(),
                toggle:update(()=>{state.access=false;state.history=!state.history;}),
                back:update(()=>{
                    if(state.path)state.path=null;
                    else if(state.explore)state.explore=null;
                    else if(state.subscriptions)state.subscriptions=false;
                    else if(state.row>=0)state.row=-1;
                    else leaveDiagnostic();
                }),
                freeze:update(()=>{state.frozen=state.frozen?null:state.frame;}),
                clear:update(()=>{sync.monitor.clear();state.frozen=null;})
            });
        }

        function drawTurnColour(cv,t) {
            const phase=turnPhase();
            lastTiming=phase.key;
            TurnView.draw(cv,t,{
                phase, live:!!(control.sync && control.sync.side),
                look:control.look(),rhd:rhd(),decorLower:settings.get('decorWith')==='lower',
                lights:shown(),
                rgb:turnDraft,enabled:glowDraft,front:frontDraft,sync:syncDraft,shift:shiftDraft,
                quick:TURN_QUICK,paint:setRgb,name:nearest,hue:stepHue,
                diagnostics(rhythm){
                    if(!turnDraft || !control.sync)return;
                    if(drag){clearTimeout(drag.timer);drag=null;}
                    sliding=null;manualSide=0;
                    diagnostic={row:-1,frozen:null,rhythm:rhythm===true};
                    control.sync.reader.diagnostic(!diagnostic.rhythm);
                    return render();
                },
                demo(side) {
                    if(!glowDraft || (control.sync && control.sync.side)) return;
                    manualSide=side===manualSide?0:side;
                    manualStart=Date.now();
                    return render();
                },
                toggle() { glowDraft=!glowDraft; return render(); },
                doors(front) { frontDraft=front; return render(); },
                toggleSync() { syncDraft=!syncDraft; return render(); },
                period:periodDraft,
                adjustPeriod(delta) {
                    periodDraft=delta ? Math.max(480,Math.min(1100,Math.round(phase.period)+delta)) : 0;
                    return render();
                },
                adjust(delta) { shiftDraft=Math.max(-200,Math.min(200,shiftDraft+delta)); return render(); },
                cancel:closeTurns,
                save() {
                    if (!turnDraft) return;
                    if (!glowDraft && settings.get('turnGlow') === true) settings.set('turnGlow', false, 'user');
                    if (frontDraft !== (settings.get('turnFrontOnly') === true)) settings.set('turnFrontOnly', frontDraft, 'user');
                    if (S.hex(turnDraft) !== S.hex(control.turnColour())) settings.set('turnRgb', turnDraft, 'user');
                    if (periodDraft !== periodOf(settings.get('turnPeriod'))) settings.set('turnPeriod', periodDraft, 'user');
                    if (shiftDraft !== shiftOf(settings.get('turnShift'))) settings.set('turnShift', shiftDraft, 'user');
                    if (syncDraft !== (settings.get('turnSync') !== false)) settings.set('turnSync', syncDraft, 'user');
                    if (glowDraft && settings.get('turnGlow') !== true) settings.set('turnGlow', true, 'user');
                    return closeTurns();
                }
            });
        }

        function drawColour(cv, t) {
            const l = look(), offline = fallback(), view = showModel();
            if (sliding && sliding.page === 0) {
                if (sliding.zone !== 'lower') l.upper.bright = sliding.bright;
                if (sliding.zone !== 'upper') l.lower.bright = sliding.bright;
            }
            const notice = others.comfort ? conflict()
                : editing ? 'Цвет для режима ' + MODE_NAMES[editing]
                : offline ? 'Нет связи с подсветкой'
                : lights.state === 'finding' ? 'Идёт поиск подсветки'
                : lights.blind ? 'Один цвет для всего салона'
                : control.target().why === 'mode' ? 'Цвет для стоянки  /  сейчас ' + MODE_NAMES[ambient.mode()]
                : control.target().why === 'cabin' ? cabinNote()
                : !control.on() ? 'Штатный свет  /  сохранённые цвета'
                : 'Модулей в списке   ' + lights.lights.length;
            Colour.draw(cv,t,{
                look:l, part, model:view, rhd:rhd(), lights:shown(), decorLower:settings.get('decorWith')==='lower',
                on:isOn(), profile:MODE_NAMES[editing], name:nearest, notice,
                warn:others.comfort || offline || lights.blind || unknownSpeed(),
                error:others.comfort ? (others.status==='colours'?'В Comfort отключите только цвета':'Пауза до проверки настроек Comfort') : lights.notice,
                diagnostics() {
                    if (drag) clearTimeout(drag.timer);
                    drag = null; sliding = null; lightDetails = true;
                    return render();
                },
                pick(zone) { if (!offline) { sliding=null; part=zone; return redraw(); } },
                hue:stepHue, white:()=>setRgb([255,255,255]), paint:rgb=>setRgb(rgb),
                adjust:delta=>setBright(partColour(look()).bright+delta),
                toggle() { model=!model; return redraw(); },
                reset() { carView.pitch=0; carView.roll=0; return redraw(); },
                drawModel() {
                    const colour = sliding || editing || offline ? x=>S.lightAt(l,x,Date.now()-T0) : carNow;
                    drawCarView(cv,t,CAR_BOX,shown(),colour,Object.assign({rhd:rhd()},carView));
                },
                stock() { control.carColour(); return redraw(); },
                save:()=>saveFavourite(),
                done,
                fallback:offline, slots:SLOTS, available:ambient.available, current:ambient.slot(),
                slot(n) { ambient.setSlot(n); return redraw(); },
                again() { lookAgain().catch(e=>log.warn('lights: '+e)); return redraw(); }
            });
        }

        // Effect edits store just the kind and speed, never an old copy of the user's colours.
        function drawAnimations(cv,t) {
            const now=Date.now(), saved=look();
            const l=Object.assign({},saved,effectDraft||{});
            const ms=Math.max(0,now-effectStart);
            const testAge=now-alertStart;
            if(testAge<0 || testAge>=1980) alertTest=null;
            const offline=lights.state==='none' || !lights.lights.length;
            const warning=others.comfort || offline || lights.blind || !!lights.error;
            const notice=others.comfort?'Пауза · '+conflict()
                :offline?'Нет данных от подсветки. Показаны настройки.'
                :lights.error?lights.notice
                :lights.blind?'Для всего салона доступен один цвет'
                :!editing && control.target().why==='mode'?'Сейчас действует отдельный профиль режима езды'
                :!editing && control.target().why==='cabin'?cabinNote()
                :!editing && !control.on() && !effectDraft?'Включён штатный цвет BMW. На экране сохранённый эффект.'
                :!editing && !alerts && !effectDraft && lights.state==='ours' && S.moves(lights.scene) && lights.rate>0
                    ?'Команд в секунду — '+lights.rate.toFixed(0)+'     Кадров — '+lights.fps.toFixed(1):null;
            const preview=patch=>{
                const next=Object.assign({kind:l.kind,speed:l.speed||2},patch);
                effectDraft=isOn() && next.kind===saved.kind && next.speed===(saved.speed||2)?null:next;
                effectStart=Date.now();
                return render();
            };
            Effects.draw(cv,t,{
                look:l, on:isOn(),draft:!!effectDraft,ms,model:showModel(),rhd:rhd(),lights:shown(),
                profile:MODE_NAMES[editing],alerts,notice,blinkBoth:settings.get('blinkBoth')===true,warn:warning,decorLower:settings.get('decorWith')==='lower',
                choose:kind=>preview({kind}),speed:speed=>preview({speed}),
                toggleView(){model=!model;return render();},
                reset(){carView.pitch=0;carView.roll=0;return render();},
                drawModel(colour){
                    drawCarView(cv,t,CAR_BOX,shown(),colour || (x=>S.lightAt(l,x,ms)),Object.assign({rhd:rhd()},carView));
                },
                stock(){clearEffects();control.carColour();return redraw();},
                colour(){clearEffects();page=0;part='all';model=false;return render();},
                cancel(){clearEffects();return render();},
                apply(){
                    if(effectDraft) setLook(effectDraft);
                    effectDraft=null;
                    return editing?done():redraw();
                },
                open(){alerts=true;alertTest=null;return render();},
                back(){alerts=false;alertTest=null;return render();},
                flags:{turnGlow:settings.get('turnGlow'),doorRed:settings.get('doorRed'),hazardRed:settings.get('hazardRed')},
                front:!!settings.get('turnFrontOnly'),turnRgb:control.turnColour(),
                test:alertTest,lit:Math.floor(testAge/330)%2===0,
                toggle(key){settings.set(key,settings.get(key)!==true);return redraw();},
                tryAlert(key){alertTest=alertTest===key?null:key;alertStart=Date.now();return render();},
                turns(){alertTest=null;return openTurns();}
            });
        }

        function drawModes(cv,t) {
            const ids=ambient.modes(), current=ambient.mode();
            if(!ids.includes(selectedMode)){
                selectedMode=ids.includes(current)?current:ids[0];
                modeDraft=null; modeStart=Date.now();
            }
            const m=selectedMode;
            const rows=ids.map(id=>{
                const own=control.modeLook(id), stock=control.modeOriginal(id);
                const scene=own || (!stock && control.on()?control.look():null);
                return {id,name:MODE_NAMES[id],custom:!!own,stock,look:scene};
            });
            const row=rows.find(r=>r.id===m), ms=Math.max(0,Date.now()-modeStart);
            modeMoves=S.moves(modeDraft?modeDraft.look:row.look);
            const flags={};
            for(const k of ['follow','welcome','sportPulse','flashAlerts'])
                flags[k]=ON_BY_DEFAULT.includes(k)?settings.get(k)!==false:!!settings.get(k);
            const show=draft=>{modeDraft=draft && Object.assign({mode:m},draft);modeStart=Date.now();return render();};
            Modes.draw(cv,t,{
                selected:m,rows,current:MODE_NAMES[current],flags,ms,draft:modeDraft,
                cabin:control.cabinUntilMoving(), manual:control.on(),
                rhd:rhd(),lights:shown(),decorLower:settings.get('decorWith')==='lower',
                conflict:others.comfort,reason:conflict(),unknownSpeed:unknownSpeed(),offline:!lights.lights.length || lights.state==='none',
                drawModel(scene){
                    drawCarView(cv,t,{x:153,y:71,w:480,h:340},shown(),x=>S.lightAt(scene,x,ms),{rhd:rhd()});
                },
                select(id){selectedMode=id;return show(null);},
                edit(target,zone){
                    editing=m;part=zone;page=target;model=false;modeDraft=null;clearEffects();
                    return render();
                },
                preview(){
                    const scene=Modes.preset(m);
                    return show({look:scene,value:scene,title:'Стиль '+MODE_NAMES[m]});
                },
                original(){
                    return show(row.stock
                        ?{look:control.on()?control.look():null,value:null,title:'Как в салоне'}
                        :{look:null,value:'original',title:'Штатный цвет BMW'});
                },
                cancel(){return show(null);},
                apply(){
                    if(page!==2 || serviceOpen || turnDraft || !modeDraft || modeDraft.mode!==m || selectedMode!==m)return;
                    const value=modeDraft.value;
                    modeDraft=null;
                    control.setModeLook(m,value);
                    return redraw();
                },
                toggle(key){settings.set(key,!flags[key],'user');return redraw();}
            });
        }

        // Keep selection and confirmation separate from settings. Recheck the list
        // before a destructive action in case it changed while the prompt was open.
        let favIndex=-1, favPrompt=null, favStart=0, favMoves=false;
        function previewFav(index,action){
            favIndex=index;favStart=Date.now();
            favPrompt=action?{action,items:JSON.stringify(control.favs()),mine:JSON.stringify(control.look())}:null;
            return render();
        }
        function saveFavourite(i) {
            clearInput();
            demoSide=0;
            const list=control.favs();
            if (i===undefined && list.filter(Boolean).length===FAVS) {
                page=3;
                return previewFav(-1);
            }
            if (list[i]) {
                page=3;
                return previewFav(i,'replace');
            }
            const saved=control.saveFav(i);
            return page===3 ? previewFav(saved) : redraw();
        }
        function drawFavs(cv,t){
            const list=control.favs(), mine=control.look();
            if(favPrompt && (favPrompt.items!==JSON.stringify(list) ||
               (favPrompt.action==='replace' && favPrompt.mine!==JSON.stringify(mine))))favPrompt=null;
            const sameZone=(a,b)=>a.bright===b.bright && a.rgb.join()===b.rgb.join();
            const same=l=>!!l && l.kind===mine.kind && l.speed===mine.speed &&
                sameZone(l.upper,mine.upper) && sameZone(l.lower,mine.lower);
            const match=control.on()?list.findIndex(same):-1;
            if(!list[favIndex])favIndex=match>=0?match:list.findIndex(Boolean);
            const index=favIndex, entry=list[index], current=!!entry && control.on() && same(entry);
            const prompt=favPrompt, action=prompt && prompt.action;
            const scene=action==='replace'||!entry?mine:entry;
            const ms=Math.max(0,Date.now()-favStart);
            favMoves=S.moves(scene);
            const notice=others.comfort?'Пауза · '+conflict():
                control.target().why==='mode'?'У подсветки режима езды сейчас приоритет.':
                !lights.lights.length || lights.state==='none'?'Нет данных от подсветки. Показаны настройки.':
                !control.on()?'Включён штатный свет BMW. Показаны настройки.':null;
            Favourites.draw(cv,t,{
                list,mine,index,current,active:current?index:match,action,scene,ms,notice,
                rhd:rhd(),lights:shown(),decorLower:settings.get('decorWith')==='lower',
                drawModel(){
                    drawCarView(cv,t,{x:153,y:71,w:480,h:340},shown(),x=>S.lightAt(scene,x,ms),{rhd:rhd()});
                },
                back(){ favPrompt=null; page=HOME; clearInput(); return redraw(); },
                select:i=>previewFav(i),
                save:saveFavourite,
                apply(){control.useFav(index);return redraw();},
                remove:()=>JSON.stringify(list)===JSON.stringify(control.favs())?previewFav(index,'delete'):previewFav(-1),
                cancel:()=>previewFav(index),
                confirm(){
                    if(page!==3 || serviceOpen || !prompt || prompt!==favPrompt)return;
                    if(prompt.items!==JSON.stringify(control.favs()) ||
                       (action==='replace' && prompt.mine!==JSON.stringify(control.look())))return previewFav(-1);
                    favPrompt=null;
                    if(action==='replace')return previewFav(control.saveFav(index,true));
                    control.dropFav(index);
                    return previewFav(-1);
                }
            });
        }

        /*
         * Strobe (only for use on private property): the high beams flashed through the headlight units or the body
         * controller (strobe.js), both together or left and right in turn, fast / normal / slow, at most 30 s a press;
         * Learn high beam finds a headlight's high beam channels; and the light show, 15 s. Only with the setting on and someone in the car;
         * a press arms, a second starts; Stop, the setting off or the car locked and left stops it and gives the lamps back.
         */
        function drawStrobe(cv,t){
            const V=require('./exterior');
            const {ice,gold,red,white,dim,label,seam,choice,action,fit}=V;
            const o=strobeOptions(settings,strobe),timed=strobe&&strobe.kind==='fn';
            const running=strobe&&strobe.running,on=running==='strobe',showing=running==='show';
            const lever=settings.get('strobeLever')===true,pulls=pullsOf(settings.get('strobeLeverPulls'));
            const hold=holdOf(settings.get('strobeLeverHold'));
            const available=strobe&&strobe.kind,check=checks();
            const driving=settings.get('strobeLeverDriving')===true;
            const LeverView=require('./lever-view');
            // A real run always takes precedence over the editor.
            if(running)leverDraft=null;
            if(leverDraft){
                frontPreview.reset();
                const d=leverDraft;
                const close=()=>{leverDraft=null;return redraw();};
                return LeverView.draw(cv,d,Object.assign(leverStatus(),{
                    unit:available, enabled:lever, driving,
                    close,redraw,save:()=>{
                        if(d!==leverDraft || strobe.running || settings.get('strobe')!==true)return close();
                        // Recheck on commit, including a speed change since the last frame.
                        if(d.driving && (!driving || (d.enabled && !lever)) && !settings.canEnableRoad())return redraw();
                        if(!d.enabled&&lever)settings.set('strobeLever',false);
                        if(d.driving!==driving)settings.set('strobeLeverDriving',d.driving);
                        if(d.pulls!==pulls)settings.set('strobeLeverPulls',String(d.pulls));
                        if(d.hold!==hold)settings.set('strobeLeverHold',String(d.hold));
                        if(d.enabled&&!lever)settings.set('strobeLever',true);
                        return close();
                    }
                }));
            }
            const tuning=timed&&strobe.mask&&o.pattern==='police';
            if(!tuning||running)pulsePresets=false;
            const set=(key,v)=>{settings.set(key,v);return redraw();};
            const cycle=(key,values,v)=>()=>set(key,values[(values.indexOf(v)+1)%values.length]);
            const timerView=require('./strobe-view');
            const timer=on&&strobe.countdown&&strobe.countdown();
            const rest=!running&&strobe&&strobe.restSeconds?strobe.restSeconds():0;
            const front=require('./front-view');
            V.header(cv,showing?'Волна огней':on?'Управление фарами':running?'Схема света':rest?'Пауза после работы':!available?'Нет данных от блока фар':'',655,ice);
            if(running||rest||!available){
                frontPreview.reset();
                front.car(cv,{lamp:''},running?125:105);
            }else{
                const frame=frontPreview.frame(control.sync.clock.now(),o,available,strobe&&strobe.mask,strobe&&strobe.head);
                front.draw(cv,frontPreview,frame,render);
            }
            if(!running){
                timerView.select(cv,o.seconds,seconds=>{
                    if(!strobe||!strobe.running)return set('strobeSeconds',String(seconds));
                    return null;
                });
            }
            const name=!strobe?'Блок недоступен':!available?'Нет ответа от блока фар':
                strobe.head&&!strobe.high?'Дальний свет пока не распознан':
                running||rest?'Состояние ламп не считывается':'';
            const inspecting=frontPreview.sample;
            const signal=leverStatus(), speed=signal.moving;
            const beam=lever&&signal.seen;
            const status=[
                [28,speed===null?'Скорость: нет данных':speed?'В движении':'Стоянка · 0 км/ч',speed===null?gold:white],
                [331,!beam?'Дальний: нет данных':signal.on?'Дальний включён':'Дальний выключен',beam?white:dim]
            ];
            status.forEach(([x,title,color])=>cv.text(title,x,428,17,color,label));
            const notice=timerView.message(strobe&&strobe.note);
            const bottomLine=inspecting==='turn'?'Поворотники и зеркала · только предпросмотр на модели'
                :inspecting?'Предпросмотр секции · фары автомобиля не включаются'
                :notice||name||'Только на закрытой территории. Вспышки могут ослепить.';
            fit(cv,bottomLine,28,466,605,17,notice&&strobe.noteType==='warn'?red:inspecting?ice:gold);
            if(paused&&!notice) fit(cv,'Подсветка салона на паузе до выхода из раздела',28,494,605,15,dim);
            if(timer)return timerView.active(cv,t,timer,o,lever,LeverView.sec(hold),()=>{
                strobe.stop();return redraw();
            });
            const group=(key,items,x,y,w,current,setting)=>{
                const cell=w/items.length;
                items.forEach(([v,title],i)=>choice(cv,key+v,x+i*cell,y,cell-8,46,title,()=>set(setting,v),current===v,false,ice));
            };
            const text=(s,y)=>cv.text(String(s).toUpperCase(),687,y+29,15,'#7d96b6',label);
            text('Стиль',96);
            const styles=timerView.styles;
            const patterns=[['both',styles.both],['alternate',styles.alternate]];
            if(strobe&&strobe.patterns)patterns.unshift(['police',styles.police]);
            const pattern=o.pattern==='police'&&patterns.length===2?'alternate':o.pattern;
            group('pat-',patterns,867,96,710,pattern,'strobePattern');
            text('Темп',150);
            timerView.tempo(cv,timed,o,set);
            const flashTitle=timerView.flashes[o.flashMs]+' вспышка';
            const nextFlash=cycle('strobeFlashMs',['50','60','80','100','150'],o.flashMs);
            const explain=s=>fit(cv,s,688,266,878,16,dim);
            if(tuning){
                choice(cv,'pulse-options',1375,204,194,42,pulsePresets?'Назад':'Готовые стили',()=>{
                    pulsePresets=!pulsePresets;return render();
                },pulsePresets);
                if(pulsePresets){
                    LOOKS.forEach(([title,ms],i)=>choice(cv,'look-'+ms,685+i*230,204,222,42,title,()=>{
                            settings.set('policeBurst','2');settings.set('policeOrder','lbr');
                            pulsePresets=false;return set('strobeFlashMs',ms);
                        },o.burst==='2'&&o.order==='lbr'&&o.flashMs===ms));
                    explain('По две вспышки: левая, обе, правая и снова обе.');
                }else{
                    choice(cv,'tune-policeBurst',685,204,194,42,['По одной вспышке','По две вспышки','По три вспышки','По четыре вспышки'][o.burst-1],
                        cycle('policeBurst',['1','2','3','4'],o.burst));
                    choice(cv,'tune-strobeFlashMs',887,204,237,42,flashTitle,nextFlash);
                    choice(cv,'tune-policeOrder',1132,204,235,42,'Сменить порядок',cycle('policeOrder',['lbr','lrb','lr'],o.order));
                    explain(timerView.pulseHint(o));
                }
            }else if(strobe&&strobe.patterns){
                text('Огни',204);
                if(timed&&o.pattern!=='both'){
                    // This controller ignores strobeLights for these two patterns.
                    cv.text(o.pattern==='police'?'Дальний свет':'Подсветка поворотов',867,232,20,white,label);
                }else{
                    group('lights-',[['all',timed?'С противотуманками':'Вся фара'],['high','Только дальний']],867,204,436,o.lights,'strobeLights');
                }
                if(timed)choice(cv,'tune-strobeFlashMs',1306,204,264,42,flashTitle,nextFlash);
                if(o.pattern==='alternate')explain('Свет переходит с левой стороны на правую и обратно.');
                else if(o.pattern==='police')explain(timed?'Обе фары мигают короткими сериями с паузой между ними.':'Левая фара вспыхивает и гаснет. После паузы вспыхивает правая.');
                else explain(timed&&o.lights==='all'?'Сначала дальний свет с обеих сторон, затем противотуманки.':'Левая и правая фары загораются одновременно.');
                if(strobe.head){
                    const learning=running==='learn';
                    choice(cv,'strobe-learn',1306,204,264,42,learning?'Стоп':'Определить дальний',()=>{
                        if(learning)strobe.stop();else strobe.learn().catch(e=>log.warn('strobe: '+e));
                        return redraw();
                    },learning,!learning&&!!running);
                }
            }else{
                text('Огни',204);
                cv.text(available?'Дальний свет':'Ждём подключения фар',869,232,20,dim,label);
                explain(pattern==='both'?'Обе фары мигают одновременно.':'Свет переходит с левой стороны на правую и обратно.');
            }
            cv.line(685,274,1571,274,1,seam);
            if(lever){
                cv.text('РЫЧАГ СВЕТА',687,302,15,'#7d96b6',label);
                cv.text(driving?'В дороге':'На стоянке',687,326,16,driving?gold:ice,label);
                cv.text('Быстро потянуть на себя '+pulls+(pulls===5?' раз':' раза'),867,302,18,white,label);
                cv.text('Для остановки удерживать от '+LeverView.sec(hold),867,326,16,dim,label);
            }else{
                text('Рычаг света',286);
                cv.text('Выключен',867,315,19,dim,label);
            }
            choice(cv,'strobe-lever',1335,286,235,46,'Настроить',()=>{
                if(strobe.running)return redraw();
                leverDraft={enabled:lever,pulls,hold,driving};
                return redraw();
            },false,!strobe||!!running);
            cv.line(685,346,1571,346,1,seam);
            const rate=settings.get('showRate')==='fast'?'fast':'normal';
            text('Волна огней',362);
            group('srate-',[['normal','Спокойная смена'],['fast','Быстрая смена']],867,360,710,rate,'showRate');
            action(cv,t,'strobe-go',685,442,436,rest?'Пауза ещё '+rest+' с':'Запустить стробоскоп',()=>{
                if(on)strobe.stop();else strobe.start(strobeOptions(settings,strobe)).catch(e=>log.warn('strobe: '+e));
                return redraw();
            },on,!on&&(!available||rest>0||!!running||!!gateWhy(check,'strobe')));
            action(cv,t,'show-go',1135,442,436,'Волна огней · 15 с',()=>{
                if(showing)strobe.stop();else strobe.show({rate}).catch(e=>log.warn('light show: '+e));
                return redraw();
            },showing,!showing&&(!available||rest>0||!!running||!!gateWhy(check,'show')));
        }

        /*
         * Sequencer (with the Strobe setting): six sequences of 16 beats on the body controller's light functions, kept
         * in presets.json; the preview steps through the chosen one on screen, Play runs it on the car (parked, 30 s).
         */
        const presetsFile = ctx.dataDir ? require('path').join(ctx.dataDir, 'presets.json') : null;
        const presets = presetsFile ? Presets.load(presetsFile) : Presets.DEFAULTS.map((d) => Presets.clean(null, d));
        const speedFile=ctx.dataDir ? require('path').join(ctx.dataDir,'front-tempos.json') : null;
        const programs=Programs.load(speedFile);
        let slot=0, readySlot=0, ready=true, saveFailed=false;
        let tourMs=null, seqRevision=0;
        const seqNow=()=>control.sync.clock.now();
        let seqOrigin=seqNow();
        const restart=()=>{seqRevision++;seqOrigin=seqNow();return render();};
        const savePresets = () => { saveFailed=!presetsFile||!Presets.save(presetsFile,presets); };
        function drawSeq(cv, t) {
            const playing = !!strobe && strobe.running === 'sequence';
            const now=seqNow();
            let elapsed=Math.max(0,now-seqOrigin);
            const tour=tourMs && !playing ? Programs.tourAt(programs,tourMs,elapsed) : null;
            if(tourMs && !tour){tourMs=null;seqOrigin=now;elapsed=0;}
            const p = tour?tour.preset:ready?programs[readySlot]:presets[slot];
            const empty=!ready&&!p.beats.some(b=>b.length);
            const beat = empty ? null : playing ? strobe.beat : Math.floor(elapsed / p.beatMs) % Presets.BEATS;
            const locked=()=>!!(strobe&&(strobe.running||strobe._starting));
            const needsStandstill=()=>leverStatus().moving!==false;
            const revision=seqRevision;
            drawSequencer(cv, t, {
                presets:ready?programs:presets, slot:tour?tour.index:ready?readySlot:slot, preset:p, beat, playing, ready, saveFailed,
                revision,tour,
                previewAll:()=>{
                    if(!ready||playing)return;
                    if(!tourMs&&locked())return;
                    tourMs=tourMs?null:p.beatMs;
                    return restart();
                },
                lit:Presets.lit(p,beat), phase:playing?0:elapsed%p.beatMs,
                switchList:()=>{if(locked())return; tourMs=null;ready=!ready;saveFailed=false;return restart();},
                blocked: empty ? 'Выберите огни на сетке или добавьте эффект' : !strobe ? 'not available' : playWhy(strobe) || (strobe.running && !playing ? 'the ' + strobe.running + ' is running' : null) ||
                    gateWhy(checks(), 'sequence') || (needsStandstill()?'Нужны свежие данные о скорости 0 км/ч':null),
                note: strobe && strobe.note, noteType: strobe && strobe.noteType,
                pick: (i) => {
                    if(locked())return;
                    tourMs=null;
                    if(ready)readySlot=i;else slot=i;
                    return restart();
                },
                toggle: (b, fn) => { if(ready||locked())return; Presets.toggle(p, b, fn); savePresets(); seqRevision++;return redraw(); },
                play: () => {
                    if(empty||tourMs||page!==5||revision!==seqRevision||locked()||needsStandstill())return render();
                    strobe.play(p.beats, { beatMs: p.beatMs, loops: 10 }).catch((e) => log.warn('sequence: ' + e));
                    return redraw();
                },
                stop: () => { strobe.stop(); return redraw(); },
                effectName: (Presets.EFFECTS.find((e) => e[1] === p.name) || [])[1],
                effect: () => { if(ready||locked())return; const E = Presets.EFFECTS, k = E.findIndex((e) => e[1] === p.name); Presets.fill(p, E[(k + 1) % E.length][0]); savePresets(); return restart(); },
                speed: ms=>{
                    if(locked()||!Programs.valid(ms))return;
                    if(tourMs){tourMs=ms;return restart();}
                    p.beatMs=ms;
                    if(ready)saveFailed=!Programs.save(speedFile,programs);else savePresets();
                    return restart();
                },
            });
        }
        // Stealth (its own setting, private property only): the headlight units dark while parked, for the minutes set
        let stealthT0 = 0;
        function drawStealthTab(cv, t) {
            const on = !!strobe && strobe.running === 'stealth', mins = ['1', '5', '10'].indexOf(String(settings.get('stealthMin'))) >= 0 ? +settings.get('stealthMin') : 5;
            const permitted=settings.get('stealth')===true;
            const canEnable=()=>settings.get('strobe')===true && leverStatus().moving===false && !control._away && !strobe.running;
            drawStealth(cv, t, {
                permitted, canEnable: canEnable(),
                toggle() {
                    if (page===6 && !serviceOpen && !strobe.running && (permitted || canEnable()))
                        settings.set('stealth',!permitted,'user');
                    return redraw();
                },
                on, minutes: mins, leftMs: mins * 60000 - (Date.now() - stealthT0),
                why: !strobe ? 'not available' : stealthWhy(strobe), headName: strobe && strobe.headKind ? strobe.headKind.toUpperCase() : '',
                blocked: !strobe ? null : (strobe.running && !on ? 'the ' + strobe.running + ' is running' : null) || gateWhy(checks(), 'stealth'),
                note: strobe && strobe.note, noteType: strobe && strobe.noteType,
                start: () => { if (serviceOpen || page!==6 || gateWhy(checks(),'stealth')) return redraw(); stealthT0 = Date.now(); strobe.stealth({ ms: mins * 60000 }).catch((e) => log.warn('stealth: ' + e)); return redraw(); },
                stop: () => { strobe.stop(); return redraw(); },
                cycleMinutes: () => { settings.set('stealthMin', String({ 1: 5, 5: 10, 10: 1 }[mins])); return redraw(); },
            });
        }

        const startup = require('./startup').createStartup(ctx, W, H, () => { dirty = true; });
        let renderedNight;
        async function render() {
            if (startup.pending()) return startup.paint();
            const base=ctx.theme();
            renderedNight = control.isNight();
            const themed=Studio.theme(base, renderedNight);
            const t = page===3 ? Object.assign({},themed,{sel:Favourites.gold})
                : editing ? Object.assign({},themed,{sel:Modes.accent(editing)})
                : themed;
            const cv = ctx.canvas(W, H).clear(t.bg);
            const names = tabs();
            if(page!==4){leverDraft=null;pulsePresets=false;frontPreview.reset();}
            if(page!==5 && tourMs){tourMs=null;seqRevision++;}
            const strobeAllowed = settings.get('strobe') === true;
            if (strobe && strobe.restoreWarning) {
                clearInput();
                Studio.backdrop(cv, {accent: '#ff4558'});
                cv.text('Проверьте фары', 90, 165, 46, '#ff646e', {literal:true});
                require('./exterior').fit(cv,strobe.restoreWarning,90,235,1420,24,'#ffffff');
                cv.text('Программы фар отключены. Проверьте штатный свет перед движением.',90,295,23,'#d7e3ef',{literal:true});
                Studio.rotary(cv,'restore-ack',90,368,330,62,'Понятно',()=>{
                    strobe.restoreWarning=null;
                    strobe.note='';
                    serviceOpen=false; leaveDiagnostic(); lightDetails=false; turnDraft=null;
                    modeDraft=null; editing=null; page=HOME; pauseCheck();
                    return redraw();
                },true,'#ff646e');
                dirty=false;
                return startup.present(cv,false);
            }
            if (serviceOpen) {
                const linSum = lights.lights.length
                    ? 'Модулей в списке: ' + lights.lights.length + ' · подтверждённых команд: ' + (lights.writes || 0)
                    : 'Поиск модулей подсветки BDC/LIN…';
                Studio.serviceView(cv, t, {
                    linSummary: linSum,
                    strobeOn: strobeAllowed,
                    back: () => service(false),
                    openLin: () => {
                        leaveDiagnostic(); turnDraft=null; editing=null; serviceOpen=false;
                        page=0; lightDetails=true; return redraw();
                    },
                    openTurnsDiag: () => {
                        leaveDiagnostic(); lightDetails=false; turnDraft=null; editing=null;
                        serviceOpen=false; page=HOME;
                        diagnostic = { row: -1, history: false, access: false, subscriptions: false, explore: null, page: 0, path: null, frozen: null, report: null, rendered: 0 };
                        control.sync.reader.diagnostic(true);
                        return redraw();
                    },
                    toggleStrobe: () => {
                        settings.set('strobe', !strobeAllowed, 'user');
                        return redraw();
                    },
                    stopAll: () => {
                        if (strobe) strobe.stop();
                        if (settings.get('strobe')) settings.set('strobe',false,'user');
                        control.stopAll();
                        leaveDiagnostic(); clearInput(); clearEffects();
                        lightDetails=false; turnDraft=null; modeDraft=null; editing=null;
                        leverDraft=null; model=false; favPrompt=null; demoSide=manualSide=0;
                        serviceOpen=false; page=HOME; pauseCheck();
                        return redraw();
                    }
                });
            }
            else if (lightDetails && !turnDraft) Colour.diagnostics(cv,t,lights,others,()=>{
                lightDetails=false; return render();
            });
            else if (diagnostic) diagnosticScreen(cv);
            else if (turnDraft) drawTurnColour(cv, t);
            else if (page === HOME) drawHome(cv, t);
            else if (page === NIGHT) Studio.nightView(cv, t, {
                look: control.look(), lights: shown(),
                decorLower: settings.get('decorWith') === 'lower',
                nightDim: settings.get('nightDim') !== false,
                dayOff: settings.get('dayOff') === true,
                keep: settings.get('keep') !== false,
                doorFoot: settings.get('footwellDoor') !== false,
                toggleNightDim: () => { settings.set('nightDim', !(settings.get('nightDim') !== false), 'user'); return redraw(); },
                toggleDayOff: () => { settings.set('dayOff', !(settings.get('dayOff') === true), 'user'); return redraw(); },
                toggleKeep: () => { settings.set('keep', !(settings.get('keep') !== false), 'user'); return redraw(); },
                toggleDoorFoot: () => { settings.set('footwellDoor', settings.get('footwellDoor') === false, 'user'); return redraw(); }
            });
            else if (page >= 4 && !strobeAllowed) Studio.frontLockedView(cv, t, {
                enable: () => { settings.set('strobe', true, 'user'); strobeSeen = Date.now(); pauseCheck(); return redraw(); },
                openService: () => service(true)
            });
            else [drawColour, drawAnimations, drawModes, drawFavs, drawStrobe, drawSeq, drawStealthTab][page](cv, t);

            // Clean sub-section pill switcher inside merged tabs (zero overlap with sub-screens)
            const inOverlay = serviceOpen || lightDetails || diagnostic || leverDraft || (page === 5 && !ready);
            if (!inOverlay) {
                const topIdx = topIndexOf();
                if (topIdx === 1) {
                    cv.fillRect(764, 52, 430, 40, '#02040a');
                    Studio.subPills(cv, 766, 54, 340, [
                        { id: 'colour', label: 'Цвет', fn: () => { styleSub = 0; clearEffects(); page = 0; return redraw(); } },
                        { id: 'effects', label: 'Эффекты', fn: () => { styleSub = 1; page = 1; return redraw(); } }
                    ], page === 1 ? 'effects' : 'colour', t.sel);
                } else if (topIdx === 2) {
                    cv.fillRect(764, 52, 470, 40, '#02040a');
                    Studio.subPills(cv, 766, 54, 460, [
                        { id: 'modes', label: 'Режимы', fn: () => { autoSub = 2; modeDraft = null; turnDraft = null; selectedMode = editing || ambient.mode(); page = 2; return redraw(); } },
                        { id: 'signals', label: 'Сигналы', fn: () => { autoSub = TURNS; return openTurns(); } },
                        { id: 'night', label: 'Ночь', fn: () => { autoSub = NIGHT; modeDraft = null; turnDraft = null; page = NIGHT; return redraw(); } }
                    ], turnDraft ? 'signals' : (page === NIGHT ? 'night' : 'modes'), turnDraft ? '#ff9d2e' : (page === 2 ? Modes.accent(selectedMode) : t.sel));
                } else if (topIdx === 3 && strobeAllowed) {
                    cv.fillRect(678, 52, 480, 40, '#02040a');
                    Studio.subPills(cv, 680, 54, 460, [
                        { id: 'show', label: 'Шоу', fn: () => { frontSub = 5; page = 5; seqOrigin = seqNow(); strobeSeen = Date.now(); pauseCheck(); return redraw(); } },
                        { id: 'strobe', label: 'Стробоскоп', fn: () => { frontSub = 4; page = 4; strobeSeen = Date.now(); pauseCheck(); return redraw(); } },
                        { id: 'stealth', label: 'Стоянка', fn: () => { frontSub = 6; page = 6; strobeSeen = Date.now(); pauseCheck(); return redraw(); } }
                    ], page === 4 ? 'strobe' : (page === 6 ? 'stealth' : 'show'), Studio.champagne);
                }
            }

            const frameTheme=page===2 && !turnDraft ? Object.assign({},t,{sel:Modes.accent(selectedMode)}) : t;
            Studio.nav(cv, frameTheme, names, serviceOpen ? -1 : topIndexOf(), () => service(!serviceOpen), mgu.SPEC.version);
            dirty = false;
            await startup.present(cv, !serviceOpen && !diagnostic && !lightDetails);
        }
        /*
         * The Strobe tab on screen: the ambient lights stop writing (their animation's requests to the body controller
         * in between got the strobe's diagnostic session refused, issue #157), and carry on once the tab is left: another
         * tab, the screen gone (the loop stops ticking) or the Strobe setting off. paused: { moving } while held.
         */
        let paused = null, strobeSeen = 0;
        const PAUSE_KEY = 'strobe-tab', SEEN_MS = 1500;
        const animating = () => !!((lights.scene && S.moves(lights.scene)) || (lights._overs && lights._overs.size));
        const pauseCheck = () => {
            // (and the Sequencer and Stealth tabs: the same body controller and headlights)
            const want = !serviceOpen && !diagnostic && !lightDetails && page >= 4 && settings.get('strobe') === true && Date.now() - strobeSeen < SEEN_MS;
            if (want && !paused) {
                paused = { moving: animating() };
                log.info('ambient: ' + (paused.moving ? 'animation' : 'light updates') + ' paused for the Strobe tab');
                lights.hold(PAUSE_KEY, true).catch((e) => log.warn('ambient: hold: ' + e));
                dirty = true;
            } else if (!want && paused) {
                paused = null;
                log.info('ambient: the Strobe tab left, the lights carry on');
                lights.hold(PAUSE_KEY, false);
                dirty = true;
            }
        };
        setInterval(pauseCheck, 250);
        // moving lights redraw MOVE_DRAW_MS apart (the lights' writes share the app's one thread), the rest when something
        // changes
        let movedAt = 0, lastDiagWrites = -1, lastDiagCheck = null, cabin = control.cabinUntilMoving(), uncertain = false;
        const tick = () => {
            // A signal can arrive while the screen is closed or the look is static.
            // Invalidate only the display, without reporting user activity.
            if (renderedNight !== control.isNight()) dirty = true;
            if (strobe.restoreWarning) return dirty ? render() : null;
            if (startup.animating()) return render();
            if (serviceOpen) return dirty ? render() : null;
            const stale=!!unknownSpeed();
            if (uncertain!==stale){ uncertain=stale;dirty=true; }
            if (cabin !== control.cabinUntilMoving()) {
                cabin = control.cabinUntilMoving();
                dirty = true;
            }
            if (lightDetails && (lights.writes !== lastDiagWrites || lastDiagCheck !== others.checkedAt)) {
                lastDiagWrites = lights.writes;
                lastDiagCheck = others.checkedAt;
                dirty = true;
            }
            control.sync.reader.diagnostic(!!diagnostic && !diagnostic.rhythm);
            if(diagnostic){
                if(diagnostic.report){
                    const job=diagnostic.report,sync=control.sync;
                    if(!job.result || job.data || sync.clock.now()<job.after)return null;
                    job.data=job.result;
                    job.frame=job.fixed || sync.monitor.snapshot(sync);
                    return render();
                }
                const elapsed=control.sync.clock.now()-diagnostic.rendered;
                return !diagnostic.frozen && (elapsed>=250 || elapsed<0) ? render() : null;
            }
            if (page >= 4) { strobeSeen = Date.now(); pauseCheck(); }
            const effectPage=page===1 && !turnDraft;
            const moving=page===HOME ? S.moves(control.target().look || control.look()) : page===3 ? favMoves : page===2 ? modeMoves
                : effectPage ? (alerts?!!alertTest:S.moves(effectDraft||look())) : S.moves(lights.scene);
            if (demoSide && page === HOME) {
                const phase = Math.floor((Date.now() - demoStart) / 375);
                if (phase !== demoPhase) { demoPhase = phase; dirty = true; }
                if (phase >= 6 || phase < 0) { demoSide = 0; dirty = true; }
            }
            const due = moving && page >= HOME && page <= 3 && !lightDetails && !turnDraft && Date.now() - movedAt >= (page>=1?125:MOVE_DRAW_MS);
            if (due) movedAt = Date.now();
            // (the Strobe tab: its checks follow the car, so it draws on each tick)
            return dirty || due || page >= 4 || (turnDraft && lastTiming !== turnPhase().key) ? render() : null;
        };

        // Palette tiles and turn controls own their taps. Only sliders and the 3D model take gestures.
        const DRAG_MS = 120;
        let drag = null;
        const dragApply = () => {
            if (!drag || serviceOpen || diagnostic || lightDetails || turnDraft) return null;
            if (!turnDraft && fallback()) { clearTimeout(drag.timer); drag=null; return null; }
            drag.at = Date.now(); clearTimeout(drag.timer); drag.timer = null;
            if (drag.what === 'car') {
                // a finger across turns the car about its length, up and down leans it back; it stays as left
                carView.roll = Math.max(-MAX_ROLL, Math.min(MAX_ROLL, drag.r0 + (drag.x - drag.x0) * 0.25));
                carView.pitch = Math.max(0, Math.min(MAX_PITCH, drag.p0 + (drag.y - drag.y0) * 0.25));
                return page===1 ? render() : redraw();
            }
            return null;
        };
        if (ctx.onTouch) {
            ctx.onTouch((phase, x, y) => {
                if(startup.blocked())return true;
                if(strobe.restoreWarning || serviceOpen || diagnostic || lightDetails || turnDraft){ clearInput(); return false; }
                if (phase === 1) {
                    if (drag) clearTimeout(drag.timer);
                    drag = null;
                    sliding = null;
                    if (page === HOME && !turnDraft) {
                        const zone = Studio.sliderAt(x, y);
                        if (!zone) return false;
                        sliding = { zone, bright: Studio.sliderValue(x) };
                        dirty = true;
                        return true;
                    }
                    if (!turnDraft && fallback()) return false;
                    if (!turnDraft && page === 0 && Colour.sliderAt(x,y)) {
                        sliding = {page:0,zone:part,bright:Colour.sliderValue(x)};
                        dirty=true;
                        return true;
                    }
                    if (!turnDraft && carAt(x,y)) {
                        drag = { what: 'car', at: 0, x, y, x0: x, y0: y, r0: carView.roll, p0: carView.pitch, timer: null };
                        return true;
                    }
                    return false;
                }
                // Lock to one row until release. A preview never writes settings or sends commands.
                if (sliding) {
                    const palette = sliding.page === 0;
                    const value = palette ? Colour.sliderValue(x) : Studio.sliderValue(x);
                    if (phase === 3) {
                        const zone = sliding.zone;
                        sliding = null;
                        if (!palette) setHomeBright(zone,value);
                        else if (!fallback() && part===zone) setBright(value);
                    }
                    else if (phase === 2) sliding.bright = value;
                    else sliding = null;
                    dirty = true;
                    return true;
                }
                if (!drag) return false;
                if (phase !== 2 && phase !== 3) { clearTimeout(drag.timer); drag=null; return true; }
                drag.x = x; drag.y = y;
                if (phase === 3) { dragApply(); drag = null; return true; }
                const wait = drag.at + DRAG_MS - Date.now();
                if (wait <= 0) dragApply(); else if (!drag.timer) drag.timer = setTimeout(dragApply, wait);
                return true;
            });
        } else if (ctx.onTap) {
            ctx.onTap((x, y) => {
                if(startup.blocked() || strobe.restoreWarning || serviceOpen || diagnostic || lightDetails || turnDraft)return null;
                if (page === HOME && !turnDraft) {
                    const zone = Studio.sliderAt(x, y);
                    return zone ? setHomeBright(zone, Studio.sliderValue(x)) : null;
                }
                if (!turnDraft && (page !== 0 || fallback())) return null;
                if (!turnDraft && Colour.sliderAt(x,y)) return setBright(Colour.sliderValue(x));
                return null;
            });
        }
        ctx.onTab((i) => {
            if(startup.blocked() || strobe.restoreWarning)return null;
            serviceOpen = false;
            lightDetails=false;
            sliding = null;
            if (drag) { clearTimeout(drag.timer); drag = null; }
            if (i < 0 || i >= TOP_TABS.length) return;
            favPrompt = null; editing = null;
            if(page===5){tourMs=null;seqRevision++;}
            leaveDiagnostic();
            leverDraft=null;
            demoSide = 0;
            manualSide = 0;
            clearEffects();
            modeDraft = null;
            turnDraft = null;
            if (i === 0) {
                page = HOME; editing = null; model = false;
            } else if (i === 1) {
                page = styleSub; model = false;
            } else if (i === 2) {
                editing = null; model = false;
                if (autoSub === TURNS) return openTurns();
                if (autoSub === NIGHT) { page = NIGHT; }
                else { selectedMode = ambient.mode(); modeStart = Date.now(); page = 2; }
            } else if (i === 3) {
                editing = null; model = false;
                page = frontSub;
                if (page === 5) seqOrigin = seqNow();
                strobeSeen = Date.now();
            }
            pauseCheck();
            return redraw();
        });
        lights.on('change', () => { dirty = true; });
        ambient.on('change', () => { dirty = true; });
        others.on('change', () => { dirty = true; });
        others.on('status', () => { dirty = true; });
        if (strobe) strobe.on('change', () => { dirty = true; });
        settings.onChange((key) => {
            // Do not reapply a stale draft after an edit from Settings or history.
            if (key==='strobe' || /^strobeLever/.test(key)) leverDraft=null;
            dirty=true;
        });
        ctx.loop('MAIN', 8, tick);
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
