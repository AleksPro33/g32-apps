'use strict';
// Real packaged UI, widget and health checks. In-memory status and RHMI only.
const assert = require('assert');
const path = require('path');
const root = path.resolve(process.argv[2]);
const load = name => require(path.join(root, 'src', name));
const {UI} = load('native-ui');
const {summary, HomeWidget} = load('home-widget');
const {RecordingHealth} = load('recording-health');
const state = load('recorder-state');
const now = 100000;
const good = t => ({
  state: 'Recording', recordingEnabled: true, activeId: 'test',
  heartbeatMonotonicUs: t * 1000, metrics: {lastVideoWriteMonotonicUs: t * 1000 - 1000},
  drive: {mount: 'test', name: 'test', free: 500, used: 500, total: 1000},
  drives: [], recordingCount: 1, safeToRemove: false
});
const scenarios = [
  ['Recording', {}],
  ['Recording', { heartbeatMonotonicUs: now * 1000 - 5000000 }],
  ['Recorder offline', { heartbeatMonotonicUs: now * 1000 - 5000001 }],
  ['Recorder offline', { heartbeatMonotonicUs: now * 1000 + 1 }],
  ['Recorder offline', { heartbeatMonotonicUs: null }],
  ['Recording', { metrics: { lastVideoWriteMonotonicUs: now * 1000 - 2999999 } }],
  ['Video writes stalled', { metrics: { lastVideoWriteMonotonicUs: now * 1000 - 3000000 } }],
  ['Video writes stalled', { metrics: { lastVideoWriteMonotonicUs: now * 1000 + 1 } }],
  ['Video writes stalled', { metrics: null }],
  ['Saving recording', { finalizing: true }],
  ['Recovering video', { recovering: true }],
  ['Waiting for video', { activeId: null }],
  ['Storage full', { state: 'Storage full', error: 'full' }],
  ['USB unavailable', { state: 'Drive unavailable', drive: null }],
  ['Waiting for USB', { drive: null }],
  ['Select a USB drive', { state: 'Select a USB drive', drive: null }],
  ['Camera unavailable', { state: 'Camera unavailable' }],
  ['Waiting for stream', { state: 'Waiting for stream' }],
  ['Recorder error', { error: 'fault' }],
  ['Paused for backup', { recordingPausedForBackup: true }],
  ['Recording asleep', { recordingPausedForSleep: true }],
  ['Paused', { recordingEnabled: false, state: 'Stopped', activeId: null }, false],
  ['Starting recorder', { recordingEnabled: false, state: 'Stopped', activeId: null }],
  ['Pausing', {}, false],
  ['Testing USB speed', { testingSpeed: true }],
  ['Deleting recordings', { deleting: true }],
  ['Preparing recorder', { setupPending: true, state: 'Preparing recorder', heartbeatMonotonicUs: null }],
  ['Recording', {}]
];

async function test() {
  assert.strictEqual(require(path.join(root, 'package.json')).version, '0.2.152');
  assert.strictEqual(require(path.join(root, 'npm-shrinkwrap.json')).version, '0.2.152');
  assert.strictEqual(require(path.join(root, 'rhmiData/application.json')).application.version, '0.2.152');
  let sample, intent;
  const screen = {};
  const recording = {read: () => sample, intent: () => intent};
  const rhmi = {getByName: name => ({
    setValue: (i, attr, value) => {screen[name + '.' + attr] = value;},
    setProperty() {}, setVisible() {}, setEnabled() {}
  })};
  const ui = new UI({rhmi, recording, nowMs: () => now, monotonicMs: () => now});
  ui.visible = true;
  for (const [label, patch, enabled] of scenarios) {
    sample = Object.assign(good(now), patch);
    intent = {continuous: enabled !== false};
    const rec = label === 'Recording';
    await ui.renderPage();
    assert.strictEqual(summary(sample, now, intent).status, label);
    assert.strictEqual(HomeWidget.prototype.display.call({recording}, sample, now).status, label);
    assert.strictEqual(screen['HOME_TITLE.Text'].includes(' REC'), rec, label);
    assert.strictEqual(screen['HOME_ALL_PREVIEW.Illustration'].includes('-active-'), rec, label);
    assert.ok(screen['HOME_ALL_PREVIEW.Description'].includes(label), label);
    assert.ok(!screen['HOME_REAR_PREVIEW.Description'].includes('Safe to Remove'), label);
    const health = new RecordingHealth();
    health.update(sample, intent, now);
    assert.strictEqual(health.hadHealthy, rec, label);
  }
  const stopped = {recordingEnabled:false, activeId:null, state:'Stopped', safeToRemove:true};
  assert.notStrictEqual(state.status(Object.assign(good(now), {setupPending:true}), now), 'Recording');
  let redraws = 0;
  const blink = {blinkTimer:true, read:()=>good(now-4000), now:()=>now, recording,
    display:HomeWidget.prototype.display, stopBlink(){this.blinkTimer = null;}, update(){redraws++;}};
  await HomeWidget.prototype.flip.call(blink);
  assert.strictEqual(blink.blinkTimer, null);
  assert.strictEqual(redraws, 1);
  sample = Object.assign(good(now), stopped);
  intent = {continuous:false};
  await ui.renderPage();
  assert.ok(screen['HOME_REAR_PREVIEW.Description'].includes('Safe to Remove'));
  for (const patch of [{safeToRemove:undefined}, {finalizing:true}, {writeInProgress:true}, {heartbeatMonotonicUs:1}]) {
    sample = Object.assign(good(now), stopped, patch);
    assert.strictEqual(state.view(sample, now).safeToRemove, false);
    await ui.renderPage();
    assert.ok(!screen['HOME_REAR_PREVIEW.Description'].includes('Safe to Remove'));
  }
  const health = new RecordingHealth();
  intent = {continuous:true};
  const frozen = good(now);
  assert.strictEqual(health.update(frozen, intent, now), null);
  assert.strictEqual(health.update(frozen, intent, now + 6000), null);
  assert.strictEqual(health.update(frozen, intent, now + 12000).kind, 'interrupted');
  assert.strictEqual(health.update(good(now + 13000), intent, now + 13000), null);
  assert.strictEqual(health.update(good(now + 16000), intent, now + 16000).kind, 'restored');
  assert.strictEqual(health.update(good(now + 17000), intent, now + 17000), null);
  console.log(process.version, 'REC:', scenarios.length, 'UI/widget/health cases, USB and recovery OK');
}
test().catch(err => {console.error(err.stack);process.exitCode = 1;});
