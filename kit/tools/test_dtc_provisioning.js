'use strict';
// Check the packaged DTC app's flags using the actual kit lifecycle and an isolated OnlineApp.
// Optional argument: an unpacked Store package's source/javascript directory.
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const {harness} = require('./kit_harness');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const spec = require(path.join(stage, 'kit/app-spec.json'));
assert(/^dtc_scanner[0-9]*$/.test(spec.id));
process.env.MGU_RENDERER = 'software';
process.env.MGU_PANIC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dtc-provisioning-'));
let client;
require.cache[path.join(stage, 'kit/mgu.js')] = {loaded:true, exports:{run(impl) { client = impl; }}};
require(path.join(stage, 'app.js'));
assert(client.background && client.localStatusOnly && client.deferHiddenRhmi);
assert(client.beforeSdkStart && !client.localSdkNotices);
const notice = id => 'ProvisioningNotifier::provisioningHandler Provisioning data missing for ' + id + '.';
const own = notice(spec.id);
const other = notice(spec.id === 'dtc_scanner' ? 'dtc_scanner2' : 'dtc_scanner');
async function check(mode) {
    const h = harness(spec), sent = [];
    const events = ['exit', 'uncaughtException', 'unhandledRejection'];
    const before = events.map(name => process.listeners(name));
    let logger, published = false;
    const impl = Object.assign({}, client, {
        background() { if (mode === 'background error') throw Error('background failed'); },
        start() { if (mode === 'screen error') throw Error('screen failed'); }
    });
    if (mode === 'legacy') delete impl.beforeSdkStart;
    const disabled = ['normal','config','no screens','status failure','background error',
        'screen error','SDK error','bad data','resource error','duplicate'].includes(mode);
    const duplicate = mode === 'duplicate';
    const unrelated = 'ProvisioningNotifier::provisioningHandler Provisioning service unavailable';
    await h.start(impl, sdk => {
        logger = sdk.logging.getSDKLogger();
        logger.warn = message => sent.push(message);
        const proto = sdk.OnlineApp.prototype;
        if (mode === 'existing') proto.provisioningNotifier = null;
        proto.sdkVersion = mode === 'other SDK' ? '27.0.0' : '26.23.1';
        proto.start = async function () {
            this.startReason = mode === 'config' ? 'CONFIG_STATE' : 'AUTOSTART';
            this.packageJson = {name: mode === 'wrong package' ? 'other' : spec.id,
                mguLocalOnly: mode !== 'nonlocal', oapAppSettings:{userLoginRequired: mode === 'login'}};
            if (mode === 'analytics') this.packageJson.oapAnalytics = {};
            this.started = true;
            this.emit('appStatusProxyReady');
            const names = [spec.id];
            const n = {sectionNames:names, isProxyAvailable:false, currentProvisioningData:{},
                provisioningProxy:{}, init(){}, getCurrentProvisioning(){}, updateProvisioningDataFilter(){}};
            if (mode === 'in use') this.on('provisioningChanged',()=>{});
            if (mode === 'started') n.initPromise = Promise.resolve();
            if (mode === 'available') n.isProxyAvailable = true;
            if (mode === 'extra') names.push('extra');
            if (mode === 'other section') names[0] = 'other';
            if (mode === 'cached') n.currentProvisioningData[spec.id] = {};
            if (mode === 'missing method') delete n.getCurrentProvisioning;
            if (mode === 'readonly') Object.freeze(n);
            if (mode === 'accessor') Object.defineProperty(n,'sectionNames',{get:()=>names});
            if (mode === 'throws') Object.defineProperty(n,'isProxyAvailable',{get(){throw Error('changed SDK');}});
            if (mode === 'sealed field') Object.defineProperty(this,'provisioningNotifier',{configurable:false});
            this.provisioningNotifier = n;
            assert.strictEqual(this.provisioningNotifier,n);
            if (mode !== 'sealed field') assert.strictEqual(Object.getOwnPropertyDescriptor(this,'provisioningNotifier').value,n);
            assert.strictEqual(names[0],mode === 'other section'?'other':spec.id);
            if (disabled) assert.deepStrictEqual(n.sectionNames, [], mode);
            else assert.strictEqual(n.sectionNames, names, mode);
            if (!disabled || duplicate) logger.warn(own);
            if (duplicate) logger.warn(own);
            logger.warn(other);
            logger.warn(unrelated);
            if (mode === 'SDK error') logger.error('CurrentVehicleUnits::initVehicleDataProxy failed');
            if (mode === 'bad data') logger.error('ProvisioningNotifier::provisioningHandler Cannot parse provisioning data');
            if (mode === 'resource error') logger.info("Can't get resources due to test failure");
            if (mode !== 'no screens' && mode !== 'config') this.rhmiApplication = {
                on() {}, getByName() { return {on() {}}; }
            };
        };
        proto.getActiveState = () => 'ACTIVE';
        proto.sendStatus = async key => {
            assert.strictEqual(key, 'appStatus');
            assert(!h.log().includes('SDK_INFO ' + own));
            if (mode === 'status failure') throw Error('status failed');
            published = true;
        };
    }).catch(e => {
        assert.strictEqual(mode, 'status failure');
        assert.strictEqual(e.message, 'status failed');
    });
    const ok = mode === 'normal' || duplicate;
    const log = h.log();
    if (ok) assert(published);
    if (mode === 'bad data') assert(log.includes('SDK_ERROR ProvisioningNotifier::provisioningHandler Cannot parse'));
    if (mode === 'SDK error') assert(log.includes('SDK_ERROR CurrentVehicleUnits'));
    const count = key => log.split(key).length - 1;
    assert.strictEqual(count('DTC provisioning: local section disabled for ' + spec.id), disabled ? 1 : 0, mode);
    assert.strictEqual(count('SDK_INFO ' + own), 0, mode + ' INFO count');
    assert.strictEqual(count('SDK_WARN ' + own), duplicate ? 2 : disabled ? 0 : 1, mode + ' WARN count');
    assert(log.includes('SDK_WARN ' + other) && log.includes('SDK_WARN ' + unrelated));
    logger.warn(own);
    assert(h.log().slice(log.length).includes('SDK_WARN ' + own), 'late notice');
    assert.deepStrictEqual(sent.filter(m => [own,other,unrelated].includes(m)),
        (duplicate ? [own,own] : disabled ? [] : [own]).concat([other,unrelated,own]), 'SDK must receive original WARNs');
    events.forEach((name, i) => process.listeners(name).forEach(fn => {
        if (!before[i].includes(fn)) process.removeListener(name, fn);
    }));
}
(async () => {
    const cases = ['normal','duplicate','legacy','wrong package','other SDK','nonlocal','login','analytics',
        'no screens','config','status failure','SDK error','bad data','resource error','background error','screen error',
        'in use','started','available','extra','other section','cached','missing method','readonly','accessor','throws','sealed field','existing'];
    for (const mode of cases) await check(mode);
    console.log(spec.id, spec.version, 'Provisioning:', cases.length, 'startup cases, exact ID, repeated and late messages, original SDK WARN OK');
    process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
