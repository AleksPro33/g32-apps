'use strict';
// A colour preference, independent of the exterior lighting interlocks.
// Only a fresh explicit P and zero speed can start the cabin override.
// D, R and N at rest cannot end it. Any valid motion ends it immediately.
const FRESH = 5000;
function time() {
    const t = process.hrtime();
    return t[0] * 1000 + t[1] / 1e6;
}

class Parking {
    constructor(change, now) {
        this.change = change;
        this.now = now || time;
        this.reset();
    }
    reset() {
        this.cabin = false;
        this.zero = null;
        this.zeroWall = null;
        this.selectors = {};
    }
    // Unknown speed is not positive motion. Keep the existing colour until
    // a valid movement sample arrives, but stop claiming a fresh standstill.
    freshZero() {
        const elapsed = this.now() - this.zero, wall = Date.now() - this.zeroWall;
        return this.zero !== null && elapsed >= 0 && elapsed < FRESH && wall >= 0 && wall < FRESH;
    }
    uncertain() { return this.cabin && !this.freshZero(); }
    speed(v) {
        const raw = v != null ? v.speedVehicleCentreOfGravity : null;
        if (!Number.isInteger(raw) || raw < 0 || raw >= 400 * 64) {
            this.zero = null;
            return;
        }
        if (raw > 0) {
            const previous = this.cabin;
            this.reset(); // a later stop needs a new P, even in slow traffic
            if (previous) this.change();
            return;
        }
        this.zero = this.now();
        this.zeroWall = Date.now();
        this.check();
    }
    selector(key, value, code) {
        this.selectors[key] = { at: this.now(), park: value === 'P' || value === code };
        this.check();
    }
    check() {
        if (this.cabin || this.zero === null) return;
        const now = this.now(), fresh = at => now >= at && now - at < FRESH;
        const recent = Object.keys(this.selectors).map(k => this.selectors[k]).filter(s => fresh(s.at));
        if (this.freshZero() && recent.length && recent.every(s => s.park)) {
            this.cabin = true;
            this.change();
        }
    }
    watch(signals, log, awake) {
        const take = (key, member, code) => v => {
            if (awake()) this.selector(key, v && v[member], code);
        };
        return signals.watch('de.bmw.infrastructure.VehicleInformation', '1', {
            statusGearboxDrive: take('stage', 'statusActualStageDrive', 1),
            DataPowerTrain2: take('selection', 'statusGearSelectionDrive', 3)
        }, log, { pollMs: 2000, onService: state => {
            if (state !== 'online') this.selectors = {};
        }}).catch(e => log.warn('ambient: selector unavailable: ' + e));
    }
}
module.exports = { Parking };
