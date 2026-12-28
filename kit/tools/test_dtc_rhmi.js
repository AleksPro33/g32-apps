'use strict';
// Exercise the real kit startup with isolated RHMI components and no native services.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const {harness, mkdirp} = require('./kit_harness');
const spec = require('../../apps/dtc_scanner/app.json');
process.env.MGU_RENDERER = 'software';
const tick = () => new Promise(resolve => setImmediate(resolve));

async function run(defer, local) {
    const h = harness(spec), calls = [], components = {};
    let app, ctx, resolveResources, refuseResources = true;
    function component(name) {
        if (name === 'KIT_HMI_ID8') return null;
        if (components[name]) return components[name];
        const c = new EventEmitter();
        c.getId = () => name;
        c.getStringBundle = () => ({setStrings: async () => {}});
        c.updateResources = () => {
            calls.push(['resources', name]);
            if (name === 'SETTINGS' && defer) {
                if (refuseResources) { refuseResources = false; return Promise.reject(Error('native settings refused')); }
                return new Promise(resolve => { resolveResources = resolve; });
            }
            return Promise.resolve();
        };
        for (const method of ['setValue', 'setProperty', 'setRowCount']) c[method] = (...args) => {
            calls.push([method, name].concat(args));
            return Promise.resolve();
        };
        return (components[name] = c);
    }
    await h.start({deferHiddenRhmi: defer, localStatusOnly: defer, start(value) { ctx = value; }}, sdk => {
        sdk.OnlineApp.prototype.start = async function () {
            app = this;
            this.sdkVersion = '26.23.1';
            this.started = true;
            this.packageJson = {name:spec.id, mguLocalOnly:local, oapAppSettings:{userLoginRequired:false}};
            this.getActiveState = () => 'ACTIVE';
            this.sendStatus = async key => { calls.push(['status',key]); };
            this.initialized = async () => { calls.push(['standard']); };
            this.startReason = 'OTHER_APP';
            const rhmi = this.rhmiApplication = new EventEmitter();
            rhmi.getByName = component;
            rhmi.mapEntryState = async () => { calls.push(['map']); };
            rhmi.openEntryState = async () => { calls.push(['open']); };
            mkdirp(path.join(h.root, 'rhmiData'));
            fs.writeFileSync(path.join(h.root, 'rhmiData/application.json'),
                JSON.stringify({application: {entryPoints: [{uuid: 'test-entry'}]}}));
        };
    });
    assert.strictEqual(calls.some(row => row[0] === 'status' && row[1] === 'appStatus'), !!(defer && local));
    assert.strictEqual(calls.some(row => row[0] === 'standard'), !(defer && local));
    const wroteSettings = () => calls.some(row => row[0] === 'setValue' && /^SET_/.test(row[1]));
    assert(calls.some(row => row[0] === 'map'));
    assert.strictEqual(wroteSettings(), !defer, 'initial settings writes');
    assert.strictEqual(calls.some(row => row[0] === 'resources' && row[1] === 'SETTINGS'), !defer);
    app.emit('entryPointExecute', 'test-entry', 'ENTRY_POINT', 'test');
    await tick();
    assert(calls.some(row => row[0] === 'open'));
    assert.strictEqual(calls.some(row => row[0] === 'resources' && row[1] === 'MAIN'), !defer);
    assert.strictEqual(ctx.ui.isVisible('MAIN'), !defer, 'entry acknowledgement alone');
    if (!defer) return;
    component('MAIN').emit('visible', {visible:true});
    assert(ctx.ui.isVisible('MAIN'));
    const screen = component('SETTINGS');
    screen.emit('visible', {visible:true});
    await tick();
    assert(h.log().includes('native settings refused'), 'native resource failure logged');
    assert.strictEqual(wroteSettings(), false, 'no writes after native refusal');
    screen.emit('visible', {visible:false});
    screen.emit('visible', {visible:true});
    await tick();
    assert.strictEqual(typeof resolveResources, 'function');
    assert.strictEqual(wroteSettings(), false, 'wait for settings models');
    screen.emit('visible', {visible:false});
    resolveResources();
    await tick();
    assert.strictEqual(wroteSettings(), false, 'settings hidden before resources completed');
    ctx.settings.set('autoScan', false);
    await tick();
    assert.strictEqual(wroteSettings(), false, 'changed while hidden');
    screen.emit('visible', {visible:true});
    await tick();
    assert(calls.some(row => row[0] === 'setValue' && row[1] === 'SET_AUTOSCAN' && row[3] === 'eParam_RowSelected' && row[4] === false));
}
(async () => { await run(true,true); await run(true,false); await run(false,true); console.log('RHMI hidden settings, resource ordering and entry navigation passed.'); process.exit(0); })()
    .catch(e => { console.error(e); process.exit(1); });
