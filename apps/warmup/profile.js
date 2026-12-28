'use strict';
const fs = require('fs');
const Engine = require('./kit/engine');

// G32 630d, DDE D83BX7C0. Only the complete physical F150 reply from 0x12
// identifies this diesel. An unknown index says nothing about the fuel type.
const B57 = 0x0F1FE8;
class Profile extends Engine {
    static migrate(settings) {
        // The previous G32 build persisted diesel as its default. Once only.
        if (settings.get('_warmupAuto22') || settings.get('egsProfile') !== '0F21D0' || !settings.set) return;
        const old = settings.get('engine');
        if (old === 'diesel') settings.set('engine', 'auto');
        settings.set('_warmupAuto22', true);
    }
    manual() {
        const s = this.settings.get('engine');
        return s === 'diesel' || s === 'petrol' ? s : null;
    }
    source() {
        return this.manual() ? 'settings' : this.vehicle ? 'Vehicle2' :
            this.dde ? 'DDE' : this.detected() ? 'last known' : 'G32';
    }
    profile() {
        return this.manual() || this.vehicle || this.dde || this.detected() || 'diesel';
    }
    label() {
        const source = this.source();
        return (this.profile() === 'diesel' ? 'Дизель' : 'Бензин') + ' · ' +
            ({settings:'вручную','last known':'память',G32:'профиль G32'}[source] || source);
    }
    report() {
        const key = this.profile() + ' (' + this.source() + ', Vehicle2=' + (this.vehicle || 'unavailable') + ')';
        if (key !== this.reported && this.log) this.log.info('warmup profile: ' + key);
        this.reported = key;
    }
    feed(v) {
        const raw = v && v.typeEngine;
        // The shared kit groups electric and hybrid vehicles with petrol.
        // For this app accept only actual combustion engine identifiers.
        this.vehicle = [4,5,6,7,'BENZIN_DIREKTEINSPRITZUNG','BENZIN_KONVENTIONELL',
            'DIESEL_DIREKTEINSPRITZUNG','DIESEL_KONVENTIONELL'].indexOf(raw) < 0 ? null : Engine.typeOf(raw);
        if (this.vehicle) super.feed(v);
        this._changed(false);
        this.report();
    }
    needsDde() { return !this.manual() && !this.vehicle && !this.ddeChecked; }
    acceptDde(u) {
        if (!this.needsDde() || !(Array.isArray(u) || Buffer.isBuffer(u)) ||
            u.length !== 6 || !u.every(b => Number.isInteger(b) && b >= 0 && b <= 255) ||
            u[0] !== 0x62 || u[1] !== 0xf1 || u[2] !== 0x50) return false;
        const index = u[3] * 65536 + u[4] * 256 + u[5];
        if (!index || index === 0xffffff) return false;
        this.ddeChecked = true;
        if (index !== B57) {
            if (this.log) this.log.warn('warmup DDE: unknown index, keeping previous profile');
            return false;
        }
        this.dde = 'diesel';
        if (this.type !== this.dde) {
            this.type = this.dde;
            const tmp = this.file + '.' + process.pid + '.tmp';
            try {
                fs.writeFileSync(tmp, JSON.stringify({ type: this.type }));
                fs.renameSync(tmp, this.file);
            } catch (e) { if (this.log) this.log.warn('warmup DDE: cache save failed'); }
        }
        if (this.log) this.log.info('warmup DDE: 0x12 F150 0F1FE8 confirmed B57 diesel');
        this._changed(false);
        this.report();
        return true;
    }
}
module.exports = Profile;
