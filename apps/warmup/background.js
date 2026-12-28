'use strict';
const Engine = require('./profile');
const fs = require('fs');
const { ColdStarts, TEMP_MS, RUN_RPM, OFF_MS } = require('./coldstarts');
const { DriveLog, SAVE_MS, ROW_MS, TRACE_MS } = require('./kit/drivelog');
const { Moving } = require('./gearbox');
const G0 = 9.80665, DYNAMIC_MS = 5000;
const fresh = (at, now, ttl) => Number.isFinite(at) && now >= at && now - at < ttl;
const scaled = (raw, invalid, factor, offset) =>
    Number.isInteger(raw) && raw >= 0 && raw < invalid ? raw * factor + offset : null;

function sameBoot(age) {
    try {
        const uptime = parseFloat(fs.readFileSync('/proc/uptime', 'utf8'));
        if (Number.isFinite(uptime)) return age <= uptime * 1000;
    } catch (e) { /* unavailable on some units and on the preview host */ }
    return true;
}

// 1.12.20 left live set on a stopped engine too. Beyond a start-stop
// interval accept only a periodic save corroborated by the same start.
function candidate(d, starts, now) {
    if (!d || (!d.live && !d.checkpoint) || !d.ch || !Number.isFinite(d.at) || !Number.isFinite(d.ms) || d.ms < 0) return null;
    const saved = d.checkpoint ? d.checkpoint.at : d.at + d.ms;
    const age = now - saved;
    if (!fresh(saved, now, SAVE_MS + OFF_MS) || now < d.at || !sameBoot(age)) return null;
    const last = starts.stats().last[0];
    if (last && last.at > d.at + 1000) return null;
    if (d.checkpoint) {
        if (!d.checkpoint.running && age >= OFF_MS) return null;
        return { stoppedAt: d.checkpoint.running ? null : saved };
    }
    if (age >= OFF_MS) {
        const periods = Math.floor(d.ms / SAVE_MS);
        const drift = Math.min(5000, 1000 + periods * 150);
        if (!last || Math.abs(last.at - d.at) > 1000 || d.ms % SAVE_MS > drift) return null;
    }
    return { stoppedAt: null };
}

// Keep the kit's history and CSV format. A gap in RPM suspends sampling,
// never simulates a stop or a new engine start.
class History extends DriveLog {
    constructor(opts, starts) {
        // DriveLog closes live rows in its constructor. Keep the saved snapshot
        // intact until the first valid RPM permits a decision.
        const stored = opts.settings.get(opts.key);
        const rows = Array.isArray(stored) ? stored.map(d => d && Object.assign({}, d, {live: false})) : [];
        super(Object.assign({}, opts, {settings: {get: () => rows}}));
        this.settings = opts.settings;
        this.starts = starts;
        this.pending = stored && stored[0];
        this.gap = 0;
        this.at = {};
    }

    reset() {
        this.pending = null;
        this.running = false;
        super.reset();
    }

    restore(r, now) {
        if (!this.pending || !Number.isFinite(r) || (r >= 300 && r <= RUN_RPM)) return;
        const old = this.pending;
        this.pending = null;
        const match = candidate(old, this.starts, now);
        if (!match || !this.list[0] || this.list[0].at !== old.at) return;
        const d = this.cur = this.list[0];
        const stoppedAt = !old.checkpoint && r < 300 ? old.at + old.ms : match.stoppedAt;
        this.running = stoppedAt === null;
        this.stoppedAt = this.running ? -Infinity : stoppedAt;
        this.starts.resume(d.at, stoppedAt);
        d.live = this.running;
        this.gap = now - d.at - d.ms;
        const s = d.s || {};
        this.awaitWarm = !Number.isFinite(s.warm);
        const km = Number.isFinite(s.km) ? s.km : 0;
        this.segmentKm = km;
        this.segmentOdo = null;
        d.x = { dist: km, vSum: (s.vAvg || 0) * (s.moving || 0), odo0: null, odo1: null, next: now + TRACE_MS };
        if (this.traces[d.at]) this.traces[d.at].push(null);
        this.lastSample = 0;
        this.savedAt = 0;
        if (this.running && r > RUN_RPM) {
            // These arrived in the new process before its first RPM.
            for (const k of this.channels) if (Number.isFinite(this.last[k])) super.value(k, this.last[k]);
        }
    }

