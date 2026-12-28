'use strict';
const Engine = require('./kit/engine');

// This package targets the G32 630d. Never persist an inferred fallback as a detection.
class Profile extends Engine {
    profile() {
        const selected = this.settings.get('engine');
        return selected === 'petrol' || selected === 'diesel' ? selected : this.detected() || 'diesel';
    }

    feed(v) {
        const valid = Engine.typeOf(v && v.typeEngine);
        if (valid) super.feed(v);
        const selected = this.settings.get('engine');
        const source = selected === 'petrol' || selected === 'diesel' ? 'settings' :
            valid ? 'Vehicle2' : this.detected() ? 'last known' : 'G32 630d default';
        const key = this.profile() + ' (' + source + ', Vehicle2=' + (valid || 'unavailable') + ')';
        if (key !== this.reported && this.log) this.log.info('warmup profile: ' + key);
        this.reported = key;
    }
}
module.exports = Profile;
