'use strict';
// Own short-lived read-only monitor. No application scripts loaded.
const fs = require('fs');
function refuse() { process.exit(2); }
function run() {
    const park = require('./parking').monitor(require('./signals'), () => {}, undefined, true);
    park.start();
    let announced=false, requested=false;
    setTimeout(refuse, 12500);
    process.stdin.once('data',d=>{
        if (!announced || d.toString() !== 'confirm\n') refuse();
        requested=true;
    });
    setInterval(() => {
        const s = park.status();
        if (!s.ready) {
            if (announced) refuse();
            return;
        }
        if (!announced) {
            announced=true;
            fs.writeSync(1,'ready\n');
        } else if (requested) {
            const t = process.hrtime();
            const now = t[0]*1000+Math.floor(t[1]/1e6);
            if (s.until-now < 180) return;
            fs.writeSync(1,'P0 '+now+' '+s.until+'\n');
            park.stop();
            process.exit(0);
        }
    }, 75);
}
try { run(); } catch (_) { refuse(); }
