'use strict';
// Recorder 0.2.131 publishes monotonic microseconds. Never compare with wall time.
function nowMs() {
  const t = process.hrtime();
  return t[0] * 1000 + t[1] / 1000000;
}
function age(us, now) {
  const delta = now * 1000 - us;
  return Number.isFinite(us) && us > 0 && delta >= 0 ? delta : Infinity;
}
function current(d, now) {
  return !!d && !d.setupPending && age(d.heartbeatMonotonicUs, now) <= 5000000;
}
function status(d, now, intent) {
  if (d && d.setupPending) {
    if (d.restartRequired === true) return 'Restart iDrive to finish setup';
    // A single phase should fit inside 90 s, even a failed probe is retried
    // every 10 s. Cap repeated setup attempts across phase changes as well.
    if (age(d.setupAtUs, now)>90000000 || age(d.setupSinceUs, now)>180000000 ||
        d.setupAtUs < d.setupSinceUs) return 'Recorder setup timeout';
    return d.state && d.state !== 'Recording' ? d.state : 'Recorder setup pending';
  }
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
      setupAtUs:d && d.setupAtUs, setupSinceUs:d && d.setupSinceUs, restartRequired:d && d.restartRequired,
      error: d && d.setupPending ? null : 'Recorder offline', safeToRemove: false };
  }
  const safe = !!d.drive && d.safeToRemove === true && d.recordingEnabled === false &&
    !d.error && !d.setupPending && !d.activeId && !d.finalizing && !d.writeInProgress &&
    !d.recordingWriteFaultLatched && !d.testingSpeed && !d.deleting && !d.recovering &&
    d.state !== 'Recording' && d.state !== 'Saving last video' && d.state !== 'Drive unavailable';
  return Object.assign({}, d, {safeToRemove: safe});
}
function access(d,on) {
  if (!on) return 'Доступ выключен';
  if (d.setupPending || !d.heartbeatMonotonicUs) return 'Нет ответа регистратора';
  if (d.testingSpeed) return 'Проверка USB · доступ приостановлен';
  if (!d.drive || d.recordingWriteFaultLatched || d.state==='Drive unavailable') return 'Проверьте USB';
  const t=d.tailscale||{};
  const states={online:'Узел в сети',offline:'Узел вне сети',NeedsLogin:'Требуется вход',
    NeedsMachineAuth:'Нужно одобрение',Starting:'Запуск узла',Stopped:'Узел отключён',
    unavailable:'Нет ответа Tailscale',timeout:'Тайм-аут Tailscale'};
  const node=Object.prototype.hasOwnProperty.call(states,t.node)?states[t.node]:'Статус узла неизвестен';
  const local=t.listening&&t.url?'Сервер запущен':'Сервер не запущен';
  const browser=t.browserConnected?'Браузер активен':t.paired?'Браузер одобрен':'Нет активной пары';
  return node+' · '+local+'\n'+browser;
}
function camera(d,now) {
  if (!current(d,now)) return ['5DN · нет ответа регистратора'];
  const w=d.cameraWatchdog||{},m=d.metrics||{};
  const seconds=us=>Number.isFinite(us)&&us>=0?(us/1000000).toFixed(1)+' с':'—';
  const modes={inactive:'выкл.',waiting:'ожидание',stale:'нет сигнала',reconnecting:'повтор',
    parking:'парковка','parking-moving':'парковка',idle:'ожидание',mosaic:'мозаика',other:'другой вид'};
  const mode=Object.prototype.hasOwnProperty.call(modes,w.mode)?modes[w.mode]:'нет данных';
  const reason=w.limit==='speed'?' · скорость':w.limit==='distance'?' · расстояние':'';
  const camAge=Number.isFinite(w.ageMs)&&w.ageMs>=0?w.ageMs*1000+age(d.heartbeatMonotonicUs,now):Infinity;
  return ['5DN · '+mode+' · статус '+seconds(camAge),
    'Поток '+seconds(age(d.lastObservedPacketUs,now))+' · запись '+seconds(age(m.lastVideoWriteMonotonicUs,now)),
    'Переподписки '+
    (Number.isInteger(w.restarts)?w.restarts:'—')+reason];
}
module.exports = { nowMs, current, status, view, access, camera };
