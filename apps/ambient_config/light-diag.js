'use strict';
const { Diag } = require('./kit/diag');

// With an arbiter, kit/g32-transaction checks the ticket and current() on
// every retry and at native dispatch. Keep the latter check on older HUs
// too, without replacing the shared proxy used by concurrent requests.
class LightDiag extends Diag {
    async send(target, sid, data, opts) {
        if (!opts || opts.grant || !opts.current || !this.p) return super.send(target, sid, data, opts);
        const link = Object.create(this), proxy = this.p;
        link.busy = 0;
        link.p = { callMethod: (...args) => {
            if (proxy !== this.p || this.parked() || !opts.current()) throw Error('Light command cancelled');
            return proxy.callMethod(...args);
        } };
        try { return await super.send.call(link, target, sid, data, opts); }
        finally { this.busy += link.busy; }
    }
}
module.exports = { LightDiag };
