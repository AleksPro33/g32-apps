'use strict';
// Recorder 0.2.130 publishes monotonic microseconds. Never compare with wall time.
function nowMs() {
  const t = process.hrtime();
  return t[0] * 1000 + t[1] / 1000000;
}
function age(us, now) {
  const delta = now * 1000 - us;
  return Number.isFinite(us) && us > 0 && delta >= 0 ? delta : Infinity;
}
function current(d, now) {
  return !!d && age(d.heartbeatMonotonicUs, now) <= 5000000;
}
function status(d, now, intent) {
  if (d && d.setupPending) return d.state && d.state !== 'Recording' ? d.state : 'Recorder setup pending';
  if (!current(d, now)) return 'Recorder offline';
  if (d.deleting) return 'Deleting recordings';
  if (d.testingSpeed) return 'Testing USB speed';
  if (d.finalizing || d.state === 'Saving last video') return 'Saving recording';
  if (d.recovering) return 'Recovering video';
  if (d.state === 'Storage full') return 'Storage full';
  if (d.state === 'Drive unavailable' || d.recordingWriteFaultLatched) return 'USB unavailable';
  if (d.state === 'Select a USB drive') return d.state;
  if (!d.drive || d.state === 'Waiting for USB') return 'Waiting for USB';
  if (d.error) return 'Recorder error';
  if (d.recordingPausedForSleep) return 'Recording asleep';
  if (d.recordingPausedForBackup) return 'Paused for backup';
  if (intent && intent.continuous === false && d.recordingEnabled) return 'Pausing';
  if (d.recordingEnabled !== true) return intent && intent.continuous ? 'Starting recorder' : 'Paused';
  if (d.state === 'Camera unavailable' || d.state === 'Waiting for stream') return d.state;
  if (d.state !== 'Recording' || !d.activeId) return 'Waiting for video';
  return age((d.metrics || {}).lastVideoWriteMonotonicUs, now) < 3000000 ? 'Recording' : 'Video writes stalled';
}
function view(d, now) {
  if (!current(d, now)) {
    return { state: status(d, now), setupPending: !!(d && d.setupPending), drives: [],
      error: d && d.setupPending ? null : 'Recorder offline', safeToRemove: false };
  }
  const safe = !!d.drive && d.safeToRemove === true && d.recordingEnabled === false &&
    !d.error && !d.setupPending && !d.activeId && !d.finalizing && !d.writeInProgress &&
    !d.recordingWriteFaultLatched && !d.testingSpeed && !d.deleting && !d.recovering &&
    d.state !== 'Recording' && d.state !== 'Saving last video' && d.state !== 'Drive unavailable';
  return Object.assign({}, d, {safeToRemove: safe});
}
module.exports = { nowMs, current, status, view };
