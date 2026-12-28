'use strict';

// Experimental, local DTC only. In 26.23.1 OnlineApp assigns a NEW notifier
// before init(). Its sectionNames drives both initial and reconnect reads.
// An empty list skips both and ignores later section broadcasts. Keep the
// proxy, availability check, subscription, error handling and shutdown intact.
module.exports = function beforeSdkStart({app, log}, id) {
    if (app.sdkVersion !== '26.23.1' || (id !== 'dtc_scanner' && id !== 'dtc_scanner2')) return;
    const key = 'provisioningNotifier';
    function prepare(n) {
        const pkg = app.packageJson;
        if (!pkg || pkg.name !== id || pkg.mguLocalOnly !== true || pkg.oapAnalytics ||
            !pkg.oapAppSettings || pkg.oapAppSettings.userLoginRequired !== false ||
            app.listenerCount('provisioningChanged') !== 0) return false;
        if (!n || n.initPromise || n.isProxyAvailable !== false || !n.provisioningProxy ||
            typeof n.init !== 'function' || typeof n.updateProvisioningDataFilter !== 'function' ||
            typeof n.getCurrentProvisioning !== 'function' || !n.currentProvisioningData ||
            Object.keys(n.currentProvisioningData).length) return false;
        const field = Object.getOwnPropertyDescriptor(n, 'sectionNames');
        if (!field || !field.writable || !Array.isArray(field.value) ||
            field.value.length !== 1 || field.value[0] !== id) return false;
        // One synchronous change to the fresh instance. No filter RPC, no
        // modification of the original array, SDK prototype or logger.
        n.sectionNames = [];
        return true;
    }
    try {
        if (key in app || !Object.isExtensible(app)) return;
        let current;
        Object.defineProperty(app, key, {
            configurable: true,
            get() { return current; },
            set(notifier) {
                current = notifier;
                let skipped = false;
                try {
                    // Restore normal assignment semantics even on the fallback path.
                    Object.defineProperty(app, key, {value: notifier, writable: true,
                        configurable: true, enumerable: true});
                    skipped = prepare(notifier);
                } catch (e) {
                    log.warn('DTC provisioning: retaining SDK defaults');
                    return;
                }
                if (skipped) log.info('DTC provisioning: local section disabled for ' + id);
            }
        });
    } catch (e) {
        log.warn('DTC provisioning: retaining SDK defaults');
    }
};
