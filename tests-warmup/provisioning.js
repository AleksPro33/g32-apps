'use strict';
// Use the shipped flags and Store identity with the real kit lifecycle.
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const { harness } = require('../kit/tools/kit_harness');
const stage = path.resolve(__dirname, '../dist/warmup/source/javascript');
const kit = path.join(stage, 'kit/mgu.js');
const spec = Object.assign({}, require(path.join(stage, 'kit/app-spec.json')), { id: 'warmup2' });
process.env.MGU_RENDERER = 'software';
process.env.MGU_PANIC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'warmup-notices-'));
let client;
require.cache[kit] = {loaded: true, exports: {run(impl) { client = impl; }}};
require(path.join(stage, 'app.js'));
assert(client.background && client.localStatusOnly && client.localSdkNotices);
const warning = 'ProvisioningNotifier::provisioningHandler Provisioning data missing for warmup2.';
const other = warning.replace('warmup2', 'warmup');
async function check(mode) {
    const h = harness(spec), sent = [];
    const events = ['exit', 'uncaughtException', 'unhandledRejection'];
    const before = events.map(name => process.listeners(name));
    let logger, published = false;
    const impl = Object.assign({}, client, {
        background() { if (mode === 'background error') throw Error('background failed'); },
        start() { if (mode === 'app error') throw Error('app failed'); }
    });
    await h.start(impl, sdk => {
        logger = sdk.logging.getSDKLogger();
        logger.warn = message => sent.push(message);
        const proto = sdk.OnlineApp.prototype;
        proto.sdkVersion = mode === 'other SDK' ? '27.0.0' : '26.23.1';
        proto.start = async function() {
            this.startReason = mode === 'config' ? 'CONFIG_STATE' : 'AUTOSTART';
            this.packageJson = {name: spec.id, mguLocalOnly: mode !== 'nonlocal',
                oapAppSettings: {userLoginRequired: mode === 'login'}};
            if (mode === 'analytics') this.packageJson.oapAnalytics = {};
            this.started = true;
            this.emit('appStatusProxyReady');
            logger.warn(warning);
            logger.warn(other);
            if (mode === 'SDK error') logger.error('startup failed');
            if (mode === 'resource error') logger.info("Can't get resources due to test failure");
            if (mode !== 'no screens' && mode !== 'config') this.rhmiApplication = {
                on() {}, getByName() { return {on() {}, async setValue() {},
                    getStringBundle() { return {async setStrings() {}}; }}; }
            };
        };
        proto.getActiveState = () => 'ACTIVE';
        proto.sendStatus = async name => {
            assert.strictEqual(name, 'appStatus');
            if (mode === 'status failure') throw Error('status failed');
            published = true;
        };
    }).catch(e => {
        assert.strictEqual(mode, 'status failure');
        assert.strictEqual(e.message, 'status failed');
    });
    const success = mode === 'normal';
    if (success) assert(published);
    const log = h.log();
    assert(log.includes((success ? 'SDK_INFO ' : 'SDK_WARN ') + warning), mode);
    assert(!log.includes((success ? 'SDK_WARN ' : 'SDK_INFO ') + warning), mode);
    assert(log.includes('SDK_WARN ' + other));
    logger.warn(warning);
    assert(h.log().slice(log.length).includes('SDK_WARN ' + warning));
    assert.deepStrictEqual(sent.filter(m => m === warning || m === other), [warning, other, warning]);
    events.forEach((name, i) => process.listeners(name).forEach(fn => {
        if (!before[i].includes(fn)) process.removeListener(name, fn);
    }));
}
(async () => {
    const cases = ['normal', 'other SDK', 'nonlocal', 'login', 'analytics', 'no screens', 'config',
        'status failure', 'SDK error', 'resource error', 'background error', 'app error'];
    for (const mode of cases) await check(mode);
    console.log('Warmup provisioning: ' + cases.length + ' cases, foreign IDs, repeats and original SDK WARN OK');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