    sample(v) {
        // Use the first fresh odometer as a new baseline. Never charge for
        // the unseen interval or replace pre-restart kilometres by a delta.
        if (this.segmentKm && Number.isFinite(v.odo)) {
            if (this.segmentOdo === null) this.segmentOdo = v.odo;
            if (v.odo - this.segmentOdo < 10) v.odo = null;
            else this.cur.x.odo0 = this.segmentOdo - this.segmentKm;
        }
        super.sample(v);
    }

    _touch(t, force) {
        // Keep real timestamps for saves/CSV, exclude unobserved restart time.
        this.cur.ms = Math.max(this.cur.ms, t - this.cur.at - this.gap);
        if (this.awaitWarm && this.cur.s && Number.isFinite(this.cur.s.warm)) {
            this.cur.s.warm = Math.round(this.cur.ms / 1000);
            this.awaitWarm = false;
        }
        if (force || t - this.savedAt >= SAVE_MS) this._save();
        if (this.running && t - this.rowAt >= ROW_MS) this._row(t, false);
    }

    _save() {
        if (this.cur) {
            this.cur.live = this.running;
            this.cur.checkpoint = { at: this.running ? this.now() : this.stoppedAt, running: this.running };
        }
        super._save();
    }

    expire(now) {
        for (const k of this.channels) {
            if (!fresh(this.at[k], now, TEMP_MS)) this.last[k] = null;
        }
    }

    rpm(r) {
        const now = this.now();
        this.expire(now);
        this.restore(r, now);
        this.starts.rpm(r);
        if (!fresh(this.rpmAt, now, DYNAMIC_MS) || !this.running) this.lastSample = 0;
        this.rpmAt = Number.isFinite(r) ? now : null;
        if (!this.running && r > RUN_RPM) this.savedAt = 0;
        super.rpm(r);
    }

    value(k, value) {
        const now = this.now();
        this.expire(now);
        if (!Number.isFinite(value)) {
            this.last[k] = this.at[k] = null;
            return;
        }
        this.at[k] = now;
        if (!fresh(this.rpmAt, now, DYNAMIC_MS)) {
            this.last[k] = value;
            return;
        }
        super.value(k, value);
    }

    _start(now) {
        this.gap = this.segmentKm = 0;
        this.awaitWarm = false;
        this.segmentOdo = null;
        // The dashboard sends its cached EGS value on speed/RPM events.
        // Wait for that drive's own fresh reading before seeding this channel.
        this.last.gearbox = this.at.gearbox = null;
        super._start(now);
        if (Number.isFinite(this.last.oil)) this.cur.oil0 = this.last.oil;
    }
}

