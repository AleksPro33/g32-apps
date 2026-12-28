'use strict';
const Engine = require('./kit/engine');
const { ColdStarts, TEMP_MS } = require('./coldstarts');
const { DriveLog } = require('./kit/drivelog');
const { Moving } = require('./gearbox');
const G0 = 9.80665, DYNAMIC_MS = 5000;
const fresh = (at, now, ttl) => Number.isFinite(at) && now >= at && now - at < ttl;
const scaled = (raw, invalid, factor, offset) =>
    Number.isInteger(raw) && raw >= 0 && raw < invalid ? raw * factor + offset : null;

// Keep the kit's history and CSV format. A gap in RPM suspends sampling,
// never simulates a stop or a new engine start.
class History extends DriveLog {
    constructor(opts) {
        super(opts);
        this.at = {};
    }

    expire(now) {
        for (const k of this.channels) {
            if (!fresh(this.at[k], now, TEMP_MS)) this.last[k] = null;
        }
    }

    rpm(r) {
        const now = this.now();
        this.expire(now);
        if (!fresh(this.rpmAt, now, DYNAMIC_MS) || !this.running) this.lastSample = 0;
        this.rpmAt = Number.isFinite(r) ? now : null;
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
        // The dashboard sends its cached EGS value on speed/RPM events.
        // Wait for that drive's own fresh reading before seeding this channel.
        this.last.gearbox = this.at.gearbox = null;
        super._start(now);
        if (Number.isFinite(this.last.oil)) this.cur.oil0 = this.last.oil;
    }
}

async function background(bg, limitFor) {
    const { settings, signals, log, dataDir } = bg;
    const engine = new Engine({ settings, dataDir, log });
    const warm = () => settings.get('warmOil');
    const cs = new ColdStarts({ settings, limit: oil => limitFor(engine, settings, oil), warm });
    const drives = new History({ settings, key: 'drives', channels: ['oil', 'coolant', 'gearbox'], dataDir,
        csv: () => settings.get('driveCsv'), stats: true, keep: 30, warmAt: warm });
    const v = { speed: null, odo: null, gLong: null, gLat: null, torque: null, rpm: null };
    const at = {};
    function put(k, n) {
        at[k] = n === null ? null : Date.now();
        v[k] = n;
    }
    function watch(iface, h) {
        if (!signals || !signals.watch) return;
        const opts = { latestOnly: true, onService(state) {
            if (state === 'offline' || state === 'error') {
                for (const key of Object.keys(h)) if (key !== 'statusVehiclePartType') h[key]({});
            }
        } };
        Promise.resolve(signals.watch(iface, '1', h, log, opts)).catch(e => log.warn('cold starts: ' + (e && e.message || e)));
    }
    watch('de.bmw.infotainment.vehicle.CDS', {
        statusEngineSpeed2(x) {
            const r = scaled(x && x.actualValueRPMEngineCrankshaft, 65535, 0.25, 0);
            put('rpm', r);
            cs.rpm(r);
            drives.rpm(r);
        },
        statusEngineTemperature(x) {
            const oil = scaled(x && x.temperatureEngineOilDrive, 255, 1, -48);
            cs.oil(oil);
            drives.value('oil', oil);
            drives.value('coolant', scaled(x && x.temperatureEngineDrive, 255, 1, -48));
        },
    });
    watch(Engine.SIGNAL[0], Object.assign({
        statusCarSpeed2: x => put('speed', scaled(x && x.speedVehicleCentreOfGravity, 65535, 0.015625, 0)),
    }, engine.handlers()));
    watch('de.bmw.infotainment.vehicle.CDS2', {
        statusLongitudinalAccelerationMassCenter: x => put('gLong', scaled(x && x.longitudinalAccelerationCentreOfGravity, 65535, 0.002 / G0, -65 / G0)),
        statusLateralAccelerationMassCenter: x => put('gLat', scaled(x && x.lateralAccelerationCentreOfGravity, 65535, 0.002 / G0, -65 / G0)),
    });
    watch('de.bmw.infotainment.drivingexcitement.FES', {
        statusActualValueTorque2: x => put('torque', scaled(x && x.actualValueTorqueCrankshaft, 4095, 0.5, -1023.5)),
    });
    watch('de.bmw.infotainment.KombiIF', {
        statusRangeTankStatus: x => put('odo', scaled(x && x.mileageKilometre, 16777215, 1, 0)),
    });
    // Keep a passive source even on a headless boot. Never start TASU in the background.
    const transmission = new Moving(false);
    watch('de.bmw.infrastructure.analytics.BasicDataSet', {
        basicDataSet(x) {
            const now = Date.now();
            transmission.put(scaled(x && x.valueTemperatureTransmissionOil, 255, 1, -48), now);
            if (!drives.dashboardActive || !drives.dashboardActive()) drives.value('gearbox', transmission.get(now));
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
    return { cs, drives, v, transmission };
}

module.exports = background;
