'use strict';
// ID7 / systemd 237. Nothing sets the clock, writes a unit or restarts a service.
const fs = require('fs');
const net = require('net');
const cp = require('child_process');
const env = {PATH:'/usr/bin:/bin', LC_ALL:'C', TZ:'UTC', SYSTEMD_PAGER:'cat'};
const mark = '/run/g32-clock-check.once';
const lock = '/var/opt/mgu-deploy/lock';
const own = 'g32-clock-check.service';
const root = '/var/opt/public/oap/';
function requireOK(ok, why) { if (!ok) throw new Error(why); }
function ctl(args) {
    return cp.execFileSync('/bin/systemctl', args, {env, timeout:9000, maxBuffer:2097152, encoding:'utf8'});
}
function readRows(data) {
    return data.trim().split(/\n\n+/).map(row => {
        const result = Object.create(null);
        row.split('\n').forEach(line => {
            const i = line.indexOf('=');
            requireOK(i > 0, 'bad properties');
            result[line.slice(0,i)] = line.slice(i+1);
        });
        return result;
    });
}
function show(props, names) {
    const args = ['show','--all'];
    props.split(' ').forEach(p => args.push('-p',p));
    return readRows(ctl(args.concat(names || [])));
}
function manager() {
    return show('SystemState FinishTimestamp UnitsLoadFinishTimestamp NFailedUnits NJobs')[0];
}
function units() {
    const rows = show('Id LoadState SourcePath FragmentPath DropInPaths NeedDaemonReload',['*']);
    requireOK(rows.length && rows.some(r => r.Id === 'timemanager.service') &&
        rows.every(r => r.Id && /^(yes|no)$/.test(r.NeedDaemonReload)), 'unit inventory');
    return rows.filter(r => r.NeedDaemonReload === 'yes');
}
function clock(m, now, seconds) {
    const start = Date.parse(m.UnitsLoadFinishTimestamp);
    const finish = Date.parse(m.FinishTimestamp);
    const boot = now - seconds * 1000;
    requireOK(m.SystemState === 'running' && m.NFailedUnits === '0', 'manager not ready');
    requireOK(start >= Date.UTC(2023,7,18) && start < Date.UTC(2023,7,19) &&
        finish >= Date.UTC(2026,0,1) && finish >= boot-3000 && finish <= now &&
        finish - boot < 120000, 'no verified startup clock jump');
    return {start, boot};
}
function files(rows, times, stat) {
    const checked = [];
    rows.forEach(r => {
        requireOK(r.LoadState === 'loaded' && r.SourcePath === '' && /^[a-zA-Z0-9_.@-]+\.(service|timer|socket)$/.test(r.Id) &&
            ['/etc/systemd/system/','/lib/systemd/system/'].some(pre => r.FragmentPath === pre+r.Id), 'unrecognized unit');
        const prefix = '/etc/systemd/system/'+r.Id+'.d/';
        const drops = (r.DropInPaths || '').split(' ');
        requireOK(drops.every(p => p.indexOf(prefix) === 0 &&
            ['zz-mgu-deploy-limits.conf','50-waze-on-cluster.conf','zz-mgu-inputgate.conf','mgu-render-id7-touch.conf'].includes(p.slice(prefix.length))),
            'unrecognized drop-in');
        let explains = false;
        [r.FragmentPath].concat(drops).forEach(p => {
            const s = stat(p);
            requireOK(s.isFile() && s.uid === 0 && !(s.mode & 0o022) &&
                s.mtimeMs < times.boot-3000 && s.ctimeMs < times.boot-3000, 'new or unsafe unit file');
            if (p !== r.FragmentPath && s.mtimeMs > times.start) explains = true;
            checked.push([p,s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':'));
        });
        requireOK(explains, 'unexplained pending change');
    });
    return checked.sort().join('\n');
}
function storeOK(j) {
    return j.type === 'state' && j.unit && j.unit.hmi === 'ID7' &&
        !j.busy && !j.safeMode && !j.rebooting && Array.isArray(j.components) &&
        !j.components.some(c => c.queued) && j.components.some(c => c.id === 'g32_comfort' &&
            c.installed && !c.problem && !c.error && !c.pendingReboot);
}
// Hold a single subscription to Store state through the parking sample.
// Opening a second connection can take >1s on ID7. A busy state latches.
function store() {
    return new Promise((resolve,reject) => {
        const s = net.createConnection('/dev/shm/mgu-updater/updater.sock');
        let data = '', valid = true, seen = false;
        function fail() { valid=false; s.destroy(); reject(new Error('Store unavailable')); }
        s.setTimeout(4000,fail);
        s.on('error',fail);
        s.on('end',fail);
        s.on('close',()=>{valid=false;if(!seen)reject(new Error('Store closed'));});
        s.setEncoding('utf8');
        s.on('data',d => {
            data += d;
            if (data.length > 2097152) return fail();
            let end;
            while ((end=data.indexOf('\n')) >= 0) {
                try {
                    const state = JSON.parse(data.slice(0,end));
                    data=data.slice(end+1);
                    if (!storeOK(state)) return fail();
                } catch (_) { return fail(); }
                if (!seen) {
                    seen = true;
                    s.setTimeout(0);
                    resolve({ok:()=>valid && !data && !s.destroyed,close:()=>s.destroy()});
                }
            }
        });
    });
}
function parking(recheck) {
    // Identify the installed slot by its read-only app specification, never by a user parameter.
    const slots = fs.readdirSync(root).filter(n => {
        if (!/^oap_12[0-9]{3}$/.test(n)) return false;
        const dir = root+n+'/source/javascript/';
        if (!fs.existsSync(dir+'parking.js')) return false;
        const path = dir+'kit/app-spec.json';
        const st = fs.lstatSync(path);
        return st.isFile() && st.size < 131072 && fs.realpathSync(path) === path &&
            JSON.parse(fs.readFileSync(path,'utf8')).id === 'g32_comfort';
    });
    requireOK(slots.length === 1,'Comfort not found');
    return new Promise(resolve => {
        // Keep watching the car while the manager enumerates units again.
        // Confirm on a new sample after that slow operation, before acting.
        const child = cp.execFile('/usr/bin/node',[__dirname+'/park.js',slots[0].slice(4)],
            {env,timeout:14000,killSignal:'SIGKILL',maxBuffer:8192},() => resolve(null));
        child.stdin.on('error',()=>resolve(null));
        child.stdout.setEncoding('utf8');
        child.stdout.once('data',out => {
            if (out !== 'ready\n') return resolve(null);
            try { recheck(); } catch (_) { child.stdin.end(); return resolve(null); }
            child.stdout.once('data',answer => {
                const m = /^P0 ([0-9]+) ([0-9]+)\n$/.exec(answer);
                resolve(m ? {at:Number(m[1]),until:Number(m[2])} : null);
            });
            child.stdin.end('confirm\n');
        });
    });
}
function blocked() {
    return [lock,lock+'.break','/var/opt/mgu-deploy/safe-mode',mark].some(f => fs.existsSync(f));
}
function jobsClear(data) {
    return data.trim().split('\n').every(l => !l || /^\s*\d+\s+g32-clock-check\.service\s+start\s+running\s*$/.test(l));
}
function uptime() { return Number(fs.readFileSync('/proc/uptime','utf8').split(' ')[0]); }
function elapsed() { const t=process.hrtime(); return t[0]*1000+t[1]/1e6; }
const real = {
    manager,units,uptime,store,parking,blocked,elapsed,stat:fs.lstatSync,now:Date.now,
    version:()=>/^systemd 237\b/.test(ctl(['--version'])),
    jobs:()=>jobsClear(ctl(['list-jobs','--no-pager','--no-legend'])),
    reserve:()=>fs.writeFileSync(mark,'attempt\n',{flag:'wx',mode:0o600}),
    reload:()=>ctl(['daemon-reload'])
};
async function run(io, apply) {
    requireOK(io.version(),'unsupported systemd');
    const seconds = io.uptime();
    if (apply) requireOK(seconds >= 55 && seconds <= 180 && !io.blocked(),'outside boot window or blocked');
    const times = clock(io.manager(),io.now(),seconds);
    const pending = io.units();
    if (apply && !pending.length) return 'already current';
    const initial = files(pending,times,io.stat);
    const watcher = await io.store();
    try {
        requireOK(watcher.ok(),'Store not idle');
        const sample = await io.parking(() => {
            requireOK(files(io.units(),times,io.stat) === initial,'pending set changed');
        });
        requireOK(sample && Number.isFinite(sample.at) && Number.isFinite(sample.until),'parking or inventory unavailable');
        requireOK(io.jobs() && files(pending,times,io.stat) === initial,'job or metadata changed');
        clock(io.manager(),io.now(),io.uptime());
        await new Promise(resolve => setImmediate(resolve));
        requireOK(watcher.ok(),'Store changed');
        requireOK(io.elapsed() >= sample.at && io.elapsed() < Math.min(sample.at+500,sample.until),'stale parking sample');
        if (!apply) return 'read-only: clock jump confirmed, parked, Store idle, pending='+pending.length;
        requireOK(!io.blocked() && io.uptime() <= 180,'blocked');
        io.reserve();
        try { io.reload(); } catch (_) { throw Error('reload failed, no retry'); }
    } finally { watcher.close(); }
    let left;
    try { left = io.units().length; } catch (_) { throw Error('verification failed after reload'); }
    return 'reload once: pending='+pending.length+' remaining='+left;
}
module.exports = {run,readRows,clock,files,storeOK,jobsClear};
if (require.main === module) {
    const mode = process.argv[2];
    if (process.argv.length !== 3 || !['--boot','--check'].includes(mode)) process.exit(2);
    run(real,mode === '--boot').then(msg=>console.log('G32 Clock Check:',msg)).catch(err=>{
        console.log('G32 Clock Check:', String(err.message).split('\n')[0].slice(0,100));
        if (mode === '--check') process.exitCode = 1;
    });
}
