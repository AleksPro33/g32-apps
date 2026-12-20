'use strict';
const fs = require('fs');
const allowed = ['Waiting for BimmerVision app', 'Preparing recorder', 'Checking camera streams',
  'Waiting for supported camera streams', 'Recorder setup pending'];

function pending(v, boot, uid) {
  if (!v || !boot || v.bootId !== boot) return null;
  if (v.phase === 'restart-required')
    return {state:'Restart iDrive to finish setup', setupPending:true, restartRequired:true, error:null};
  if (v.phase !== 'preparing' || (v.uid != null && v.uid !== uid)) return null;
  return {state:allowed.indexOf(v.state)>=0 ? v.state : 'Recorder setup pending',
    setupPending:true, error:null, setupAtUs:v.setupAtUs, setupSinceUs:v.setupSinceUs};
}
function read(options) {
  const o = options || {};
  const file = o.file || '/var/opt/bimmervision-recorder/setup-status.json';
  try {
    const s = fs.lstatSync(file);
    if (!s.isFile() || s.isSymbolicLink() || s.uid !== (o.owner===undefined?0:o.owner) || s.size>4096) return null;
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!v || v.phase==='ready') return null;
    const boot = fs.readFileSync(o.bootFile || '/proc/sys/kernel/random/boot_id','utf8').trim();
    return pending(v,boot,process.getuid());
  } catch (_) { return null; }
}
module.exports={read,pending};
