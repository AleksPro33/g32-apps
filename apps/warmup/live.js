'use strict';

// Keep the kit's scaling and subscriptions. Car.live retains even invalidated
// samples and its lastCar is global, so track reception per input locally.
const fields = {
    statusEngineTemperature: [['oil','temperatureEngineOilDrive',255],['coolant','temperatureEngineDrive',255]],
    statusEngineSpeed2: [['rpm','actualValueRPMEngineCrankshaft',65535]],
    statusCarSpeed2: [['speed','speedVehicleCentreOfGravity',65535]],
    statusActualValueTorque2: [['torque','actualValueTorqueCrankshaft',4095]]
};
function live(ctx) {
    const at = {};
    function watch(iface, id, handlers, log) {
        Object.keys(handlers).forEach(name => {
            if (!fields[name]) return;
            const receive = handlers[name];
            handlers[name] = v => {
                for (const [key,field,invalid] of fields[name]) {
                    const raw = v && v[field];
                    at[key] = Number.isInteger(raw) && raw >= 0 && raw < invalid ? Date.now() : null;
                }
                receive(v || {});
            };
        });
        return ctx.signals.watch(iface,id,handlers,log,{
            // Vehicle2 notifies on change. Only a fresh reply renews the speed.
            pollMs: handlers.statusCarSpeed2 ? 1500 : undefined,
            latestOnly: true,
            onService(state) {
                if (state !== 'offline' && state !== 'error') return;
                for (const name of Object.keys(handlers)) {
                    for (const field of fields[name] || []) at[field[0]] = null;
                }
            },
        });
    }
    function filter(sample) {
        const now = Date.now(), d = Object.assign({}, sample);
        for (const key of ['oil','coolant','rpm','speed','torque']) {
            const ttl = key === 'oil' || key === 'coolant' ? 20000 : 5000;
            if (!Number.isFinite(at[key]) || now < at[key] || now-at[key] >= ttl) {
                d[key] = null;
                at[key] = null;
            }
        }
        return d;
    }
    // Ignore old saved "auto" and "on" without overwriting user settings.
    const settings = {get:key => key === 'demo' ? 'off' : ctx.settings.get(key)};
    return {context:{settings, signals:{watch}, spec:ctx.spec, log:ctx.log}, filter};
}
module.exports = live;