async function background(bg, limitFor) {
    const { settings, signals, log, dataDir } = bg;
    Engine.migrate(settings);
    const engine = new Engine({ settings, dataDir, log });
    const warm = () => settings.get('warmOil');
    const cs = new ColdStarts({ settings, limit: oil => limitFor(engine, settings, oil), warm });
    const drives = new History({ settings, key: 'drives', channels: ['oil', 'coolant', 'gearbox'], dataDir,
        csv: () => settings.get('driveCsv'), stats: true, keep: 30, warmAt: warm }, cs);
    const transmission = new Moving(false), reserve = new Moving(true);
    const atf = require('./atf-background')(bg, (value, received) => {
        if (!drives.running || !drives.cur || !fresh(drives.rpmAt, Date.now(), 3000)) return;
        const first = !drives.cur.ch.gearbox;
        reserve.put(value, received);
        drives.value('gearbox', value);
        drives.at.gearbox = received;
        if (first) drives._save();
    }, engine);
    const configOnly = bg.app && bg.app.startReason === 'CONFIG_STATE';
    const inFront = () => drives.dashboardActive && drives.dashboardActive();
    const v = { speed: null, odo: null, gLong: null, gLat: null, torque: null, rpm: null };
    const at = {};
    function put(k, n) {
        at[k] = n === null ? null : Date.now();
        v[k] = n;
    }
    function watch(iface, h, pollMs) {
        if (!signals || !signals.watch) return;
        const opts = { latestOnly: true, pollMs, onService(state) {
            if (state === 'offline' || state === 'error') {
                for (const key of Object.keys(h)) h[key]({});
            }
        } };
        Promise.resolve(signals.watch(iface, '1', h, log, opts)).catch(e => log.warn('cold starts: ' + (e && e.message || e)));
    }
    watch('de.bmw.infotainment.vehicle.CDS', {
        statusEngineSpeed2(x) {
            const r = scaled(x && x.actualValueRPMEngineCrankshaft, 65535, 0.25, 0);
            put('rpm', r);
            drives.rpm(r);
            if (r === null || r <= 400) reserve.reset();
            if (!configOnly) atf.rpm(r);
        },
        statusEngineTemperature(x) {
            const oil = scaled(x && x.temperatureEngineOilDrive, 255, 1, -48);
            cs.oil(oil);
            drives.value('oil', oil);
            drives.value('coolant', scaled(x && x.temperatureEngineDrive, 255, 1, -48));
        },
    });
    watch(Engine.SIGNAL[0], engine.handlers(), 30000);
    // On ID7 a steady speed generates no changes. Get a fresh observation
    // in each one-second trip sample, without replaying a lost packet.
    watch(Engine.SIGNAL[0], {
        statusCarSpeed2: x => put('speed', scaled(x && x.speedVehicleCentreOfGravity, 65535, 0.015625, 0)),
    }, 750);
    watch('de.bmw.infotainment.vehicle.CDS2', {
        statusLongitudinalAccelerationMassCenter: x => put('gLong', scaled(x && x.longitudinalAccelerationCentreOfGravity, 65535, 0.002 / G0, -65 / G0)),
        statusLateralAccelerationMassCenter: x => put('gLat', scaled(x && x.lateralAccelerationCentreOfGravity, 65535, 0.002 / G0, -65 / G0)),
    });
    watch('de.bmw.infotainment.drivingexcitement.FES', {
        statusActualValueTorque2: x => put('torque', scaled(x && x.actualValueTorqueCrankshaft, 4095, 0.5, -1023.5)),
    });
    watch('de.bmw.infotainment.KombiIF', {
        statusRangeTankStatus: x => put('odo', scaled(x && x.mileageKilometre, 16777215, 1, 0)),
    }, 3000);
    // A validated passive sample takes precedence over the background reader.
    watch('de.bmw.infrastructure.analytics.BasicDataSet', {
        basicDataSet(x) {
            const now = Date.now();
            transmission.put(scaled(x && x.valueTemperatureTransmissionOil, 255, 1, -48), now);
            const value = transmission.get(now);
            atf.basic(value);
            if (value !== null) reserve.reset();
            if (!inFront() && (value !== null || reserve.get(now) === null)) drives.value('gearbox', value);
        },
    });
    let previousSpeedAt = null;
    const timer = setInterval(() => {
        const now = Date.now();
        for (const k of Object.keys(v)) if (!fresh(at[k], now, DYNAMIC_MS)) put(k, null);
        drives.expire(now);
        // Never integrate the same speed packet twice or bridge a telemetry gap.
        const speed = at.speed !== previousSpeedAt ? v.speed : null;
        previousSpeedAt = at.speed;
        if (!fresh(drives.lastSample, now, DYNAMIC_MS) || speed === null) drives.lastSample = 0;
        if (v.rpm === null || !drives.running) { drives.lastSample = 0; return; }
        const kw = v.torque === null ? null : v.torque * v.rpm / 9549;
        drives.sample({ speed, odo: v.odo, gLong: v.gLong, gLat: v.gLat, kw });
        if (speed === null) drives.lastSample = 0;
    }, 1000);
    if (timer.unref) timer.unref();
    return { cs, drives, v, transmission, engine, atf, reserve };
}

module.exports = background;
